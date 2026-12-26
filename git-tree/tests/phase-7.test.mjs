import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

async function load(path) {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
}
const {readBoundedJson} = await load("../lib/boundedJson.ts");
const {fetchGraphStage} = await load("../lib/graphRequests.ts");
const {buildTreeGraph} = await load("../lib/buildTree.ts");
const request = (body, headers = {}) => new Request("https://example.test/api", {method:"POST", body, headers:{"content-type":"application/json", ...headers}, ...(typeof body === "string" ? {} : {duplex:"half"})});

test("bounded JSON reads valid multi-byte UTF-8 split across chunks", async () => {
  const bytes = new TextEncoder().encode('{"text":"ñ😊"}');
  const stream = new ReadableStream({start(controller) { for (const b of bytes) controller.enqueue(Uint8Array.of(b)); controller.close(); }});
  const result = await readBoundedJson(request(stream), bytes.length);
  assert.deepEqual(result, {ok:true,value:{text:"ñ😊"}});
});
test("body cap works without content-length and with understated headers", async () => {
  for (const headers of [{}, {"content-length":"1"}]) {
    let cancelled = false;
    const stream = new ReadableStream({start(controller) { controller.enqueue(new Uint8Array(20)); }, cancel(){cancelled=true;}});
    assert.equal((await readBoundedJson(request(stream, headers), 10)).status, 413);
    assert.equal(cancelled,true);
  }
  assert.equal((await readBoundedJson(request("{}", {"content-length":"100"}), 10)).status, 413);
});
test("rejects malformed, invalid UTF-8, primitive or array JSON", async () => {
  for (const input of ["{", "null", "2", "[]", "false"]) assert.equal((await readBoundedJson(request(input), 100)).status, 400);
  assert.equal((await readBoundedJson(request(new Uint8Array([255])), 100)).status, 400);
});
test("rejects inappropriate media types and explicit cross-site POSTs", async () => {
  assert.equal((await readBoundedJson(request("{}", {"content-type":"text/plain"}), 100)).status, 415);
  assert.equal((await readBoundedJson(request("{}", {"sec-fetch-site":"cross-site"}), 100)).status, 403);
  assert.equal((await readBoundedJson(request("{}", {"content-type":"application/json; charset=UTF-8", "sec-fetch-site":"same-origin"}), 100)).ok, true);
});
const sha = "a".repeat(40), other = "b".repeat(40);
test("graph stage requests use encoded paths and check pinned commits", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url,"/api/deps?owner=owner&repo=repo&ref="+sha);
    assert.equal(options.cache,"no-store");
    return Response.json({commitSha:sha});
  });
  assert.deepEqual(await fetchGraphStage("deps","owner","repo",sha,new AbortController().signal),{commitSha:sha});
});
test("rejects a mismatch or malformed revision without accepting stale data", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({commitSha:other}));
  await assert.rejects(fetchGraphStage("tree","owner","repo",sha,new AbortController().signal),/revision changed/);
  mock.mock.mockImplementation(async () => Response.json({commitSha:"main"}));
  await assert.rejects(fetchGraphStage("tree","owner","repo","main",new AbortController().signal),/invalid revision/);
});
test("reports rate-limit responses and non-JSON gateway failures", async (t) => {
  const mock = t.mock.method(globalThis,"fetch",async()=>Response.json({error:"Rate limited"}, {status:429}));
  await assert.rejects(fetchGraphStage("deps","owner","repo",sha,new AbortController().signal),/Rate limited/);
  mock.mock.mockImplementation(async()=>new Response("Bad gateway",{status:502}));
  await assert.rejects(fetchGraphStage("deps","owner","repo",sha,new AbortController().signal),/502/);
});
test("timeout and explicit cancellation are distinguished", async t => {
  t.mock.method(globalThis,"fetch",async (_url,{signal}) => new Promise((resolve,reject) => {
    const timer=setTimeout(()=>resolve(Response.json({commitSha:sha})),100);
    const cancel=()=>{clearTimeout(timer);reject(signal.reason);};
    if(signal.aborted) cancel(); else signal.addEventListener("abort",cancel,{once:true});
  }));
  await assert.rejects(fetchGraphStage("tree","owner","repo",sha,new AbortController().signal,5),/timed out/);
  const controller=new AbortController();
  const pending=fetchGraphStage("tree","owner","repo",sha,controller.signal,1000);
  controller.abort();
  await assert.rejects(pending,{name:"AbortError"});
});
test("bucketed tree preserves parent-first order, filters and child counts",()=>{
  const item=(path,type="blob")=>({path,type,sha});
  const input=[item("src/a.ts"),item("src","tree"),item("readme.md"),item("src/sub","tree"),item("src/sub/b.ts"),item("src/image.png"),item("node_modules/x.js"),item("src/a.ts")];
  const result=buildTreeGraph(input,2);
  assert.deepEqual(result.nodes.map(n=>n.id),["src","readme.md","src/a.ts","src/sub"]);
  assert.deepEqual(result.edges.map(e=>[e.source,e.target]),[["src","src/a.ts"],["src","src/sub"]]);
  assert.equal(result.nodes[0].data.childCount,3); // preserves prior duplicate-count semantics
  assert.equal(input[0].path,"src/a.ts");
});
test("large tree keeps every eligible node and edge",()=>{
  const entries=[{path:"src",type:"tree",sha},...Array.from({length:20000},(_,i)=>({path:"src/file"+i+".ts",type:"blob",sha}))];
  const result=buildTreeGraph(entries);
  assert.equal(result.nodes.length,20001);assert.equal(result.edges.length,20000);
});
