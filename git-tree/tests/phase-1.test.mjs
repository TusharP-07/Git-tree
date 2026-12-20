import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import ts from "typescript";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const modules = new Map();
const cache = new Map();
let reads = 0, writes = 0;
function load(relative) {
  const file = resolve(root, relative);
  if (file === resolve(root, "lib/redis.ts")) return { redis: {
    async get(key) { reads++; return cache.get(key) ?? null; },
    async setex(key, _ttl, value) { writes++; cache.set(key, value); },
  }};
  if (modules.has(file)) return modules.get(file).exports;
  const loaded = { exports: {} };
  modules.set(file, loaded);
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const localRequire = spec => spec.startsWith("@/")
    ? load(spec.slice(2) + ".ts")
    : spec.startsWith(".") ? load(resolve(dirname(file), spec + ".ts")) : require(spec);
  new Function("require", "module", "exports", code)(localRequire, loaded, loaded.exports);
  return loaded.exports;
}
const { fetchRepoHistory } = load("lib/github.ts");
const { analyzeSnapshot, parseManifest, loadSnapshotOverview } = load("lib/snapshot.ts");
const { getPopoverPosition } = load("lib/popoverPosition.ts");
const a = "a".repeat(40), b = "b".repeat(40), treeSha = "c".repeat(40);
const pkgSha = "d".repeat(40), pySha = "e".repeat(40);
const tree = [
  { path: "package.json", type: "blob", sha: pkgSha, size: 250 },
  { path: "apps/web/package.json", type: "blob", sha: pkgSha, size: 250 },
  { path: "requirements.txt", type: "blob", sha: pySha, size: 60 },
  { path: "src/index.ts", type: "blob", sha: a },
  { path: "src/util.ts", type: "blob", sha: a },
  { path: "src", type: "tree", sha: a },
  { path: "Dockerfile", type: "blob", sha: a },
  { path: "pyproject.toml", type: "blob", sha: a },
];
const snapshot = { commitSha: a, treeSha, tree, truncated: false };
const originalFetch = globalThis.fetch;
let calls = [];
let fail = false;
function setup() {
  reads = 0; writes = 0; cache.clear(); calls = []; fail = false;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input); calls.push({ url, options });
    if (url.pathname.endsWith("/commits")) return Response.json([{ sha: a, commit: { message: "Initial commit\nDetails", committer: { date: "2024-01-01T00:00:00Z" } } }], { headers: { Link: '<https://api.github.com?page=2>; rel="next"' } });
    if (url.pathname.endsWith("/branches")) return Response.json([{ name: "release/v1", commit: { sha: b } }]);
    if (url.pathname.endsWith("/tags")) return Response.json([{ name: "v1.0", commit: { sha: a } }]);
    if (url.pathname.endsWith("/releases")) return Response.json([{ id: 1, tag_name: "v1.0", name: "Version 1", published_at: "2024-01-01T00:00:00Z" }, { id: 2, tag_name: "draft", draft: true }]);
    if (url.pathname.includes("/commits/")) return Response.json({ sha: a, commit: { tree: { sha: treeSha } } });
    if (url.pathname.includes("/git/trees/")) return Response.json({ tree, truncated: false });
    if (url.pathname.includes("/contents/")) {
      if (url.pathname.endsWith("requirements.txt")) return fail ? new Response("", { status: 403 }) : new Response("Django==5.0\nrequests>=2.31\n-r extras.txt");
      if (url.pathname.endsWith("package.json")) return Response.json({ dependencies: { next: "^16", react: "^19" }, devDependencies: { typescript: "^5" } });
    }
    throw new Error("Unexpected network request " + url.pathname);
  };
}
test.after(() => { globalThis.fetch = originalFetch; });

