import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import ts from "typescript";

// Load the real TypeScript modules without Next.js, external services or additional dependencies.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const cachedModules = new Map();
const cache = new Map();
test("tree layout keeps separate roots, centers parents, and preserves input positions", () => {
  const { layoutTree } = load("lib/layoutGraph.ts");
  const nodes = ["dir/a", "dir", "dir/b", "dir/b/c", "other"].map(id => ({ id, position: { x: 0, y: 0 } }));
  const edges = [["dir","dir/a"], ["dir","dir/b"], ["dir/b","dir/b/c"]].map(([source,target]) => ({ source, target }));
  const result = layoutTree(nodes, edges);
  const [a, dir, b, c, other] = result.nodes.map(n => n.position);
  assert.equal(dir.x, (a.x + b.x) / 2);
  assert.ok(a.x < b.x && b.x < other.x);
  assert.ok(dir.y === other.y && b.y === a.y && a.y > dir.y && c.y > b.y);
  assert.equal(b.x, c.x);
  assert.equal(result.edges, edges);
  assert.ok(nodes.every(n => !n.position.x && !n.position.y));
  assert.deepEqual(layoutTree([], []), { nodes: [], edges: [] });
});
let cacheReads = 0;
let cacheWrites = 0;
function load(relative) {
  const file = resolve(root, relative);
  if (file === resolve(root, "lib/redis.ts")) return { redis: {
    async get(key) { cacheReads++; return cache.get(key) ?? null; },
    async setex(key, _ttl, value) { cacheWrites++; cache.set(key, value); },
  }};
  if (cachedModules.has(file)) return cachedModules.get(file).exports;
  const loaded = { exports: {} };
  cachedModules.set(file, loaded);
  const compiled = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const localRequire = spec => spec.startsWith("@/")
    ? load(spec.slice(2) + ".ts")
    : spec.startsWith(".") ? load(resolve(dirname(file), spec + ".ts")) : require(spec);
  new Function("require", "module", "exports", compiled)(localRequire, loaded, loaded.exports);
  return loaded.exports;
}

const { isValidRevision, isValidRepository } = load("lib/validation.ts");
const { fetchRepoTree, fetchFileContent } = load("lib/github.ts");
const { analyzeDependencies } = load("lib/analyzeDependencies.ts");
const a = "a".repeat(40), b = "b".repeat(40), treeA = "c".repeat(40), treeB = "d".repeat(40);
const files = [
  { path: "src/main.ts", type: "blob", sha: "e".repeat(40) },
  { path: "src/helper.ts", type: "blob", sha: "f".repeat(40) },
];
const snapshot = { commitSha: a, treeSha: treeA, tree: files, truncated: false };
let calls = [];
let failPath = "";
let nextCommit = a;
const originalFetch = globalThis.fetch;
function setup() {
  cache.clear(); cacheReads = 0; cacheWrites = 0; calls = []; failPath = ""; nextCommit = a;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    calls.push({ url, options });
    if (url.pathname.endsWith("/commits") && url.searchParams.get("per_page") === "1") {
      return Response.json([{ sha: nextCommit, commit: { tree: { sha: nextCommit === a ? treeA : treeB } } }]);
    }
    if (url.pathname.includes("/commits/")) {
      const ref = decodeURIComponent(url.pathname.split("/commits/")[1]);
      const sha = ref === "main" ? nextCommit : ref === "release/v2" ? b : ref;
      return Response.json({ sha, commit: { tree: { sha: sha === a ? treeA : treeB } } });
    }
    if (url.pathname.includes("/git/trees/")) return Response.json({ tree: files, truncated: false });
    if (url.pathname.includes("/contents/")) {
      if (failPath && url.pathname.endsWith(failPath)) return new Response("", { status: 403 });
      return new Response(url.pathname.endsWith("main.ts") ? 'import { x } from "./helper";' : '');
    }
    throw new Error("Unexpected request");
  };
}
test.after(() => { globalThis.fetch = originalFetch; });

test("revision validation accepts branch/tag/SHA and rejects traversal", () => {
  for (const ref of ["main", "release/v2", "tags/v1", a]) assert.equal(isValidRevision(ref), true);
  for (const ref of [null, "", "../main", "x//y", "a?ref=b", "a\\b", "a#x", "foo.lock"]) assert.equal(isValidRevision(ref), false);
  assert.equal(isValidRepository("owner", ".."), false);
});

