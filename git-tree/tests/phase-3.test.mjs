import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as ai from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";

function load(path, mocks = {}) {
  const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("require", "exports", outputText)(name => {
    assert.ok(Object.hasOwn(mocks, name), name);
    return mocks[name];
  }, exports);
  return exports;
}

const documents = [{ path: "spec.md", text: "Private payroll\nBR-42: Refunds must have approval.\nUsers must register." }];
const access = load("lib/contextAccess.ts",{"./github":{boundedFetch:(...args)=>fetch(...args)}});
function contextFor(db) {
  return load("lib/aiContext.ts", {
    "./contextAccess": access, "./projectContext": load("lib/projectContext.ts"), "./supabase": { supabase: db },
  });
}
const { rankExcerpts } = contextFor(null);
const provider = load("lib/aiProvider.ts");

test("provider override is preferred, blank override falls back, and errors are actionable", () => {
  assert.equal(provider.getAIKey({ GIT_TREE_OPENAI_API_KEY: " preferred ", OPENAI_API_KEY: "legacy" }), "preferred");
  assert.equal(provider.getAIKey({ GIT_TREE_OPENAI_API_KEY: " ", OPENAI_API_KEY: "legacy" }), "legacy");
  assert.equal(provider.getAIKey({}), undefined);
  assert.match(provider.providerErrorMessage(429, "insufficient_quota"), /quota/);
  assert.match(provider.providerErrorMessage(401, "expired_secret_key"), /expired/);
});

test("Redis permission failure limits requests and bounds paid traffic during cooldown", async () => {
  let attempts = 0;
  class Ratelimit {
    static slidingWindow() { return null; }
    async limit() { attempts++; throw new Error("NOPERM"); }
  }
  const { checkRateLimit } = load("lib/rate-limit.ts", { "@upstash/ratelimit": { Ratelimit }, "./redis": { redis: {} } });
  for (let i = 0; i < 10; i++) assert.equal((await checkRateLimit("alice", { paid: true })).success, true);
  assert.equal((await checkRateLimit("alice", { paid: true })).success, false);
  for (let i = 0; i < 50; i++) assert.equal((await checkRateLimit(`other-${i}`, { paid: true })).success, true);
  assert.equal((await checkRateLimit("new", { paid: true })).success, false);
  assert.equal((await checkRateLimit("new")).success, true);
  assert.equal(attempts, 1);
});

test("Redis timeout does not bypass local limits", async () => {
  class Ratelimit {
    static slidingWindow() { return null; }
    async limit() { return { success: true, reason: "timeout" }; }
  }
  const { checkRateLimit } = load("lib/rate-limit.ts", { "@upstash/ratelimit": { Ratelimit }, "./redis": { redis: {} } });
  for (let i = 0; i < 10; i++) assert.equal((await checkRateLimit("alice", { paid: true })).success, true);
  assert.equal((await checkRateLimit("alice", { paid: true })).success, false);
});

test("follow-ups retain the previous requirement, independent questions drop it", () => {
  const { questionForRetrieval } = contextFor(null);
  const prior = "Explain BR-42";
  const followUp = questionForRetrieval([prior, "Where is it implemented?"]);
  assert.equal(rankExcerpts(documents, followUp)[0].line, 2);
  assert.equal(questionForRetrieval([prior, "How do users register?"]), "How do users register?");
});

test("matching recognizes requirement IDs, code identifiers and original lines", () => {
  const [hit] = rankExcerpts(documents, "Explain BR_42");
  assert.deepEqual(hit, { id: "S1", path: "spec.md", line: 2, text: "BR-42: Refunds must have approval." });
  assert.equal(rankExcerpts(documents, "src/refundService.ts")[0].line, 2);
  assert.equal(rankExcerpts(documents, "src/index.ts", "function refundApproval()")[0].line, 2);
  assert.deepEqual(rankExcerpts(documents, "What is the weather?"), []);
  assert.equal(rankExcerpts(documents, "List business requirements").length, 2);
  assert.equal(rankExcerpts(documents, "What are the refund requirements?").length, 1);
});

