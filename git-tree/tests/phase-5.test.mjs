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

test("edit explanations use exact GitHub records and reject a different merge base", () => {
  const { summarizeComparePayload, fileChangeExplanation } = api;
  const raw = { merge_base_commit: { sha: "a" }, files: [{ filename: "src/chat.ts", additions: 3, deletions: 2, patch: "@@ -1,3 +1,4 @@ export function sendChat()\n+private code" }], commits: [{ commit: { message: "Improve chat\nExtra notes" } }], total_commits: 1 };
  assert.equal(summarizeComparePayload(raw, "b").available, false);
  const summary = summarizeComparePayload(raw, "a");
  assert.deepEqual(summary.commits, ["Improve chat"]);
  assert.deepEqual(summary.files[0].symbols, ["sendChat"]);
  assert.ok(!JSON.stringify(summary).includes("private code"));
  assert.equal(fileChangeExplanation({ key: "src/chat.ts", left: file("src/chat.ts", "a"), right: file("src/chat.ts", "b"), status: "modified" }, summary.files[0]), "3 lines added, 2 removed. Edits near sendChat.");
});

test("connection sample can confirm an edge change when the same source was checked in both stages", () => {
  const stage = edges => ({ commitSha: "a", nodes: ["src/a.ts"], edges, treeTruncated: false, totalSourceFiles: 100, analyzedFiles: 1, failedFiles: 0, allTargets: true, analyzedPaths: ["src/a.ts"] });
  const a = stage([{ source: "src/a.ts", target: "src/b.ts" }]);
  const b = stage([{ source: "src/a.ts", target: "src/c.ts" }]);
  assert.deepEqual(countChanges(compareDependencies(a, b)), { added: 1, removed: 1, modified: 0, unchanged: 0, uncertain: 0 });
  assert.equal(compareDependencies(a, { ...b, analyzedPaths: [] }).find(row => row.left).status, "uncertain");
});

test("one-sided additions cannot empty the other connection sample", () => {
  const extras = Array.from({length: 20}, (_,i) => file("a"+i+".js","new"));
  const before = tree([file("shared.ts","1"),file("z.py","1")]);
  const after = tree([...extras,file("shared.ts","2"),file("z.py","1")]);
  const pair = api.connectionSamples(compareTrees(before,after).rows,12);
  assert.deepEqual(pair.left,["shared.ts","z.py"]);
  assert.equal(pair.right[0],"shared.ts");
  assert.equal(pair.right.length,12);
  assert.deepEqual(api.connectionSamples(compareTrees(after,before).rows,12).right,pair.left);
});

test("a GitHub-confirmed manifest move retains both paths and version evidence",()=>{
 const a="old/package.json",b="new/package.json";
 const {rows}=compareTrees(tree([file(a,"one")]),tree([file(b,"two")]),{available:true,files:[{path:b,previousPath:a}]});
 assert.equal(rows.length,1);
 const diff=compareTechnology(stack([declaration("react","18",a)]),stack([declaration("react","19",b)]),rows);
 assert.equal(diff.length,1);
 assert.equal(diff[0].status,"modified");
 assert.equal(diff[0].left.source,a);
 assert.equal(diff[0].right.source,b);
});