test("default and explicit references resolve to immutable commit/tree IDs", async () => {
  setup();
  const first = await fetchRepoTree("owner", "repo");
  assert.equal(calls.length, 2);
  assert.equal(first.commitSha, a);
  assert.equal(first.treeSha, treeA);
  assert.ok(calls.some(c => c.url.pathname.endsWith("/git/trees/" + treeA)));
  nextCommit = b;
  assert.equal((await fetchRepoTree("owner", "repo")).commitSha, b);
  assert.equal((await fetchRepoTree("owner", "repo", undefined, "release/v2")).commitSha, b);
});

test("file reads are pinned and empty content is cached", async () => {
  setup();
  assert.equal(await fetchFileContent("owner", "repo", "src/helper.ts", undefined, a), "");
  assert.equal(await fetchFileContent("owner", "repo", "src/helper.ts", undefined, a), "");
  assert.equal(calls.filter(c=>c.url.pathname.includes("/contents/")).length, 1);
  assert.equal(calls[1].url.searchParams.get("ref"), a);
  await fetchFileContent("owner", "repo", "src/helper.ts", undefined, b);
  assert.equal(calls.filter(c=>c.url.pathname.includes("/contents/")).length, 2);
});

test("unchanged blob imports are reused but resolved against the new snapshot", async () => {
  setup();
  const initial = await analyzeDependencies("owner", "repo", snapshot);
  assert.deepEqual(initial.edges, [{ source: "src/main.ts", target: "src/helper.ts" }]);
  assert.equal(initial.analyzedFiles, 2);
  const before = calls.length;
  const later = await analyzeDependencies("owner", "repo", { ...snapshot, commitSha: b, tree: [files[0]] });
  assert.equal(calls.length, before);
  assert.deepEqual(later.edges, []);
  assert.equal(later.commitSha, b);
});

test("authenticated requests bypass shared caches even if a public entry exists", async () => {
  setup();
  await analyzeDependencies("owner", "repo", snapshot);
  const reads = cacheReads, writes = cacheWrites, before = calls.length;
  await analyzeDependencies("owner", "repo", snapshot, "private-test-token");
  await fetchRepoTree("owner", "repo", "private-test-token", a);
  assert.equal(cacheReads, reads);
  assert.equal(cacheWrites, writes);
  assert.ok(calls.slice(before).every(c => c.options.cache === "no-store" && c.options.headers.Authorization === "Bearer private-test-token"));
});

test("failed file reads reduce coverage and are retried rather than cached", async () => {
  setup();
  failPath = "helper.ts";
  const result = await analyzeDependencies("owner", "repo", snapshot);
  assert.equal(result.analyzedFiles, 1);
  assert.equal(result.failedFiles, 1);
  failPath = "";
  const later = await analyzeDependencies("owner", "repo", snapshot);
  assert.equal(later.analyzedFiles, 2);
  assert.equal(later.failedFiles, 0);
});

test("public and authenticated analysis stop at their configured bounds", async () => {
  setup();
  const many = Array.from({ length: 70 }, (_, i) => ({ path: `src/file${i}.ts`, type: "blob", sha: i.toString(16).padStart(40, "0") }));
  const big = { ...snapshot, tree: many };
  const publicResult = await analyzeDependencies("owner", "repo", big);
  assert.equal(publicResult.nodes.length, 40);
  assert.equal(publicResult.totalSourceFiles, 70);
  const authResult = await analyzeDependencies("owner", "repo", big, "test-token");
  assert.equal(authResult.nodes.length, 60);
});


test("visibility is checked before a cached guest read, and oversized downloads stop", async () => {
  setup();
  await fetchRepoTree("owner","repo",undefined,a);
  globalThis.fetch = async () => new Response("", {status:404});
  await assert.rejects(fetchRepoTree("owner","repo",undefined,a), /inaccessible/);
  globalThis.fetch = async () => new Response(new Uint8Array(256001));
  await assert.rejects(fetchFileContent("owner","repo","file.ts","fixture",a), /size limit/);
  const result = await analyzeDependencies("owner","repo",{...snapshot,tree:[
    {...files[0],size:999999}, {...files[1],path:"vendor/lib.ts"}]});
  assert.equal(result.nodes.length,0);
});

