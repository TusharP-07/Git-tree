import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const { outputText } = ts.transpileModule(readFileSync(new URL("../lib/compareRevisions.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const api = {};
new Function("exports", outputText)(api);
const { compareTrees, compareTechnology, compareDependencies, countChanges, assertPinned, MAX_COMPARE_FILES } = api;
const file = (path, sha, mode = "100644") => ({ path, sha, mode, type: "blob" });
const tree = (tree, truncated = false) => ({ commitSha: "a", tree, truncated });

test("tree comparison separates added, removed, modified, unchanged and mode changes", () => {
  const left = tree([file("a", "1"), file("b", "2"), file("c", "3"), file("mode", "4"), file("z", "5")]);
  const right = tree([file("a", "1"), file("b", "new"), file("mode", "4", "100755"), file("d", "5"), { path: "folder", sha: "a", type: "tree" }]);
  const result = compareTrees(left, right);
  assert.deepEqual(countChanges(result.rows), { added: 1, removed: 2, modified: 2, unchanged: 1, uncertain: 0 });
  assert.equal(result.rightCount, 4);
});

test("partial trees never mislabel unobserved files as additions or removals", () => {
  const result = compareTrees(tree([file("a", "1")], true), tree([file("b", "2")], true));
  assert.equal(result.leftPartial, true);
  assert.deepEqual(countChanges(result.rows), { added: 0, removed: 0, modified: 0, unchanged: 0, uncertain: 2 });
  assert.equal(compareTrees(tree([file("a", "1")]), tree([file("b", "2")], true)).rows[0].status, "uncertain");
});

test("large trees are bounded with an explicit partial flag", () => {
  const entries = Array.from({ length: MAX_COMPARE_FILES + 1 }, (_, n) => file(`src/f${n}`, String(n)));
  const result = compareTrees(tree(entries), tree(entries));
  assert.equal(result.rows.length, MAX_COMPARE_FILES);
  assert.equal(result.leftCount, MAX_COMPARE_FILES + 1);
  assert.equal(result.leftPartial, true);
});

const declaration = (name, version, source = "package.json", scope = "runtime") => ({ name, version, source, scope, ecosystem: "npm" });
const stack = (declarations, skipped = 0) => ({ declarations, treeTruncated: false, manifests: { skipped, failed: 0, limited: 0 } });
test("technology comparisons preserve manifest locations and dependency scopes", () => {
  const left = stack([declaration("next", "1"), declaration("next", "2", "app/package.json"), declaration("eslint", "1", "package.json", "development")]);
  const right = stack([declaration("next", "3"), declaration("next", "2", "app/package.json"), declaration("eslint", "1", "package.json", "runtime")]);
  assert.deepEqual(countChanges(compareTechnology(left, right)), { added: 1, removed: 1, modified: 1, unchanged: 1, uncertain: 0 });
  assert.equal(compareTechnology(stack([], 1), right).every(r => r.status === "uncertain"), true);
});

test("detected imports distinguish different directions and respect analysis coverage", () => {
  const dep = (edges, analyzedFiles = 2) => ({ edges, totalSourceFiles: 2, analyzedFiles, failedFiles: 0, treeTruncated: false, nodes: ["a", "b"] });
  const a = dep([{ source: "a", target: "b" }]);
  const b = dep([{ source: "b", target: "a" }], 1);
  assert.deepEqual(countChanges(compareDependencies(a, b)), { added: 1, removed: 0, modified: 0, unchanged: 0, uncertain: 1 });
});

test("secondary analysis must be pinned to the already resolved commit", () => {
  assert.throws(() => assertPinned("a", { commitSha: "b" }), /different commit/);
  assert.deepEqual(assertPinned("a", { commitSha: "a" }), { commitSha: "a" });
});

test("folder graph aligns revisions, removes shared wrappers and preserves totals when grouping", () => {
  const { folderOverview } = api;
  const result = compareTrees(tree([file("project/src/a.ts", "1"), file("project/docs/old.md", "2"), file("project/README.md", "3")]), tree([file("project/src/a.ts", "2"), file("project/src/b.ts", "4"), file("project/README.md", "3")]));
  const overview = folderOverview(result.rows, 1);
  assert.equal(overview.root, "project");
  assert.deepEqual(overview.groups[0], { key: "folder:src", name: "src/", left: 1, right: 2, added: 1, removed: 0, modified: 1, uncertain: 0 });
  assert.equal(overview.groups.reduce((sum, group) => sum + group.left, 0), 3);
  assert.equal(overview.groups.reduce((sum, group) => sum + group.right, 0), 3);
  assert.equal(overview.groups[1].removed, 1);
  assert.deepEqual(folderOverview([]), { root: "Repository", groups: [] });
});