test("retrieval bounds long lines, deduplicates and favors exact IDs", () => {
  const text = Array.from({ length: 16 }, (_, i) => "REQ-" + i + " Orders must pass " + "x".repeat(900)).join("\n");
  const hits = rankExcerpts([{ path: "spec.txt", text }, { path: "copy.txt", text }], "orders REQ-15");
  assert.equal(hits.length, 5);
  assert.ok(hits.every(h => h.text.length <= 480 && h.path === "spec.txt"));
  assert.equal(hits[0].line, 16);
});

function setup(t, streamMode = "text") {
  const key = process.env.OPENAI_API_KEY;
  const preferred = process.env.GIT_TREE_OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test";
  process.env.GIT_TREE_OPENAI_API_KEY = "preferred-test";
  t.after(() => { if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key;
    if (preferred === undefined) delete process.env.GIT_TREE_OPENAI_API_KEY; else process.env.GIT_TREE_OPENAI_API_KEY = preferred; });
  const state = { user: "alice", allowed: true, lookups: 0, prompts: [], scopes: [], history: [], documents };
  state.fileReads = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://api.openai.com/v1/responses") {
      assert.equal(options.headers.Authorization, "Bearer preferred-test");
      if (state.expired) return Response.json({ error: { code: "expired_secret_key" } }, { status: 401 });
      state.prompts.push(JSON.parse(options.body));
      return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: "Refund approval [S1]" }] }] });
    }
    assert.equal(url, "https://api.github.com/repos/org/repo");
    assert.equal(options.headers.Authorization, "Bearer github");
    state.lookups++;
    return state.allowed ? Response.json({ id: 31 }) : new Response(null, { status: 403 });
  });
  const db = { from(table) {
    if (table === "chat_history") return { insert: row => {state.history.push(row);return {error:null}} };
    assert.equal(table, "project_context");
    return { select() { return this; }, match(scope) { state.scopes.push(scope); return this; },
      maybeSingle: async () => ({ data: { documents: state.documents, version: "v1" } }) };
  }};
  let modelSteps = 0;
  const model = new MockLanguageModelV4({ doStream: async options => {
    modelSteps++;
    const finishing = options.toolChoice?.type === "none";
    if (streamMode === "tools" && !finishing) return { stream: convertArrayToReadableStream([
      { type: "tool-call", toolCallId: "call-" + modelSteps, toolName: "listFiles", input: JSON.stringify({ path: "" }) },
      { type: "finish", finishReason: { unified: "tool-calls", raw: "tool-calls" }, usage: { inputTokens: {total: 10}, outputTokens: {total: 5} } },
    ]) };
    if (streamMode === "empty") return { stream: convertArrayToReadableStream([{ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: {total: 10}, outputTokens: {total: 0} } }]) };
    return { stream: convertArrayToReadableStream([
      { type: "text-start", id: "1" },
      { type: "text-delta", id: "1", delta: "Refund approval [S1]" },
      { type: "text-end", id: "1" },
      { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: {total: 10}, outputTokens: {total: 5} } },
    ]) };
  } });
  const mocks = {
    "@/lib/aiQuota": { reserveAI: async () => async () => {} },
    "@/lib/aiSafety": load("lib/aiSafety.ts"),
    "next/server": { NextResponse: Response },
    "@/lib/boundedJson": load("lib/boundedJson.ts"),
    "@/lib/auth": { auth: async () => state.user ? { user: { id: state.user }, accessToken: "github" } : null },
    "@/lib/validation": load("lib/validation.ts"),
    "@/lib/aiContext": contextFor(db),
    "@/lib/supabase": { supabase: db },
    "@/lib/tools": { getChatTools: () => streamMode === "tools" ? { listFiles: ai.tool({ inputSchema: ai.jsonSchema({ type: "object", properties: { path: { type: "string" } }, required: ["path"] }), execute: async () => ["README.md"] }) } : {} },
    "@/lib/request-identity": { getRateLimitIdentifier: () => "test", getPersistentUserIdentifier: () => state.user },
    "@/lib/rate-limit": { checkRateLimit: async () => ({ success: true }) },
    "@/lib/github": { withGitHubDeadline: fn=>fn, fetchRepoTree: async()=>({commitSha:"abc",tree:[{path:"refund.ts",type:"blob"}]}), resolveRepoRevision: async () => ({ commitSha: "abc" }), fetchFileContent: async () => {
      state.fileReads++;
      return "function refundApproval() {}";
    } },
    "@/lib/aiProvider": provider,
    "@ai-sdk/openai": { createOpenAI: ({ apiKey }) => {
      assert.equal(apiKey, "preferred-test"); return () => model;
    } }, ai,
  };
  const summary = load("app/api/summary/route.ts", mocks);
  const chat = load("app/api/chat/route.ts", mocks);
  const request = (useContext, extra = {}) => new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
    consent: true, saveHistory:true, ...extra,
    owner: "org", repo: "repo", path: "refund.ts", user_id: "mallory", repository_id: 666, useContext,
    messages: [{ id: "1", role: "user", parts: [{ type: "text", text: "Explain refunds" }] }],
  }) });
  return { state, model, summary: (flag, extra) => summary.POST(request(flag, extra)), chat: (flag, extra) => chat.POST(request(flag, extra)) };
}

