import { GitHubLimit, fetchFileContent, readPublicCache, writePublicCache, type RepositoryTreeResult } from "./github";
import { extractImports, parseConfig, resolveImportPath } from "./parseImports";
import { classifyDependencyFeature, type DependencyFeature } from "./dependencyFeatures";

export const MAX_FILES_TO_PARSE = 60;
export const MAX_PUBLIC_FILES_TO_PARSE = 40;
const CONCURRENCY = 5;
const SUPPORTED_EXTENSIONS = new Set(["js", "jsx", "ts", "tsx", "mjs", "cjs", "py"]);

type ParsedFile = { imports: string[]; feature: DependencyFeature };

function extensionOf(path: string) {
  return path.split(".").pop()?.toLowerCase() || "";
}

async function mapWithConcurrency<T, R>(items: T[], mapper: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await mapper(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return results;
}

/** Reuse parsed content across public snapshots, but resolve imports against the current tree. */
export async function analyzeDependencies(
  owner: string, repo: string, snapshot: RepositoryTreeResult, token?: string,
  options?: { paths: string[]; limit: number; allTargets?: boolean }
) {
  const allPaths = new Set(snapshot.tree.filter(item => item.type === "blob").map(item => item.path));
  const candidates = snapshot.tree.filter(item => item.type === "blob" && SUPPORTED_EXTENSIONS.has(extensionOf(item.path)));
  const sources = candidates.filter(f => f.mode !== "120000" && (f.size ?? 0) <= 256000 &&
    !/(^|\/)(node_modules|vendor|dist|build|coverage|generated|__pycache__|\.next|\.venv|venv)(\/|$)|\.(min|generated|bundle|d)\.[jt]sx?$/i.test(f.path));
  // Leave headroom for tree, revision and chat requests when unauthenticated.
  const cap = token ? MAX_FILES_TO_PARSE : MAX_PUBLIC_FILES_TO_PARSE;
  const byPath = new Map(sources.map(file => [file.path, file]));
  const selected = options ? [...new Set(options.paths)].slice(0, Math.min(cap, options.limit)).flatMap(path => byPath.has(path) ? [byPath.get(path)!] : []) : sources.slice(0, cap);
  const selectedPaths = new Set(selected.map(file => file.path));

  const configFiles = snapshot.tree.filter(f => f.type === "blob" && f.mode !== "120000" && (f.size ?? 0) <= 64000 &&
    /(^|\/)(ts|js)config\.json$/.test(f.path) && !/(^|\/)(node_modules|dist|vendor)\//.test(f.path) &&
    selected.some(file => file.path.startsWith(f.path.slice(0,f.path.lastIndexOf("/")+1))));
  const configs = (await mapWithConcurrency(configFiles.slice(0,5), async f => {
    try { return parseConfig(f.path, await fetchFileContent(owner, repo, f.path, token, snapshot.commitSha, true)); }
    catch (e) { if (e instanceof GitHubLimit) throw e; return null; }
  })).filter(c=>c!==null).sort((a,b)=>b.dir.length-a.dir.length);
  let unresolved = 0, external = 0;
  const analysis = await mapWithConcurrency(selected, async file => {
    const extension = extensionOf(file.path);
    // Classification is path-dependent, so include the path as well as the immutable blob SHA.
    const key = `v5:parsed-imports:${owner}:${repo}:${file.sha}:${encodeURIComponent(file.path)}`;
    try {
      let parsed = await readPublicCache<ParsedFile>(key, token);
      if (!parsed) {
        const content = await fetchFileContent(owner, repo, file.path, token, snapshot.commitSha, true);
        parsed = { imports: extractImports(content, extension), feature: classifyDependencyFeature(file.path, content) };
        await writePublicCache(key, parsed, token);
      }
      const edges = parsed.imports
        .map(path => {
          const target = resolveImportPath(file.path, path, allPaths, extension === "py", configs);
          if (!target) {
            if (path.startsWith(".") || path.startsWith("@/")) unresolved++;
            else external++;
          }
          return target;
        })
        .filter((target): target is string => target !== null && (options?.allTargets || selectedPaths.has(target)))
        .map(target => ({ source: file.path, target }));
      return { feature: parsed.feature, edges, success: true };
    } catch (error) {
      if (error instanceof GitHubLimit) throw error;
      return { feature: classifyDependencyFeature(file.path, ""), edges: [], success: false };
    }
  });

  const edges = [...new Map(analysis.flatMap(item => item.edges).map(edge => [`${edge.source}->${edge.target}`, edge])).values()];
  return {
    commitSha: snapshot.commitSha,
    unresolved, external, configsSkipped: configFiles.length - configs.length,
    nodes: selected.map(file => file.path),
    edges,
    features: Object.fromEntries(analysis.map((item, index) => [selected[index].path, item.feature])),
    treeTruncated: snapshot.truncated,
    totalSourceFiles: candidates.length,
    analyzedFiles: analysis.filter(item => item.success).length,
    failedFiles: analysis.filter(item => !item.success).length,
    ...(options?.allTargets ? { analyzedPaths: selected.filter((_, i) => analysis[i].success).map(file => file.path), allTargets: true } : {}),
  };
}