test("guest quota preserves history, reports reset and isolates authenticated requests", async () => {
  setup();
  const { fetchRepoHistory, githubLimitResponse } = load("lib/github.ts");
  const reset = Math.ceil(Date.now() / 1000) + 300;
  let hits = 0;
  globalThis.fetch = async (_url, init) => {
    hits++;
    if (init.headers.Authorization) return Response.json([]);
    return Response.json([], { status: hits === 1 ? 200 : 403, headers: {
      "x-ratelimit-remaining": hits === 1 ? "8" : "0", "x-ratelimit-reset": String(reset),
    } });
  };
  await fetchRepoHistory("owner", "repo", "commits", 1);
  await assert.rejects(analyzeDependencies("owner", "repo", snapshot), /Bulk scans paused/);
  assert.equal(hits, 1);
  const history = () => fetchRepoHistory("owner", "repo", "branches", 1);
  const error = await history().catch(err => err);
  const response = githubLimitResponse(error);
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get("Retry-After")) > 0);
  assert.equal((await response.json()).retryAt, reset * 1000);
  await assert.rejects(history(), /rate limit/);
  assert.equal(hits, 2);
  await fetchRepoHistory("owner", "repo", "branches", 1, "private");
  assert.equal(hits, 3);
  assert.equal(githubLimitResponse(new Error("Forbidden")), null);
});

test("nested config aliases and relative imports resolve to a single module",()=>{
  const {extractImports,resolveImportPath,parseConfig}=load("lib/parseImports.ts");
  const cfg=parseConfig("packages/ui/tsconfig.json", '{"compilerOptions":{"baseUrl":"src","paths":{"@/*":["*"]}}}');
  const target="packages/ui/src/lib/view/index.tsx";
  const resolve=spec=>resolveImportPath("packages/ui/src/page.ts",spec,new Set([target]),false,[cfg]);
  const imports=extractImports('// require("fake")\nimport "@/lib/view"; export * from "./lib/view"; import("react");',"ts");
  assert.deepEqual(imports.map(resolve),[target,target,null]);
  assert.equal(resolveImportPath("pkg/sub/x.py","..api",new Set(["pkg/api.py"]),true),"pkg/api.py");
});
test("tree retains nodes below the fourth level",()=>{
  const {buildTreeGraph}=load("lib/buildTree.ts");
  const items=["a","a/b","a/b/c","a/b/c/d","a/b/c/d/e","a/b/c/d/e/file.ts"].map(path=>({type:path.endsWith(".ts")?"blob":"tree",path}));
  assert.equal(buildTreeGraph(items).edges.length,5);
});

test("transient authenticated GitHub reads retry once and cancelled calls never start",async t=>{
 const {fetchRepoHistory,boundedFetch}=load("lib/github.ts");
 let n=0;
 t.mock.method(globalThis,"fetch",async()=>{n++;return new Response(null,{status:503})});
 await assert.rejects(fetchRepoHistory("owner","repo","branches",1,"fixture"),/503/);
 assert.equal(n,2);
 await assert.rejects(boundedFetch("https://example.org",{signal:AbortSignal.abort()}),{name:"AbortError"});
 assert.equal(n,2);
});

test("aliases, namespace calls and type-only imports retain source evidence",()=>{
  const {inspectSource}=load("lib/relationships.ts");
  const s=inspectSource("view.tsx",`import {send as submit} from './mail';
import * as store from './db';
import type {Model} from './types';
submit(); store.save(); // Model()
const ignored="submit()";`,"tsx");
  assert.deepEqual(s.calls,[{name:"send",spec:"./mail",line:4},{name:"save",spec:"./db",line:4}]);
  assert.equal(inspectSource("a.ts","import {x} from './x'; function foo(x){ x() }","ts").calls.length,0);
});

test("HTTP matching is method-specific, removes query data and avoids ambiguous routes",()=>{
  const {inspectSource}=load("lib/relationships.ts");
  const {featureMap}=load("lib/featureMap.ts");
  const file=(path,text)=>({path,signals:inspectSource(path,text,"ts"),imports:[]});
  const client=file("src/client.ts",`fetch('/api/summary?token=hidden',{method:'POST'}); fetch('/api/summary'); fetch(url); fetch('/api/summary', options);`);
  const server=file("app/api/summary/route.ts","export async function POST(){}");
  const map=featureMap([client,server]);
  assert.equal(map.connections.length,1);
  assert.equal(map.connections[0].http[0].method,"POST");
  assert.equal(map.unmatched,1);
  assert.ok(!JSON.stringify(map).includes("hidden"));
  assert.equal(featureMap([client,server,file("other.ts","app.post('/api/summary',handle)")]).connections.length,0);
});

