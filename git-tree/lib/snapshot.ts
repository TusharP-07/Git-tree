import { GitHubLimit, fetchRepoTree, fetchFileContent, readPublicCache, writePublicCache, type RepositoryTreeResult } from "./github";
import type { ConfigurationSignal, SnapshotOverview, TechnologyDeclaration } from "@/types/repository";

const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_DECLARATIONS = 300;
const LIMIT_PUBLIC = 6;
const LIMIT_AUTH = 12;
type ManifestKind = "npm" | "python";
type Declaration = Omit<TechnologyDeclaration, "source">;
type ParsedManifest = { declarations: Declaration[]; limited: boolean };

const LANGUAGES: Record<string, string> = {
  js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript",
  py: "Python", java: "Java", kt: "Kotlin", go: "Go", rs: "Rust", rb: "Ruby",
  php: "PHP", cs: "C#", c: "C", cpp: "C++", h: "C/C++", swift: "Swift",
  vue: "Vue", svelte: "Svelte", css: "CSS", scss: "SCSS", html: "HTML",
  sql: "SQL", sh: "Shell", dart: "Dart",
};
const CONFIGS: Record<string, string> = {
  "dockerfile": "Docker", "docker-compose.yml": "Docker Compose", "docker-compose.yaml": "Docker Compose",
  "compose.yml": "Docker Compose", "compose.yaml": "Docker Compose", "go.mod": "Go modules",
  "cargo.toml": "Cargo / Rust", "pyproject.toml": "Python project", "pom.xml": "Maven",
  "build.gradle": "Gradle", "build.gradle.kts": "Gradle", "gemfile": "Ruby Bundler",
  "composer.json": "PHP Composer", "pubspec.yaml": "Dart / Flutter",
  "package-lock.json": "npm lockfile", "pnpm-lock.yaml": "pnpm lockfile", "yarn.lock": "Yarn lockfile",
};
function basename(path: string) { return path.split("/").pop()?.toLowerCase() ?? ""; }
function manifestKind(path: string): ManifestKind | null {
  const name = basename(path);
  if (name === "package.json") return "npm";
  if (/^requirements(?:[-_][a-z0-9_-]+)?\.txt$/.test(name)) return "python";
  return null;
}
function ignored(path: string) {
  return path.split("/").some(part => ["node_modules", ".git", "vendor", ".venv", "dist", "build", ".next"].includes(part));
}
function safeVersion(value: string) {
  return /:\/\/|git@/.test(value) ? "URL/source reference" : value.trim().slice(0, 180) || "unspecified";
}

