import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";

function load(path, mocks = {}) {
  const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("require", "exports", output)(name => {
    if (!Object.hasOwn(mocks, name)) throw new Error("No mock for " + name);
    return mocks[name];
  }, exports);
  return exports;
}

const context = load("lib/projectContext.ts");
const { draftKey, readDraft, writeDraft } = load("lib/contextDraft.ts", { "./projectContext": context });
function mockTab(t) {
  const data = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else delete globalThis.sessionStorage;
  });
  return storage;
}
test("Visualize restores the tab draft in a fresh editor only for the same repository and identity", t => {
  mockTab(t);
  const draft = { documents: [{ path: "KARMA CONNECT.docx", text: "Orders must be approved" }], notes: "Check status", version: null };
  const key = draftKey("TusharP-07", "Karma-Project");
  assert.ok(writeDraft(key, draft));
  let user;
  const { default: Editor } = load("components/ProjectContext.tsx", {
    react: React, "react/jsx-runtime": jsxRuntime, "./DocumentList": { default: DocumentList },
    "next-auth/react": { useSession: () => ({ data: { user }, status: user ? "authenticated" : "unauthenticated" }) },
    "lucide-react": { FilePlus2: X, FolderOpen: X, Paperclip: X, X },
    "@/lib/projectContext": context, "@/lib/readContextFile": {},
    "@/lib/contextDraft": { draftKey, readDraft, writeDraft },
  });
  const render = repo => renderToStaticMarkup(React.createElement(Editor, { owner: "tusharp-07", repo }));
  const html = render("karma-project");
  assert.match(html, /KARMA CONNECT.docx/);
  assert.match(html, /Check status/);
  assert.doesNotMatch(render("another"), /KARMA CONNECT.docx/);
  user = { id: "a" };
  assert.doesNotMatch(render("karma-project"), /KARMA CONNECT.docx/);
  const account = draftKey("tusharp-07", "karma-project", "a");
  assert.ok(writeDraft(account, { ...draft, version: "v1" }));
  assert.match(render("karma-project"), /KARMA CONNECT.docx/);
  user = { id: "b" };
  assert.doesNotMatch(render("karma-project"), /KARMA CONNECT.docx/);
  assert.ok(writeDraft(account, null));
  assert.equal(readDraft(account), null);
  assert.deepEqual(readDraft(key), draft);
});
test("tab drafts handle corrupt data, blocked writes and pending deletion", t => {
  const storage = mockTab(t);
  storage.setItem("key", "{");
  assert.equal(readDraft("key"), null);
  const empty = { documents: [], notes: "", version: "existing" };
  assert.ok(writeDraft("key", empty));
  assert.deepEqual(readDraft("key"), empty);
  storage.setItem = () => { throw new Error("quota"); };
  assert.equal(writeDraft("key", { ...empty, notes: "edit" }), false);
});
const { default: DocumentList, PreviewPage } = load("components/DocumentList.tsx", {
  react: React, "react/jsx-runtime": jsxRuntime, "lucide-react": { ChevronDown, ChevronLeft, ChevronRight, X },
});
test("collapsed rows render metadata without document bodies", () => {
  const documents = [{ path: "docs/spec.docx", text: "private body" }, { path: "a.pdf", text: "another body" }];
  const html = renderToStaticMarkup(React.createElement(DocumentList, { documents }));
  assert.match(html, /spec.docx/);
  assert.equal(html.match(/aria-expanded="false"/g).length, 2);
  assert.doesNotMatch(html, /<pre|private body|another body/);
});
test("preview renders only the selected chunk and preserves emoji across boundaries", () => {
  const text = "a".repeat(1999) + "📄" + "b".repeat(2000) + "end";
  const chunks = [0, 1, 2].map(page => {
    const html = renderToStaticMarkup(React.createElement(PreviewPage, { text, page }));
    return html.match(/<pre[^>]*>(.*?)<\/pre>/s)[1];
  });
  assert.deepEqual(chunks.map(chunk => chunk.length), [1999, 2001, 4]);
  assert.equal(chunks.join(""), text);
});
const { extractRequirements, supportedPath, validateDocuments } = context;
test("folder intake rejects hidden, temporary, credential and traversal paths", () => {
  for (const path of ["docs/specs/FR.md", "business rules.pdf", "design.DOCX", "orders.csv", "spec.JSON"]) assert.ok(supportedPath(path));
  for (const path of [".env", "docs/.env.txt", "docs/../README.md", "config/credentials.json", "vendor/demo.txt", "a.exe", "private-key.json", "C:\\temp.txt"]) assert.equal(supportedPath(path), false);
});
test("document validation rejects duplicates, binary data and oversized submissions", () => {
  const doc = { path: "a.md", text: "Example" };
  for (const payload of [[doc, doc], [{...doc, text: "hi\0"}], [{...doc, text: "x".repeat(160001)}], Array(21).fill(doc), null]) assert.throws(() => validateDocuments(payload));
  assert.deepEqual(validateDocuments([{ ...doc, user_id: "fake", text: "a\r\nb" }]), [{path: "a.md", text: "a\nb"}]);
});
test("candidate requirements retain source lines and deduplicate within a document", () => {
  const docs = [{path:"spec.md",text:"Overview\nBR-7: Allow refunds\n- Customers must sign in.\nCustomers must sign in."},
    {path:"notes.txt",text:"Customers must sign in."}];
  const result = extractRequirements(docs);
  assert.deepEqual(result.map(x => [x.path, x.line]), [["spec.md",2],["spec.md",3],["notes.txt",1]]);
  assert.equal(result[0].id, "BR-7");
});
test("private context route isolates users, checks access and detects stale updates", async t => {
  let user = "user-a";
  let allowed = true;
  const saved = new Map();
  const db = { from(name) {
    assert.equal(name, "project_context");
    let scope, values, operation = "get", expected;
    return {
      match(value) { scope = value; return this; },
      eq(field, value) { assert.equal(field,"version"); expected = value; return this; },
      select() { return this; },
      insert(data) { operation = "insert"; scope = values = data; return this; },
      update(data) { operation = "update"; values = data; return this; },
      delete() { operation = "delete"; return this; },
      async maybeSingle() {
        const key = JSON.stringify([scope.user_id,scope.repository_id]);
        const current = saved.get(key);
        if (operation === "get") return {data:current};
        if (operation === "insert" && current) return { error: {code:"23505"} };
        if (expected && current?.version !== expected) return {data:null};
        if (operation === "delete") { saved.delete(key); return {data:current}; }
        saved.set(key,{documents:values.documents,version:values.version});
        return {data:values};
      }
    };
  }};
  t.mock.method(globalThis,"fetch",async url => allowed ? Response.json({id:url.endsWith("/other") ? 2 : 1}) : new Response(null,{status:403}));
  const route = load("app/api/context/route.ts", {
    "@/lib/contextAccess": load("lib/contextAccess.ts",{"./github":{boundedFetch:(...args)=>fetch(...args)}}),
    "@/lib/boundedJson": load("lib/boundedJson.ts"),
    "@/lib/auth": {auth: async () => user ? {user:{id:user},accessToken:"mock"} : null},
    "@/lib/supabase": {supabase:db},
    "@/lib/rate-limit": {checkRateLimit:async () => ({success:true})},
    "@/lib/validation": load("lib/validation.ts"), "@/lib/projectContext":context,
  });
  const url = "http://localhost/api/context?owner=org&repo=";
  const get = (repo="repo") => route.GET(new Request(url+repo));
  const put = (documents, version=null) => route.PUT(new Request(url+"repo",{
    method:"PUT", headers:{"content-type":"application/json","x-git-tree-context":"1"},
    body: JSON.stringify({documents,version,user_id:"fake"}),
  }));
  const docs = [{path:"requirements.md",text:"Orders must have IDs."}];
  const first = await put(docs);
  assert.equal(first.status,200);
  const {version} = await first.json();
  assert.equal((await put(docs)).status,409);
  assert.equal((await put(docs,"a".repeat(36))).status,409);
  assert.deepEqual((await (await get("other")).json()).documents,[]);
  user = "user-b";
  assert.deepEqual((await (await get()).json()).documents,[]);
  assert.equal((await put([],version)).status,409);
  user = "user-a";
  assert.deepEqual((await (await get()).json()).documents,docs);
  allowed = false;
  assert.equal((await get()).status,403);
  allowed = true;
  assert.equal((await put([],version)).status,200);
  assert.equal(saved.size,0);
  user = null;
  assert.equal((await get()).status,401);
});
