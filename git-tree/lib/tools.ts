import { allowedSource, redact } from "./aiSafety";
import { tool } from "ai";
import { z } from "zod";
import { fetchRepoTree, fetchFileContent } from "./github";
import type { GitTreeItem } from "@/types";

const MAX_CHAT_FILE_CHARS = 6_000;
const MAX_CHAT_TREE_ENTRIES = 200;
const MAX_DISTINCT_FILE_READS = 6;
const MAX_DISTINCT_LISTS = 6;

function listChildren(tree: GitTreeItem[], path: string) {
  const normalizedPath = path.endsWith("/") ? path.slice(0, -1) : path;
  const prefix = normalizedPath ? `${normalizedPath}/` : "";
  const children = new Set<string>();
  for (const item of tree) {
    if (!item.path.startsWith(prefix)) continue;
    const remaining = item.path.slice(prefix.length);
    const nextSlashIndex = remaining.indexOf("/");
    children.add(nextSlashIndex === -1 ? item.path : prefix + remaining.slice(0, nextSlashIndex) + "/");
  }
  const result = [...children].sort();
  if (result.length > MAX_CHAT_TREE_ENTRIES) return [...result.slice(0, MAX_CHAT_TREE_ENTRIES), `(Showing the first ${MAX_CHAT_TREE_ENTRIES} entries of ${result.length}.)`];
  return result.length ? result : ["(Empty directory or path not found)"];
}

export async function executeListFiles(owner: string, repo: string, path: string, accessToken?: string, ref?: string) {
  try { return listChildren((await fetchRepoTree(owner, repo, accessToken, ref)).tree, path); }
  catch (err) { return [(err as Error).message]; }
}

export function getChatTools(owner: string, repo: string, accessToken?: string, ref?: string) {
  // These promises belong to one chat request only, never to another user or revision.
  let tree: ReturnType<typeof fetchRepoTree> | undefined;
  const listings = new Map<string, Promise<string[]>>();
  const contents = new Map<string, Promise<string>>();
  return {
    listFiles: tool({
      description: "List direct files and folders. Use the root first, then the most relevant directory. Avoid repeated listings.",
      inputSchema: z.object({ path: z.string().max(500).describe("Directory path; '' means root.") }),
      execute: async ({ path }) => {
        const key = path.replace(/\/$/, "");
        const existing = listings.get(key);
        if (existing) return existing;
        if (listings.size >= MAX_DISTINCT_LISTS) return ["Directory exploration limit reached. Answer using the available evidence."];
        tree ??= fetchRepoTree(owner, repo, accessToken, ref);
        const pending = tree.then(snapshot => {
          const children = listChildren(snapshot.tree.filter(item=>allowedSource(item.path)), key).map(redact).slice(0,80).map(s=>s.slice(0,180));
          if (key) return children;
          // Include a few overview paths even in nested projects, so the next step can read useful files directly.
          const hints = snapshot.tree.filter(item => item.type === "blob" && allowedSource(item.path) && /(?:^|\/)(?:readme(?:\.[^/]+)?|package\.json|requirements\.txt|pyproject\.toml)$/i.test(item.path) && !/(?:^|\/)(?:node_modules|vendor|\.git)(?:\/|$)/.test(item.path)).sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path)).slice(0, 12).map(item => redact(item.path));
          return hints.length ? [...children, "Overview files available (read the exact paths):", ...hints] : children;
        }).catch(() => ["Listing unavailable."]);
        listings.set(key, pending);
        return pending;
      },
    }),
    getFileContent: tool({
      description: "Read a relevant file such as README, package.json, or source code. Prefer the most informative files; avoid repeated reads.",
      inputSchema: z.object({ path: z.string().min(1).max(500).describe("Exact repository file path.") }),
      execute: async ({ path }) => {
        const existing = contents.get(path);
        if (existing) return existing;
        if (contents.size >= MAX_DISTINCT_FILE_READS) return "File read limit reached. Answer using the available evidence.";
        if (!allowedSource(path)) return "File excluded.";
        tree ??= fetchRepoTree(owner, repo, accessToken, ref);
        const pending = tree.then(snapshot => {
          const file = snapshot.tree.find(f => f.path === path && f.type === "blob");
          if (!file || file.mode === "120000" || (file.size ?? 0) > 256000) return "File excluded.";
          return fetchFileContent(owner, repo, path, accessToken, ref);
        }).then(redact).then(content => content.length > MAX_CHAT_FILE_CHARS ? `${content.slice(0, MAX_CHAT_FILE_CHARS)}\n\n[File truncated for chat.]` : content).catch(() => "File unavailable.");
        contents.set(path, pending);
        return pending;
      },
    }),
  };
}
