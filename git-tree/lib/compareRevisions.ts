import type { GitTreeItem } from "@/types";
import type { SnapshotOverview, TechnologyDeclaration } from "@/types/repository";

export type ComparisonStatus = "added" | "removed" | "modified" | "unchanged" | "uncertain";
export type ComparisonRow<T> = { key: string; left?: T; right?: T; status: ComparisonStatus };
export type TreeStage = { commitSha: string; tree: GitTreeItem[]; truncated: boolean };
export type DependencyStage = { commitSha: string; nodes: string[]; edges: { source: string; target: string }[]; treeTruncated: boolean; totalSourceFiles: number; analyzedFiles: number; failedFiles: number };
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

export function compareTrees(left: TreeStage, right: TreeStage) {
  const a = left.tree.filter(item => item.type === "blob");
  const b = right.tree.filter(item => item.type === "blob");
  const leftPartial = left.truncated || a.length > MAX_COMPARE_FILES;
  const rightPartial = right.truncated || b.length > MAX_COMPARE_FILES;
  return { leftCount: a.length, rightCount: b.length, leftPartial, rightPartial, rows: compare(a.slice(0, MAX_COMPARE_FILES), b.slice(0, MAX_COMPARE_FILES), f => f.path, (a, b) => a.sha === b.sha && a.mode === b.mode, leftPartial, rightPartial) };
}

export function technologyPartial(stage: SnapshotOverview) {
  return stage.treeTruncated || stage.manifests.skipped > 0 || stage.manifests.failed > 0 || stage.manifests.limited > 0;
}

function declarationKey(value: TechnologyDeclaration) {
  return JSON.stringify([value.ecosystem, value.scope, value.source, value.name]);
}

export function compareTechnology(left: SnapshotOverview, right: SnapshotOverview) {
  return compare(left.declarations, right.declarations, declarationKey, (a, b) => a.version === b.version, technologyPartial(left), technologyPartial(right));
}

export function dependencyPartial(stage: DependencyStage) {
  return stage.treeTruncated || stage.analyzedFiles < stage.totalSourceFiles || stage.failedFiles > 0;
}

export function compareDependencies(left: DependencyStage, right: DependencyStage) {
  return compare(left.edges, right.edges, e => JSON.stringify([e.source, e.target]), () => true, dependencyPartial(left), dependencyPartial(right));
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