test("shared helpers support multiple features without transitive contamination",()=>{
  const {featureMap}=load("lib/featureMap.ts");
  const file=(path,target)=>({path,signals:{requests:[],handlers:[]},imports:target?[{target,calls:[]}]:[]});
  const {profiles}=featureMap([file("features/Inventory/Page.tsx","mail.ts"),file("Donate.tsx","mail.ts"),file("mail.ts","utils.ts"),file("utils.ts")]);
  assert.deepEqual(profiles["mail.ts"].supports.sort(),["Donations","Inventory"]);
  assert.deepEqual(profiles["utils.ts"].supports,[]);
  assert.equal(profiles["Donate.tsx"].role,"Interface");
});

test("API links and imported calls reuse the pinned scan without changing comparison edges",async t=>{
  const body={"Payment.tsx":"import {save} from './store'; save(); fetch('/api/payments',{method:'POST'});","store.ts":"export function save(){}","app/api/payments/route.ts":"export const POST=()=>{}"};
  const tree=Object.keys(body).map((path,i)=>({path,type:"blob",sha:String(i).repeat(40)}));
  let reads=0;
  t.mock.method(globalThis,"fetch",async url=>{
    reads++;
    assert.equal(new URL(url).searchParams.get("ref"),a);
    return new Response(body[new URL(url).pathname.split("/contents/")[1]]);
  });
  const result=await analyzeDependencies("owner","repo",{...snapshot,tree},"test");
  assert.equal(reads,3);
  assert.equal(result.connections.length,2);
  assert.equal(result.connections[0].calls[0].name,"save");
  assert.deepEqual(result.edges,[{source:"Payment.tsx",target:"store.ts"}]);
  assert.equal(result.connections[1].http[0].handlerLine,1);
});

test("workspace prefix and a sign-in hook do not own the summary feature",()=>{
  const {featureMap}=load("lib/featureMap.ts");
  const {inspectSource}=load("lib/relationships.ts");
  const path="git-tree/components/SidePanel.tsx";
  const signals=inspectSource(path,"import {useSession} from 'next-auth/react'; useSession(); fetch(`/api/summary?q=${query}`,{method:'POST'}); fetch(`/api/${id}`);","tsx");
  assert.deepEqual(featureMap([{path,signals,imports:[]}]).profiles[path].direct,["Summaries"]);
  assert.equal(signals.requests.length,1);
});

test("imported storage client and Axios request identify calls without sending payloads",()=>{
  const {inspectSource}=load("lib/relationships.ts");
  const signals=inspectSource("store.ts","import {redis} from './cache'; import client from 'axios'; redis.get('secret'); client.post('/api/checkout',{password:'secret'});","ts");
  assert.equal(signals.calls[0].name,"redis.get");
  assert.equal(signals.requests[0].method,"POST");
  assert.ok(!JSON.stringify(signals).includes("secret"));
});

test("chat history and repository history stay in their own feature groups",()=>{
  const {featureMap}=load("lib/featureMap.ts");
  const {inspectSource}=load("lib/relationships.ts");
  const path="git-tree/components/SidePanel.tsx";
  const signals=inspectSource(path,"fetch('/api/chat/history',{method:'DELETE'}); fetch('/api/summary',{method:'POST'});","tsx");
  const history="git-tree/app/api/history/route.ts";
  const {profiles}=featureMap([{path,signals,imports:[]},{path:history,signals:inspectSource(history,"export function GET(){}","ts"),imports:[]}]);
  assert.deepEqual(profiles[path].direct,["Chat","Summaries"]);
  assert.deepEqual(profiles[history].direct,["Revision history"]);
});