test("a pinned summary reuses the model result only after verifying the current version and access", async t => {
  const { state, summary } = setup(t);
  const ref = "a".repeat(40);
  assert.deepEqual(await (await summary(true, { ref, cachedVersion: "v1" })).json(), { unchanged: true });
  assert.equal(state.fileReads, 0);
  assert.equal(state.prompts.length, 0);
  await summary(true, { ref, cachedVersion: "older" });
  await summary(true, { ref: "main", cachedVersion: "v1" });
  assert.equal(state.prompts.length, 2);
  state.allowed = false;
  assert.equal((await summary(true, { ref, cachedVersion: "v1" })).status, 503);
  assert.equal(state.fileReads, 2);
});

test("expired credentials produce a useful summary error without exposing provider data", async t => {
  const { state, summary } = setup(t);
  state.expired = true;
  const response = await summary(true);
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /key has expired/);
});

test("summaries require explicit opt-in, use verified scope and return source labels only", async t => {
  const { state, summary } = setup(t);
  await summary("true");
  assert.equal(state.lookups, 0);
  assert.doesNotMatch(state.prompts[0].input, /BR-42/);
  const result = await (await summary(true)).json();
  assert.deepEqual(state.scopes, [{ user_id: "alice", repository_id: "31" }]);
  assert.match(state.prompts[1].input, /BR-42/);
  assert.doesNotMatch(state.prompts[1].input, /payroll/);
  assert.deepEqual(result.context.sources, [{ id: "S1", path: "spec.md", line: 2 }]);
  state.documents = [];
  assert.equal((await (await summary(true)).json()).context.status, "empty");
  state.documents = [{ path: "test.txt", text: "Penguins" }];
  assert.equal((await (await summary(true)).json()).context.status, "unmatched");
});

test("denied access and guest requests cannot retrieve or send private context", async t => {
  const { state, summary, chat, model } = setup(t);
  state.allowed = false;
  assert.equal((await summary(true)).status, 503);
  assert.equal((await chat(true)).status, 503);
  state.user = null;
  assert.equal((await chat(true)).status, 401);
  assert.equal((await summary(true)).status, 401);
  assert.equal(state.scopes.length + state.prompts.length + model.doStreamCalls.length, 0);
});

test("real AI SDK stream returns source metadata and isolates contextual chat from history", async t => {
  const { state, model, chat } = setup(t);
  const response = await chat(true);
  const stream = await response.text();
  assert.match(stream, /spec\.md/);
  assert.match(stream, /Refund approval/);
  assert.doesNotMatch(stream, /BR-42|payroll/);
  assert.match(JSON.stringify(model.doStreamCalls[0].prompt), /BR-42/);
  assert.equal(state.history.length, 0);
  await (await chat(false)).text();
  assert.equal(state.lookups, 1);
  assert.doesNotMatch(JSON.stringify(model.doStreamCalls[1].prompt), /BR-42/);
  assert.equal(state.history.length, 1);
});

