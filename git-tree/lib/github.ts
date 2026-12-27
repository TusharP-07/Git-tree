import type { GitTreeItem } from "@/types";
import type { HistoryEntry, HistoryKind, HistoryPage } from "@/types/repository";
import { isSafeRepositoryPath, isValidRepository, isValidRevision } from "@/lib/validation";

const GITHUB_API = "https://api.github.com";
import { AsyncLocalStorage } from "node:async_hooks";
const requests = new AsyncLocalStorage<AbortSignal>();
export function withGitHubDeadline<T extends Request>(handler: (req:T)=>Promise<Response>) {
  return (req:T) => requests.run(AbortSignal.any([req.signal, AbortSignal.timeout(45_000)]), () => handler(req));
}

let active = 0;
export async function boundedFetch(url: string, options: RequestInit) {
  const parent = requests.getStore();
  const deadline = AbortSignal.timeout(10_000);
  const signal = AbortSignal.any([deadline,...(parent ? [parent] : []),...(options.signal ? [options.signal] : [])]);
  signal.throwIfAborted();
  if (active >= 32) throw new Error("GitHub requests busy. Retry shortly.");
  active++;
  try {
    const response = await fetch(url,{...options,signal,redirect:"error",cache:"no-store"});
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return response;
    }
    const cap = url.includes("/contents/") ? 256000 : url.includes("/git/trees/") ? 16_000_000 : 4_000_000;
    if (Number(response.headers.get("content-length")) > cap) {
      await response.body.cancel();
      throw new Error("GitHub response exceeds the size limit.");
    }
    const reader = response.body.getReader();
    let size = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>cap) { await reader.cancel(); throw new Error("GitHub response exceeds the size limit."); }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    if (url.includes("/contents/") && bytes.includes(0)) throw new Error("Binary file skipped.");
    return new Response(bytes,{status:response.status,headers:response.headers});
  } finally { active--; }
}

// Best-effort guest budget per server instance. Never share a user's quota.
let guestPending = 0;
let guestWindow = { reset: 0, remaining: Infinity };
export class GitHubLimit extends Error {
  constructor(public retryAt: number, guest: boolean, reserve = false) {
    const when = new Date(retryAt).toISOString().slice(11, 19);
    super((reserve ? "GitHub guest quota is low. Bulk scans paused to keep history available." : "GitHub API rate limit reached.") +
      " Retry after " + when + " UTC." + (guest ? " Sign in with GitHub for a separate quota." : ""));
  }
}

export function githubLimitResponse(error: unknown) {
  if (!(error instanceof GitHubLimit)) return null;
  return Response.json({ error: error.message, retryAt: error.retryAt }, {
    status: 429, headers: { "Cache-Control": "private, no-store", "Retry-After": String(Math.max(1, Math.ceil((error.retryAt - Date.now()) / 1000))) },
  });
}

async function githubRequest(url: string, options: RequestInit, bulk = false) {
  const guest = options.cache !== "no-store";
  const now = Date.now();
  if (guest && guestWindow.reset > now) {
    if (guestWindow.remaining <= 0 || (bulk && guestWindow.remaining - guestPending <= 8)) {
      throw new GitHubLimit(guestWindow.reset, true, guestWindow.remaining > 0);
    }
  }
  if (guest) guestPending++;
  let response: Response;
  try {
    response = await boundedFetch(url, options);
    // One bounded retry for transient gateway failures. Never replay a quota denial.
    if (!bulk && [502,503,504].includes(response.status) && !response.headers.has("retry-after")) {
      await new Promise(resolve => setTimeout(resolve, 200 + Math.floor(Math.random()*151)));
      response = await boundedFetch(url, options);
    }
  }
  finally { if (guest) guestPending--; }
  const remaining = response.headers.get("x-ratelimit-remaining");
  const reset = Number(response.headers.get("x-ratelimit-reset")) * 1000;
  if (guest && remaining !== null && reset > Date.now() && Number.isFinite(Number(remaining))) {
    if (guestWindow.reset <= Date.now()) guestWindow = { reset, remaining: Number(remaining) };
    else if (guestWindow.reset === reset) guestWindow.remaining = Math.min(guestWindow.remaining, Number(remaining));
  }
  if (response.status === 429 || (response.status === 403 && (remaining === "0" || response.headers.has("retry-after")))) {
    const seconds = Number(response.headers.get("retry-after"));
    const retryAt = remaining === "0" && reset > Date.now() ? reset : Date.now() + (seconds > 0 ? seconds : 60) * 1000;
    if (guest) guestWindow = { remaining: 0, reset: retryAt };
    throw new GitHubLimit(retryAt, guest);
  }
  return response;
}