test("explorer keeps feature helpers distinct from adjacent files across views",()=>{
  const {scopeGraph,featureGroups,matchesGroup}=load("lib/explorer.ts");
  const file=(id,role,direct=[],supports=[])=>({id,data:{profile:{role,direct,supports},feature:"ai"}});
  const files=[file("panel","Interface",["Chat","Summary"]),file("api","API",["Summary"]),file("common","Storage",[],["Chat","Summary"]),file("other","API",["Orders"]),file("hidden","Storage")];
  const edge=(source,target)=>({source,target,http:[],calls:[],imported:true});
  const scope=scopeGraph(files,[edge("panel","api"),edge("api","common"),edge("other","common"),edge("other","hidden")],"Summary");
  assert.deepEqual(featureGroups(files)[0],{name:"Summary",direct:2,helpers:1});
  assert.deepEqual([...scope.matched],["panel","api","common"]);
  assert.equal(scope.starts[0],"panel");
  assert.ok(scope.starts.includes("other"));
  assert.ok(!scope.starts.includes("hidden"));
  assert.equal(scope.layers.find(x=>x.role==="API").pairs[0].links.length,2);
  assert.equal(matchesGroup(files[2],"shared"),true);
  assert.equal(matchesGroup(files[2],"role:Storage"),true);
  assert.equal(matchesGroup(files[2],"signal:ai"),true);
});
test("flow prioritizes requests, permits alternative branches and stops before cycles",()=>{
  const {scopeGraph,nextLinks}=load("lib/explorer.ts");
  const files=["a","b","c","isolated"].map(id=>({id,data:{}}));
  const edge=(source,target,http=[])=>({source,target,http,calls:[]});
  const scope=scopeGraph(files,[edge("a","b"),edge("a","c",[{}]),edge("c","a"),edge("a","missing")],"all");
  assert.deepEqual(nextLinks(scope,["a"]).map(e=>e.target),["c","b"]);
  assert.deepEqual(nextLinks(scope,["a","c"]),[]);
  assert.deepEqual(nextLinks(scope,["isolated"]),[]);
  assert.deepEqual(scopeGraph([],[],"all").layers,[]);
});
test("a shared screen shows the right example for each feature",()=>{
  const {featureExamples}=load("lib/explorer.ts");
  const file=(id,...direct)=>({id,data:{profile:{direct,supports:[]}}});
  const files=[file("ui","Summaries","Chat"),file("summary","Summaries"),file("chat","Chat")];
  const links=["chat","summary"].map(target=>({source:"ui",target,http:[{}],calls:[]}));
  const examples=featureExamples(files,links);
  assert.equal(examples.get("Summaries").target,"summary");
  assert.equal(examples.get("Chat").target,"chat");
});

test("diagrams use actual shared dependencies and keep inferred API evidence separate",()=>{
  const {scopeGraph,featureGroups}=load("lib/explorer.ts");
  const {featureDiagram,architectureDiagram,flowDiagram}=load("lib/diagrams.ts");
  const file=(id,role,direct,supports=[])=>({id,data:{profile:{role,direct,supports}}});
  const files=[file("A","Interface",["Login"]),file("B","API",["Chat"]),file("db","Storage",[],["Chat","Login"])];
  const edge=(source,target)=>({source,target,calls:[],http:[],imported:true});
  const links=[edge("A","db"),edge("B","db"),{...edge("A","B"),http:[{method:"POST",path:"/chat"}],imported:false}];
  const graph=featureDiagram("test",files,links,featureGroups(files),0);
  assert.equal(graph.rows[2].blocks.length,1);
  assert.equal(graph.arrows.filter(a=>a.to==="target-0").length,2);
  const extra=file("login/route.ts","API",["Login"]);
  const expanded=featureDiagram("test",[...files,extra],[...links,{...links[2],target:extra.id}],featureGroups(files),0);
  assert.deepEqual(expanded.rows[2].blocks.flatMap(b=>b.paths).sort(),["db","login/route.ts"]);
  const scope=scopeGraph(files,links,"all");
  assert.equal(architectureDiagram(scope).rows.length,3);
  const flow=flowDiagram(scope,["A"],0);
  assert.equal(flow.rows[1].blocks.length,2);
  assert.equal(flow.arrows.find(a=>a.inferred).label,"POST /chat");
  assert.equal(flowDiagram(scope,["A","B"],0).arrows[0].active,true);
});

test("a flow reveals the lead-in, stops at forks and avoids cycles",()=>{
  const {scopeGraph}=load("lib/explorer.ts");
  const {previewPath,architectureDiagram}=load("lib/diagrams.ts");
  const files=["a","b","c","d","e"].map((id,i)=>({id,data:{profile:{role:i===0?"Interface":i===1?"API":"Service",direct:[],supports:[]}}}));
  const links=["ab","bc","bd","ca","de"].map(([source,target])=>({source,target,http:[],calls:[],imported:true}));
  const scope=scopeGraph(files,links,"all");
  assert.deepEqual(previewPath(scope,["a"]),["a","b"]);
  assert.deepEqual(previewPath(scope,["a","b","c"]),["a","b","c"]);
  const {rows,arrows}=architectureDiagram(scope);
  assert.equal(rows.length,3);
  assert.equal(rows[2].blocks[0].paths.length,3);
  assert.equal(arrows.find(a=>a.from==="API").links.length,2);
  assert.equal(arrows.flatMap(a=>a.links).length,links.length);
});