test("chat reserves the final model step for a text answer after two explorations", async t => {
  const { state, model, chat } = setup(t, "tools");
  const stream = await (await chat(false)).text();
  assert.equal(model.doStreamCalls.length, 3);
  assert.equal(model.doStreamCalls[2].toolChoice.type, "none");
  assert.match(stream, /Refund approval/);
  assert.equal(state.history.length, 1);
});

test("chat does not save empty responses to conversation history", async t => {
  const { state, chat } = setup(t, "empty");
  const stream = await (await chat(false)).text();
  assert.doesNotMatch(stream, /text-delta/);
  assert.equal(state.history.length, 0);
});

test("chat tools reuse the pinned tree and content, even across concurrent calls, and bound reads", async () => {
  let treeReads = 0, fileReads = 0;
  const zod = await import("zod");
  const { getChatTools } = load("lib/tools.ts", { ai, zod, "./aiSafety":load("lib/aiSafety.ts"), "./github": {
    fetchRepoTree: async () => { treeReads++; return { tree: [...Array.from({length:7},(_,i)=>({path:"file"+i+".ts",type:"blob"})), {path: "src/main.ts", type: "blob"}, {path: "README.md", type: "blob"}] }; },
    fetchFileContent: async () => { fileReads++; return "code"; },
  } });
  const tools = getChatTools("org", "repo", "token", "commit");
  await Promise.all([tools.listFiles.execute({path:""}), tools.listFiles.execute({path:"src"}), tools.listFiles.execute({path:""})]);
  assert.equal(treeReads, 1);
  await Promise.all([tools.getFileContent.execute({path:"README.md"}), tools.getFileContent.execute({path:"README.md"})]);
  assert.equal(fileReads, 1);
  for (let i = 0; i < 7; i++) await tools.getFileContent.execute({path:`file${i}.ts`});
  assert.equal(fileReads, 6);
  await getChatTools("org", "repo", "other-token", "commit").listFiles.execute({path:""});
  assert.equal(treeReads, 2);
});


test("oversized AI payloads are rejected before repository or provider work", async t => {
  const { state, summary, chat, model } = setup(t);
  assert.equal((await summary(false, { padding: "x".repeat(6000) })).status, 413);
  assert.equal((await chat(false, { padding: "x".repeat(20000) })).status, 413);
  assert.equal(state.fileReads, 0);
  assert.equal(state.lookups, 0);
  assert.equal(state.prompts.length, 0);
  assert.equal(model.doStreamCalls.length, 0);
});

test("late Redis response restores distributed enforcement without replaying the request", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finish, calls = 0;
  const reply = { success: false, limit: 20, remaining: 0, reset: Date.now() + 1000 };
  class Ratelimit {
    static slidingWindow() { return null; }
    async limit() {
      calls++;
      if (calls === 1) return new Promise(resolve => { finish = resolve; });
      return reply;
    }
  }
  const { checkRateLimit } = load("lib/rate-limit.ts", { "@upstash/ratelimit": { Ratelimit }, "./redis": { redis: {} } });
  const first = checkRateLimit("alice");
  t.mock.timers.tick(1201);
  assert.equal((await first).success, true);
  await checkRateLimit("bob");
  assert.equal(calls, 1);
  finish(reply);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await checkRateLimit("alice")).success, false);
  assert.equal(calls, 2);
});

test("cold Redis and paid checks tolerate slow responses and honor denials", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let delay = 950;
  class Ratelimit {
    static slidingWindow() { return null; }
    async limit() {
      await new Promise(resolve => setTimeout(resolve, delay));
      return { success: false, limit: 20, remaining: 0, reset: Date.now() + 1000 };
    }
  }
  const { checkRateLimit } = load("lib/rate-limit.ts", { "@upstash/ratelimit": { Ratelimit }, "./redis": { redis: {} } });
  const cold = checkRateLimit("alice");
  t.mock.timers.tick(delay);
  assert.equal((await cold).success, false);
  delay = 4500;
  const paid = checkRateLimit("alice", { paid: true });
  t.mock.timers.tick(delay);
  assert.equal((await paid).success, false);
});
