import type { GitTreeItem } from "@/types";
import type { SnapshotOverview, TechnologyDeclaration } from "@/types/repository";

export type ComparisonStatus = "added" | "removed" | "modified" | "unchanged" | "uncertain";
export type ComparisonRow<T> = { key: string; left?: T; right?: T; status: ComparisonStatus };
export type TreeStage = { commitSha: string; tree: GitTreeItem[]; truncated: boolean };
export type DependencyStage = { commitSha: string; nodes: string[]; edges: { source: string; target: string }[]; treeTruncated: boolean; unresolved?: number; configsSkipped?: number; totalSourceFiles: number; analyzedFiles: number; failedFiles: number; analyzedPaths?: string[]; allTargets?: boolean };
export const MAX_COMPARE_FILES = 25_000;

function compare<T>(left: T[], right: T[], key: (value: T) => string, same: (a: T, b: T) => boolean, leftPartial: boolean, rightPartial: boolean): ComparisonRow<T>[] {
  const a = new Map(left.map(value => [key(value), value]));
  const b = new Map(right.map(value => [key(value), value]));
  return [...new Set([...a.keys(), ...b.keys()])].sort().map(key => {
    const left = a.get(key), right = b.get(key);
    const status = left !== undefined && right !== undefined ? same(left, right) ? "unchanged" : "modified" : left !== undefined ? rightPartial ? "uncertain" : "removed" : leftPartial ? "uncertain" : "added";
    return { key, left, right, status };
  });
}

export function compareTrees(left: TreeStage, right: TreeStage, evidence?: ChangeEvidence) {
  const a = left.tree.filter(item => item.type === "blob");
  const b = right.tree.filter(item => item.type === "blob");
  const leftPartial = left.truncated || a.length > MAX_COMPARE_FILES;
  const rightPartial = right.truncated || b.length > MAX_COMPARE_FILES;
  const rows = compare(a.slice(0, MAX_COMPARE_FILES), b.slice(0, MAX_COMPARE_FILES), f => f.path, (a, b) => a.sha === b.sha && a.mode === b.mode, leftPartial, rightPartial);
  const byPath = new Map(rows.map(row=>[row.key,row]));
  for (const move of evidence?.available ? evidence.files : []) {
    if (!move.previousPath) continue;
    const from = byPath.get(move.previousPath), to = byPath.get(move.path);
    if (from?.status !== "removed" || to?.status !== "added") continue;
    byPath.delete(from.key);
    byPath.set(to.key,{...to,left:from.left,status:"modified"});
  }
  return {leftCount:a.length,rightCount:b.length,leftPartial,rightPartial,rows:[...byPath.values()]};
}

export function technologyPartial(stage: SnapshotOverview) {
  return stage.treeTruncated || stage.manifests.skipped > 0 || stage.manifests.failed > 0 || stage.manifests.limited > 0;
}

function declarationKey(value: TechnologyDeclaration) {
  return JSON.stringify([value.ecosystem, value.scope, value.source, value.name]);
}

export function compareTechnology(left: SnapshotOverview, right: SnapshotOverview, files: ComparisonRow<GitTreeItem>[] = []) {
  const moves = new Map(files.flatMap(r=>r.left && r.right && r.left.path!==r.right.path ? [[r.left.path,r.right.path] as const] : []));
  return compare(left.declarations, right.declarations, d=>declarationKey({...d,source:moves.get(d.source) ?? d.source}), (a, b) => a.source===b.source && a.version === b.version, technologyPartial(left), technologyPartial(right));
}

export function dependencyPartial(stage: DependencyStage) {
  return stage.treeTruncated || Boolean(stage.unresolved || stage.configsSkipped) || stage.analyzedFiles < stage.totalSourceFiles || stage.failedFiles > 0;
}

export function compareDependencies(left: DependencyStage, right: DependencyStage) {
  const rows = compare(left.edges, right.edges, e => JSON.stringify([e.source, e.target]), () => true, dependencyPartial(left), dependencyPartial(right));
  const a = new Set(left.allTargets && !left.treeTruncated ? left.analyzedPaths : []);
  const b = new Set(right.allTargets && !right.treeTruncated ? right.analyzedPaths : []);
  return rows.map(row => {
    const source = (row.left ?? row.right)!.source;
    return row.status === "uncertain" && a.has(source) && b.has(source) && !left.unresolved && !right.unresolved && !left.configsSkipped && !right.configsSkipped ? { ...row, status: row.left ? "removed" as const : "added" as const } : row;
  });
}

export function countChanges<T>(rows: ComparisonRow<T>[]) {
  const counts = { added: 0, removed: 0, modified: 0, unchanged: 0, uncertain: 0 };
  for (const row of rows) counts[row.status]++;
  return counts;
}

export function assertPinned<T extends { commitSha: string }>(expected: string, stage: T): T {
  if (expected !== stage.commitSha) throw new Error("The analysis returned a different commit. Please compare again.");
  return stage;
}