test("flow explains a possible request and labels the action without losing call evidence",()=>{
  const {flowDiagram,flowSummary}=load("lib/diagrams.ts");
  const {scopeGraph}=load("lib/explorer.ts");
  const files=["Donate.tsx","payments/route.ts","Users.ts"].map(id=>({id,data:{}}));
  const links=[{source:files[0].id,target:files[1].id,http:[{method:"POST",path:"/api/payments"}],calls:[],imported:false},{source:files[1].id,target:files[2].id,http:[],calls:[{name:"findUser",line:7}],imported:true}];
  const model=flowDiagram(scopeGraph(files,links,"all"),files.slice(0,2).map(f=>f.id),0);
  assert.match(flowSummary(model),/Payments appears to handle it/);
  assert.equal(model.arrows[1].label,"Find user");
  assert.equal(model.arrows[1].links[0].calls[0].line,7);
});

test("feature layout keeps shared services between their callers and preserves source names",()=>{
  const {featureGroups}=load("lib/explorer.ts");
  const {featureDiagram}=load("lib/diagrams.ts");
  const file=(id,direct,supports=[])=>({id,data:{profile:{role:"Service",direct,supports}}});
  const files=[file("a",["A"]),file("b",["B"]),file("c",["C"]),file("PaymentService.ts",[],["A","C"]),file("left",[],["A"]),file("right",[],["C"])];
  const links=[["a","PaymentService.ts"],["c","PaymentService.ts"],["a","left"],["c","right"]].map(([source,target])=>({source,target,calls:[],http:[],imported:true}));
  const graph=featureDiagram("demo",files,links,featureGroups(files),0);
  assert.deepEqual(graph.rows[2].blocks.map(b=>b.title),["Left","Payment service","Right"]);
  assert.equal(graph.rows[2].blocks[1].paths[0],"PaymentService.ts");
  assert.equal(graph.arrows.filter(a=>a.to===graph.rows[2].blocks[1].id).length,2);
});

test("decision signals preserve negation and omit unknown conditions, payload keys and values",()=>{
  const {inspectSource}=load("lib/relationships.ts");
  const {featureMap}=load("lib/featureMap.ts");
  const inspect=(path,code)=>({path,signals:inspectSource(path,code,"ts"),imports:[]});
  const ui=inspect("Donate.ts", 'fetch("/api/pay?private=sample",{method:"POST",body:JSON.stringify({privateKey:"sample",amount:33})})');
  const server=inspect("app/api/pay/route.ts", 'export function POST(){\nif(!session) return Response.json({privateKey:"sample"},{status:401});\nif (response.ok) return; else throw Error("sample");\nif (session && valid) return; }');
  const result=featureMap([ui,server]);
  assert.deepEqual(result.profiles[server.path].decisions,[
    {question:"Is a session present?",yes:"Skip this branch",no:"Return HTTP 401",line:2},
    {question:"Was the response OK?",yes:"Return early",no:"Throw an error",line:3}
  ]);
  assert.deepEqual(result.connections[0].http[0].transfer,{format:"JSON",fields:2});
  assert.doesNotMatch(JSON.stringify(result),/private|sample|amount|33/);
});

test("dynamic payloads stay unknown and decision scans are bounded",()=>{
  const {inspectSource}=load("lib/relationships.ts");
  const signals=inspectSource("app.ts",'import client from "axios"; client.post("/api/pay",{...secret}); client.get("/api/pay",{headers:{}}); function run(){'+ "if (!user) return;".repeat(12)+"}","ts");
  assert.equal(signals.decisions.length,8);
  assert.equal(signals.limited,true);
  assert.deepEqual(signals.requests[0].transfer,{format:"Object"});
  assert.equal(signals.requests[1].transfer,undefined);
});

test("file impact separates reverse imports, second hops, and possible requests",()=>{
  const {fileImpact}=load("lib/fileImpact.ts");
  const files=[..."abcdef"].map(id=>({id,data:{profile:{direct:[id]}}}));
  const links=["ab","bc","cb","cd","fa"].map(([source,target])=>({source,target,imported:true,http:[]}));
  links.push({source:"e",target:"c",imported:false,http:[{}]});
  assert.deepEqual(fileImpact("c",files,links),{direct:["b"],indirect:["a"],possible:["e"],features:["a","b","c"]});
});