export function parseManifest(kind: ManifestKind, content: string): ParsedManifest {
  const declarations: Declaration[] = [];
  let limited = false;
  function add(declaration: Declaration) {
    if (declarations.length >= MAX_DECLARATIONS) { limited = true; return; }
    declarations.push(declaration);
  }
  if (kind === "npm") {
    const data: unknown = JSON.parse(content);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid package manifest");
    const manifest = data as Record<string, unknown>;
    const fields = [
      ["dependencies", "runtime"], ["devDependencies", "development"],
      ["optionalDependencies", "optional"], ["peerDependencies", "peer"],
    ] as const;
    for (const [field, scope] of fields) {
      const values = manifest[field];
      if (values === undefined) continue;
      if (!values || typeof values !== "object" || Array.isArray(values)) { limited = true; continue; }
      for (const [name, version] of Object.entries(values)) {
        if (typeof version !== "string" || !/^(?:@[\w.-]+\/)?[\w.-]{1,214}$/.test(name)) { limited = true; continue; }
        add({ name, ecosystem: "npm", version: safeVersion(version), scope });
      }
    }
  } else {
    for (const raw of content.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const match = line.match(/^([a-zA-Z0-9][a-zA-Z0-9._-]*)(?:\[[\w,.-]+\])?\s*((?:===|==|~=|!=|<=|>=|<|>|@).*)?\s*(?:;.*)?$/);
      if (!match || line.startsWith("-")) { limited = true; continue; }
      const version = (match[2] ?? "").split(";")[0].split(/\s+#/)[0];
      add({ name: match[1].toLowerCase().replace(/[_.]+/g, "-"), ecosystem: "python", version: safeVersion(version), scope: "requirements" });
    }
  }
  return { declarations, limited };
}

export async function analyzeSnapshot(owner: string, repo: string, snapshot: RepositoryTreeResult, token?: string): Promise<SnapshotOverview> {
  const files = snapshot.tree.filter(item => item.type === "blob");
  const considered = files.filter(item => !ignored(item.path));
  const counts = new Map<string, number>();
  const configurations: ConfigurationSignal[] = [];
  for (const file of considered) {
    const ext = basename(file.path).split(".").pop() ?? "";
    const language = Object.hasOwn(LANGUAGES, ext) ? LANGUAGES[ext] : undefined;
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
    const base = basename(file.path);
    const name = Object.hasOwn(CONFIGS, base) ? CONFIGS[base] : undefined;
    if (name && configurations.length < 100) configurations.push({ name, source: file.path });
  }
  const candidates = considered.filter(file => manifestKind(file.path) !== null)
    .sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  const eligible = candidates.filter(file => file.mode !== "120000" && (file.size === undefined || file.size <= MAX_MANIFEST_BYTES));
  const selected = eligible.slice(0, token ? LIMIT_AUTH : LIMIT_PUBLIC);
  const parsedByBlob = new Map<string, Promise<ParsedManifest>>();
  const outcomes: Array<{ declarations: TechnologyDeclaration[]; status: "ok" | "limited" | "failed" }> = [];
  // Bounded concurrency and reuse within a request, even for authenticated repositories.
  for (let start = 0; start < selected.length; start += 3) {
    const batch = await Promise.all(selected.slice(start, start + 3).map(async file => {
      const kind = manifestKind(file.path)!;
      const key = `v3:manifest:${owner}:${repo}:${kind}:${file.sha}`;
      try {
        let pending = parsedByBlob.get(key);
        if (!pending) {
          pending = (async () => {
            const cached = await readPublicCache<ParsedManifest>(key, token);
            if (cached) return cached;
            const content = await fetchFileContent(owner, repo, file.path, token, snapshot.commitSha, true);
            if (content.length > MAX_MANIFEST_BYTES) throw new Error("Manifest exceeds analysis limit");
            const parsed = parseManifest(kind, content);
            await writePublicCache(key, parsed, token);
            return parsed;
          })();
          parsedByBlob.set(key, pending);
        }
        const parsed = await pending;
        return { declarations: parsed.declarations.map(item => ({ ...item, source: file.path })), status: parsed.limited ? "limited" as const : "ok" as const };
      } catch (error) {
        if (error instanceof GitHubLimit) throw error;
        return { declarations: [], status: "failed" as const };
      }
    }));
    outcomes.push(...batch);
  }
  return {
    commitSha: snapshot.commitSha, treeSha: snapshot.treeSha, treeTruncated: snapshot.truncated,
    files: files.length, directories: snapshot.tree.filter(item => item.type === "tree").length,
    languages: [...counts].map(([name, files]) => ({ name, files })).sort((a, b) => b.files - a.files || a.name.localeCompare(b.name)),
    declarations: outcomes.flatMap(result => result.declarations),
    configurations,
    manifests: {
      total: candidates.length,
      analyzed: outcomes.filter(result => result.status !== "failed").length,
      skipped: candidates.length - selected.length,
      failed: outcomes.filter(result => result.status === "failed").length,
      limited: outcomes.filter(result => result.status === "limited").length,
    },
  };
}

export async function loadSnapshotOverview(owner: string, repo: string, token?: string, ref?: string) {
  const tree = await fetchRepoTree(owner, repo, token, ref);
  return analyzeSnapshot(owner, repo, tree, token);
}