test("history pages pin commit/branch/tag selections and preserve release tag references", async () => {
  setup();
  const commits = await fetchRepoHistory("owner", "repo", "commits", 1);
  assert.deepEqual(commits.entries[0], { id: a, ref: a, label: "Initial commit", detail: a.slice(0,7), date: "2024-01-01T00:00:00Z" });
  assert.equal(commits.nextPage, 2);
  assert.equal(calls[0].url.searchParams.get("per_page"), "20");
  assert.equal((await fetchRepoHistory("owner", "repo", "branches", 1)).entries[0].ref, b);
  assert.equal((await fetchRepoHistory("owner", "repo", "tags", 1)).entries[0].ref, a);
  const releases = await fetchRepoHistory("owner", "repo", "releases", 1);
  assert.equal(releases.entries.length, 1);
  assert.equal(releases.entries[0].ref, "tags/v1.0");
});
test("history requests reject invalid type or pagination and preserve private cache policy", async () => {
  setup();
  await assert.rejects(fetchRepoHistory("owner", "repo", "../bad", 1));
  await assert.rejects(fetchRepoHistory("owner", "repo", "commits", 0));
  assert.equal(calls.length, 0);
  await fetchRepoHistory("owner", "repo", "branches", 1, "private-token");
  assert.equal(calls[0].options.cache, "no-store");
  assert.equal(calls[0].options.headers.Authorization, "Bearer private-token");
});
test("manifest parsing distinguishes scopes, strips URL credentials and flags unsupported lines", () => {
  const npm = parseManifest("npm", JSON.stringify({ dependencies: { next: "^16", custom: "https://user:secret@example.test/package" }, devDependencies: { typescript: "^5" } }));
  assert.equal(npm.declarations.find(item => item.name === "custom").version, "URL/source reference");
  assert.equal(npm.declarations.find(item => item.name === "typescript").scope, "development");
  const py = parseManifest("python", "Django==5.0\nmy_pkg>=1.0; python_version > '3.9'\n-r extras.txt");
  assert.equal(py.declarations[0].name, "django");
  assert.equal(py.declarations[1].name, "my-pkg");
  assert.equal(py.limited, true);
  assert.throws(() => parseManifest("npm", "not JSON"));
});
test("snapshot is pinned, duplicate manifests read once, and sources remain distinct", async () => {
  setup();
  const result = await loadSnapshotOverview("owner", "repo", undefined, a);
  assert.equal(result.commitSha, a);
  assert.equal(result.files, 7);
  assert.equal(result.directories, 1);
  assert.equal(result.languages.find(item => item.name === "TypeScript").files, 2);
  assert.equal(result.manifests.analyzed, 3);
  assert.equal(result.manifests.limited, 1);
  assert.ok(result.configurations.some(item => item.name === "Docker"));
  assert.equal(result.declarations.filter(item => item.name === "next").length, 2);
  const contents = calls.filter(call => call.url.pathname.includes("/contents/"));
  assert.equal(contents.length, 2);
  assert.ok(contents.every(call => call.url.searchParams.get("ref") === a));
  const before = calls.length;
  const later = await analyzeSnapshot("owner", "repo", { ...snapshot, commitSha: b });
  assert.equal(later.commitSha, b);
  assert.equal(calls.length, before);
});
test("private inventories use in-request reuse but bypass public caches", async () => {
  setup();
  await analyzeSnapshot("owner", "repo", snapshot);
  const before = calls.length, cacheRead = reads, cacheWrite = writes;
  await analyzeSnapshot("owner", "repo", snapshot, "private-token");
  assert.equal(calls.length - before, 2);
  assert.equal(reads, cacheRead);
  assert.equal(writes, cacheWrite);
  assert.ok(calls.slice(before).every(call => call.options.cache === "no-store"));
});
test("oversized, symbolic, failed and limited manifests are reported honestly", async () => {
  setup(); fail = true;
  const extra = [
    { path: "large/package.json", type: "blob", sha: b, size: 200000 },
    { path: "linked/package.json", type: "blob", sha: b, mode: "120000", size: 20 },
  ];
  const result = await analyzeSnapshot("owner", "repo", { ...snapshot, truncated: true, tree: [...tree, ...extra] });
  assert.equal(result.treeTruncated, true);
  assert.equal(result.manifests.skipped, 2);
  assert.equal(result.manifests.failed, 1);
  assert.equal(result.manifests.analyzed, 2);
  assert.equal(result.manifests.total, 5);
  assert.ok(!calls.some(call => /large|linked/.test(call.url.pathname)));
});

test("revision picker remains inside narrow, right-edge and bottom-edge viewports", () => {
  const right = getPopoverPosition({ left: 1120, top: 70, bottom: 110 }, 1200, 800);
  assert.ok(right.left + right.width <= 1200 - 12);
  assert.equal(right.top, 118);
  const narrow = getPopoverPosition({ left: 80, top: 100, bottom: 140 }, 360, 640);
  assert.equal(narrow.width, 336);
  assert.equal(narrow.left, 12);
  assert.ok(narrow.top + narrow.maxHeight <= 640 - 12);
  const bottom = getPopoverPosition({ left: 20, top: 550, bottom: 590 }, 800, 640);
  assert.ok("bottom" in bottom);
  assert.ok(bottom.bottom + bottom.maxHeight <= 640 - 12);
});