test("feature requirements filter existing candidates without widening matches or changing source references",()=>{
  const {forFeature}=load("lib/businessDependencies.ts");
  const rule={key:"spec.md:7",line:7,matches:[{path:"donate.ts"},{path:"other.ts"}]};
  const mapping={requirements:[rule,{key:"spec.md:8",matches:[]}],total:2,truncated:false};
  const scoped=forFeature(mapping,["donate.ts"]);
  assert.deepEqual(scoped.requirements,[{key:"spec.md:7",line:7,matches:[{path:"donate.ts"}]}]);
  assert.equal(rule.matches.length,2);
  assert.deepEqual(forFeature(mapping,[]).requirements,[]);
});

test("a project tour follows an actual request into storage and shows alternate calls",()=>{
  const {projectTour}=load("lib/projectTour.ts");
  const {scopeGraph}=load("lib/explorer.ts");
  const files=["Interface","API","Service","Storage","Logic"].map((role,i)=>({id:String(i),data:{profile:{role,direct:["Payments"],supports:[]}}}));
  const edges=["01","12","23","14","21"].map(([source,target],i)=>({source,target,imported:i!==0,http:i?[]:[{method:"POST",path:"/api/pay",line:4,handlerLine:8}],calls:i?[{name:"save",line:9}]:[]}));
  const steps=projectTour(scopeGraph(files,edges,"Payments"));
  assert.deepEqual(steps.map(s=>s.file),["0","1","2","3"]);
  assert.match(steps[1].connection,/possible match/);
  assert.match(steps[1].evidence,/line 4.*line 8/);
  assert.match(steps[0].description,/request.*api\/pay/);
  assert.match(steps[1].description,/save\(\)/);
  assert.match(steps[3].description,/not confirmed/);
  assert.equal(steps[1].alternatives,1);
  assert.equal(steps[2].alternatives,0);
  assert.equal(steps[3].connection,"Calls save()");
});

test("tours respect feature boundaries, skip unread files and cap long paths",()=>{
  const {projectTour,MAX_STOPS}=load("lib/projectTour.ts");
  const {scopeGraph}=load("lib/explorer.ts");
  const files=[..."abcdefghij"].map((id,i)=>({id,data:{profile:{role:i===0?"Interface":i===8?"Unread":i===9?"Storage":"Logic",direct:[i===9?"Other":"Shop"],supports:[]}}}));
  const links=[..."abcdefghi"].map((source,i)=>({source,target:files[i+1].id,imported:true,http:[],calls:[]}));
  links.push({...links[0],target:"j"});
  const steps=projectTour(scopeGraph(files,links,"Shop"));
  assert.equal(steps.length,MAX_STOPS);
  assert.deepEqual(steps.map(s=>s.file),[..."abcde"]);
  assert.equal(projectTour(scopeGraph(files,[],"Shop")).length,1);
  assert.deepEqual(projectTour(scopeGraph(files.slice(8),links,"Shop")),[]);
  assert.deepEqual(projectTour(scopeGraph([],[],"all")),[]);
});

test("summaries distinguish inferred requests, imports and unknown features",()=>{
  const {featureSummary}=load("lib/projectTour.ts");
  const example={source:"ui/Donate.tsx",target:"app/api/donate/route.ts",calls:[],http:[]};
  assert.match(featureSummary("Donations",example),/Donate.tsx imports code from donate\/route.ts/);
  assert.match(featureSummary("Donations",{...example,http:[{method:"POST",path:"/api/donate"}]}),/may handle/);
  assert.match(featureSummary("Custom tools"),/No connection/);
});

test("simulation follows reverse paths through cycles, keeps real imports over API shortcuts and isolates endpoints",()=>{
  const {indexScan,simulate}=load("lib/simulation.ts");
  const files=[..."abcdefg"].map(id=>({id,data:{profile:{direct:[id]}}}));
  const links=["ab","bc","cd","db","de","ab","xa","gf"].map(([source,target])=>({source,target,imported:true,http:[]}));
  for(const [source,method] of [["a","GET"],["f","POST"]])
    links.push({source,target:"d",imported:false,http:[{method,path:"/api/pay"}]});
  const scan=indexScan(files,links);
  const change=simulate(scan,"d","edit");
  assert.deepEqual(change.direct.map(x=>x.file),["c"]);
  assert.deepEqual(change.indirect[1].path,["a","b","c","d"]);
  assert.deepEqual(change.possible.map(x=>x.file),["f","g"]);
  assert.deepEqual(change.features,["a","b","c","d","f","g"]);
  const api=simulate(scan,"d","endpoint","POST /api/pay");
  assert.deepEqual(api.paths,["d","f","g"]);
  assert.deepEqual(api.direct,[]);
  assert.deepEqual(simulate(scan,"g","remove").paths,["g"]);
});