function githubFetchOptions(headers: Record<string, string>, accessToken?: string): RequestInit {
  // Authenticated responses are user-specific and must not enter the shared data cache.
  if (accessToken) return { headers, cache: "no-store" };

  // boundedFetch uses no-store for every live authorization check.
  return { headers };
}

function repositoryUrl(owner: string, repo: string): string {
  if (!isValidRepository(owner, repo)) throw new Error("Invalid repository identifier");
  return `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function contentPath(path: string): string {
  if (!isSafeRepositoryPath(path)) throw new Error("Invalid repository path");
  return path.split("/").map(encodeURIComponent).join("/");
}

import { redis } from "./redis";

export interface RepositoryRevision {
  commitSha: string;
  treeSha: string;
}

export interface RepositoryTreeResult extends RepositoryRevision {
  tree: GitTreeItem[];
  truncated: boolean;
}

const REDIS_CACHE_TTL = 600;
const MAX_CACHED_CONTENT_CHARS = 250_000;
const SHA_PATTERN = /^[a-f0-9]{40}$/i;

export function isHistoryKind(value: unknown): value is HistoryKind {
  return value === "commits" || value === "branches" || value === "tags" || value === "releases";
}

export async function fetchRepoHistory(
  owner: string, repo: string, kind: HistoryKind, page: number, token?: string
): Promise<HistoryPage> {
  if (!isHistoryKind(kind) || !Number.isInteger(page) || page < 1 || page > 1000) {
    throw new Error("Invalid history request");
  }
  const query = new URLSearchParams({ per_page: "20", page: String(page) });
  const response = await githubRequest(`${repositoryUrl(owner, repo)}/${kind}?${query}`, githubFetchOptions(headersFor(token), token));
  if (!response.ok) throw new Error(`Could not load ${kind} (${response.status})`);
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error("GitHub returned invalid repository history");
  const entries: HistoryEntry[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    if (kind === "commits") {
      if (typeof item.sha !== "string" || !SHA_PATTERN.test(item.sha)) continue;
      const message = typeof item.commit?.message === "string" ? item.commit.message.split("\n")[0].slice(0, 200) : "Commit";
      entries.push({ id: item.sha, ref: item.sha, label: message, detail: item.sha.slice(0, 7), date: item.commit?.committer?.date });
    } else if (kind === "releases") {
      if (item.draft || typeof item.tag_name !== "string" || !isValidRevision(`tags/${item.tag_name}`)) continue;
      entries.push({ id: String(item.id), ref: `tags/${item.tag_name}`, label: typeof item.name === "string" && item.name ? item.name.slice(0, 200) : item.tag_name, detail: item.tag_name, date: item.published_at ?? undefined });
    } else {
      if (typeof item.name !== "string" || typeof item.commit?.sha !== "string" || !SHA_PATTERN.test(item.commit.sha)) continue;
      // Pin branches and tags to the commit returned by the history response.
      entries.push({ id: item.name, ref: item.commit.sha, label: item.name, detail: item.commit.sha.slice(0, 7) });
    }
  }
  const nextPage = page < 1000 && /rel="next"/.test(response.headers.get("link") ?? "") ? page + 1 : null;
  return { entries, nextPage };
}

function headersFor(accessToken?: string, accept = "application/vnd.github+json") {
  const headers: Record<string, string> = { Accept: accept };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

// A slow optional cache must not add a timeout for every file in a repository.
let cacheRetryAt = 0;
async function cacheOperation<T>(request: () => Promise<T>): Promise<T | null> {
  if (Date.now() < cacheRetryAt) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Cache deadline")), 600);
    })]);
  } catch {
    cacheRetryAt = Date.now() + 15_000;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Never read or write shared Redis entries for authenticated GitHub requests. */
export async function readPublicCache<T>(key: string, token?: string): Promise<T | null> {
  const client = redis;
  if (!client || token) return null;
  return cacheOperation(() => client.get<T>(key));
}

export async function writePublicCache<T>(key: string, value: T, token?: string, ttl = REDIS_CACHE_TTL) {
  const client = redis;
  if (!client || token) return;
  await cacheOperation(() => client.setex(key, ttl, value));
}

export async function resolveRepoRevision(owner: string, repo: string, accessToken?: string, ref?: string): Promise<RepositoryRevision> {
  if (ref !== undefined && !isValidRevision(ref)) throw new Error("Invalid repository revision");
  const repoUrl = repositoryUrl(owner, repo);
  const options = githubFetchOptions(headersFor(accessToken), accessToken);
  // Listing one commit defaults to the repository's current default branch.
  const endpoint = ref ? "/commits/" + encodeURIComponent(ref) : "/commits?per_page=1";
  const response = await githubRequest(repoUrl + endpoint, options);
  if (!response.ok) throw new Error(`Repository revision not found or inaccessible (${response.status})`);
  const payload = await response.json();
  const data = ref ? payload : payload?.[0];
  if (!data) throw new Error("Repository has no commits");
  const commitSha = data.sha;
  const treeSha = data.commit?.tree?.sha;
  if (typeof commitSha !== "string" || typeof treeSha !== "string" ||
      !SHA_PATTERN.test(commitSha) || !SHA_PATTERN.test(treeSha)) {
    throw new Error("GitHub returned an invalid commit snapshot");
  }
  if (ref && SHA_PATTERN.test(ref) && ref.toLowerCase() !== commitSha.toLowerCase()) throw new Error("GitHub returned a different commit");
  return { commitSha, treeSha };
}

export async function fetchRepoTree(owner: string, repo: string, accessToken?: string, ref?: string): Promise<RepositoryTreeResult> {
  const revision = await resolveRepoRevision(owner, repo, accessToken, ref);
  const cacheKey = `v4:repo-tree:${owner}:${repo}:${revision.treeSha}`;
  const cached = await readPublicCache<Pick<RepositoryTreeResult, "tree" | "truncated">>(cacheKey, accessToken);
  if (cached) return { ...cached, ...revision };

  const response = await githubRequest(
    `${repositoryUrl(owner, repo)}/git/trees/${revision.treeSha}?recursive=1`,
    githubFetchOptions(headersFor(accessToken), accessToken)
  );
  if (!response.ok) throw new Error(`Failed to fetch repository tree (${response.status})`);
  const data = await response.json();
  if (!Array.isArray(data.tree)) throw new Error("GitHub returned an invalid file tree");
  const result = { tree: data.tree as GitTreeItem[], truncated: Boolean(data.truncated) };
  await writePublicCache(cacheKey, result, accessToken);
  return { ...result, ...revision };
}

/** Read a specific commit when available; default reads first resolve to a commit. */
export async function fetchFileContent(
  owner: string, repo: string, path: string, accessToken?: string, ref?: string, bulk = false
): Promise<string> {
  const url = repositoryUrl(owner, repo);
  const encodedPath = contentPath(path);
  const commitSha = (accessToken || bulk) && ref && SHA_PATTERN.test(ref)
    ? ref
    : (await resolveRepoRevision(owner, repo, accessToken, ref)).commitSha;
  const cacheKey = `v4:file-content:${owner}:${repo}:${commitSha}:${encodedPath}`;
  // Bulk calls follow a fresh, uncached revision resolution.
  const cached = await readPublicCache<{ content: string }>(cacheKey, accessToken);
  if (cached && typeof cached.content === "string") return cached.content;
  const response = await githubRequest(
    `${url}/contents/${encodedPath}?ref=${encodeURIComponent(commitSha)}`,
    githubFetchOptions(headersFor(accessToken, "application/vnd.github.raw+json"), accessToken), bulk
  );
  if (!response.ok) throw new Error(`Failed to fetch file content (${response.status})`);
  const content = await response.text();
  if (content.length <= MAX_CACHED_CONTENT_CHARS) {
    await writePublicCache(cacheKey, { content }, accessToken);
  }
  return content;
}

/** One immutable GitHub comparison request; the caller validates the merge base. */
export async function fetchComparePayload(owner: string, repo: string, before: string, after: string, token?: string): Promise<unknown> {
  if (!SHA_PATTERN.test(before) || !SHA_PATTERN.test(after)) throw new Error("Choose two resolved commits.");
  const response = await githubRequest(`${repositoryUrl(owner, repo)}/compare/${before}...${after}?per_page=30&page=1`, githubFetchOptions(headersFor(token), token));
  if (!response.ok) throw new Error(`GitHub could not provide edit details (${response.status}).`);
  return response.json();
}