/** Compact, aligned folder branches for a visual comparison. No additional requests. */
export function folderOverview(rows: ComparisonRow<GitTreeItem>[], limit = 6) {
  // Folder totals count both ends of a confirmed move.
  rows = rows.flatMap<ComparisonRow<GitTreeItem>>(r=>r.left && r.right && r.left.path!==r.right.path ?
    [{key:r.left.path,left:r.left,status:"removed"},{key:r.right.path,right:r.right,status:"added"}] : [r]);
  const paths = rows.map(row => row.key.split("/"));
  const prefix: string[] = [];
  while (paths.length && paths.every(parts => parts.length > prefix.length + 1 && parts[prefix.length] === paths[0][prefix.length])) prefix.push(paths[0][prefix.length]);
  type Group = { key: string; name: string; left: number; right: number; added: number; removed: number; modified: number; uncertain: number };
  const groups = new Map<string, Group>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], parts = paths[i].slice(prefix.length);
    const key = parts.length > 1 ? `folder:${parts[0]}` : "root";
    const group = groups.get(key) ?? { key, name: parts.length > 1 ? parts[0] + "/" : "Root files", left: 0, right: 0, added: 0, removed: 0, modified: 0, uncertain: 0 };
    if (row.left) group.left++;
    if (row.right) group.right++;
    if (row.status !== "unchanged") group[row.status]++;
    groups.set(key, group);
  }
  const sorted = [...groups.values()].sort((a, b) => (b.added + b.removed + b.modified + b.uncertain) - (a.added + a.removed + a.modified + a.uncertain) || b.left + b.right - a.left - a.right || a.name.localeCompare(b.name));
  const visible = sorted.slice(0, limit);
  if (sorted.length > limit) {
    const other: Group = { key: "other", name: `Other (${sorted.length - limit} groups)`, left: 0, right: 0, added: 0, removed: 0, modified: 0, uncertain: 0 };
    for (const group of sorted.slice(limit)) for (const field of ["left", "right", "added", "removed", "modified", "uncertain"] as const) other[field] += group[field];
    visible.push(other);
  }
  return { root: prefix.join("/") || "Repository", groups: visible };
}
export type FileChangeEvidence = { path: string; additions: number; deletions: number; previousPath?: string; symbols: string[] };
export type ChangeEvidence = { files: FileChangeEvidence[]; commits: string[]; available: boolean; limited: boolean };

/** The comparison API describes merge-base to target; only use it for the selected baseline. */
export function summarizeComparePayload(payload: unknown, before: string): ChangeEvidence {
  const empty = { files: [], commits: [], available: false, limited: false };
  if (!payload || typeof payload !== "object") return empty;
  const data = payload as { merge_base_commit?: { sha?: string }; files?: unknown[]; commits?: { commit?: { message?: string } }[]; total_commits?: number };
  if (data.merge_base_commit?.sha !== before || !Array.isArray(data.files)) return empty;
  const files: FileChangeEvidence[] = [];
  for (const raw of data.files.slice(0, 300)) {
    if (!raw || typeof raw !== "object") continue;
    const f = raw as { filename?: string; previous_filename?: string; additions?: number; deletions?: number; patch?: string };
    if (typeof f.filename !== "string" || !Number.isSafeInteger(f.additions) || !Number.isSafeInteger(f.deletions) || f.additions! < 0 || f.deletions! < 0) continue;
    const symbols = new Set<string>();
    // Only extract named declarations from hunk headings; never return source code or raw patches.
    if (typeof f.patch === "string") for (const line of f.patch.slice(0, 100_000).split("\n")) {
      const name = line.match(/^@@[^\n]*?@@\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|def)\s+([A-Za-z_$][\w$]{0,63})\b/)?.[1];
      if (name) symbols.add(name);
      if (symbols.size >= 3) break;
    }
    files.push({ path: f.filename, additions: f.additions!, deletions: f.deletions!, previousPath: typeof f.previous_filename === "string" ? f.previous_filename : undefined, symbols: [...symbols] });
  }
  const commits = (Array.isArray(data.commits) ? data.commits : []).map(c => c.commit?.message?.split(/\r?\n/)[0].slice(0, 140)).filter((message): message is string => Boolean(message)).slice(-4).reverse();
  return { files, commits, available: true, limited: data.files.length >= 300 || (data.total_commits ?? 0) > (data.commits?.length ?? 0) };
}

export function fileChangeExplanation(row: ComparisonRow<GitTreeItem>, evidence?: FileChangeEvidence) {
  if (row.status === "uncertain") return "This file was not observed in both versions; its change cannot be confirmed.";
  if (row.status === "unchanged") return "The file content and permissions are unchanged.";
  if (row.status === "removed") return evidence?.previousPath === row.key ? "The file moved to a different path." : "This file is no longer present at this path.";
  if (evidence?.previousPath && evidence.previousPath !== row.key) return `Moved from ${evidence.previousPath}; ${evidence.additions} lines added, ${evidence.deletions} removed.`;
  if (row.status === "added") return evidence && evidence.additions ? `New file, with ${evidence.additions} lines added.` : "A new file was added to the project.";
  const permissions = row.left?.mode !== row.right?.mode ? " File permissions also changed." : "";
  if (row.left?.sha === row.right?.sha) return "File permissions changed; the content stayed the same.";
  if (!evidence || !evidence.additions && !evidence.deletions) return `File contents changed.${permissions} Exact edits are not available.`;
  const detail = `${evidence.additions} lines added, ${evidence.deletions} removed.`;
  return `${detail}${evidence.symbols.length ? ` Edits near ${evidence.symbols.join(", ")}.` : ""}${permissions}`;
}

// Select independently within each stage so a large addition cannot crowd out
// the entire before sample. Prioritize shared edits for paired evidence.
export function connectionSamples(rows: ComparisonRow<GitTreeItem>[], limit: number) {
  const candidates = rows.filter(row => /\.(js|jsx|ts|tsx|py)$/i.test(row.key));
  const rank = (status: ComparisonStatus) => status === "modified" ? 0 : status === "unchanged" ? 2 : 1;
  candidates.sort((a,b) => rank(a.status) - rank(b.status) || a.key.localeCompare(b.key));
  const select = (side: "left" | "right") => candidates.filter(row => row[side]).slice(0, limit).map(row => row[side]!.path ?? row.key);
  return { left: select("left"), right: select("right") };
}