test("unmatched requests never become definite callers",()=>{
  const {indexScan,simulate}=load("lib/simulation.ts");
  const scan=indexScan(["a","b"].map(id=>({id,data:{}})),[{source:"a",target:"b",imported:false,http:[]}]);
  assert.deepEqual(simulate(scan,"b","remove").paths,["b"]);
  assert.deepEqual(simulate(scan,"b","endpoint","GET /unknown").possible,[]);
});

test("architecture reports one real cycle per connected group and excludes possible requests",()=>{
  const {indexScan}=load("lib/simulation.ts");
  const {architectureInsights}=load("lib/architectureInsights.ts");
  const files=[..."abcdefg"].map(id=>({id,data:{}}));
  const links=["ac","cb","ba","cd","dc","ef","fe","ag","ag","gg","xa"].map(([source,target])=>({source,target,imported:true,http:[]}));
  links.push({source:"g",target:"a",imported:false,http:[{}]});
  const result=architectureInsights(indexScan(files,links));
  assert.equal(result.imports,8);
  assert.deepEqual(result.cycles.map(c=>c.members),[["a","b","c","d"],["e","f"]]);
  assert.deepEqual(result.cycles[0].example,["a","c","b","a"]);
  assert.equal(result.shared[0].file,"c");
  assert.equal(result.shared[0].affected,3);
  assert.equal(result.coupled[0].neighbors,3);
});

test("diamond dependencies count each caller once without reporting a cycle",()=>{
  const {indexScan}=load("lib/simulation.ts");
  const {architectureInsights}=load("lib/architectureInsights.ts");
  const files=[..."abcd"].map(id=>({id,data:{profile:{direct:[id]}}}));
  const links=["ab","ac","bd","cd"].map(([source,target])=>({source,target,imported:true,http:[]}));
  const result=architectureInsights(indexScan(files,links));
  assert.deepEqual(result.cycles,[]);
  assert.deepEqual(result.shared[0].features,["b","c"]);
  assert.equal(result.shared[0].affected,3);
  assert.equal(architectureInsights(indexScan([],[])).imports,0);
});

test("diagram keeps dragged coordinates, escapes labels and omits missing endpoints", () => {
  const { diagram } = load("lib/diagramExport.ts");
  const nodes = ["<script>&", "b"].map((id,i) => ({ id, data:{label:id, fullPath:id}, position:{x:i*750-400,y:0} }));
  const {svg,width} = diagram({project:"A&B", mode:"dependency", nodes, edges:[
    {source:nodes[0].id,target:"b", data:{connection:{http:[{}]}}},
    {source:"unknown",target:"b"}
  ]});
  assert.ok(width > 910);
  assert.match(svg, /translate\(-400 0\)/);
  assert.match(svg, /&lt;script&gt;&amp;/);
  assert.match(svg, /A&amp;B/);
  assert.doesNotMatch(svg, /<script>/);
  assert.equal(svg.match(/marker-end/g).length, 1);
  assert.match(svg, /stroke-dasharray/);
  assert.throws(() => diagram({nodes:[]}), /No files/);
});

test("report uses scan inventory and real cycles without including file contents", () => {
  const { projectReport } = load("lib/diagramExport.ts");
  const nodes = ["a","b"].map(id=>({id,data:{fileType:"blob",extension:"ts",fullPath:id,content:"private"}}));
  const edges = ["ab","ba"].map(([source,target])=>({data:{connection:{source,target,http:[],imported:true}}}));
  const report = projectReport({project:"sample", nodes, edges, mode:"dependency"});
  assert.match(report,/Circular groups: 1/);
  assert.match(report,/ts: 2/);
  assert.doesNotMatch(report,/private/);
  assert.doesNotMatch(projectReport({project:"sample",nodes,edges:[],mode:"tree"}),/Circular groups/);
});
