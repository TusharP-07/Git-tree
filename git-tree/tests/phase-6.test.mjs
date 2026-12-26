import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../lib/changeImpact.ts", import.meta.url), "utf8");
const compiler = await import("typescript").catch(() => null);
const ts = compiler?.default ?? compiler;
const code = ts ? ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText : (await import("node:module")).stripTypeScriptTypes(source);
const { traceImpact, compareImpact, linkedRequirements, changedRows, impactPrompt, suggestTests, MAX_IMPACT_NODES } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
const stage = (edges, extra={}) => ({commitSha:"a", nodes:[], edges:edges.map(([source,target])=>({source,target})), treeTruncated:false,totalSourceFiles:3,analyzedFiles:3,failedFiles:0,...extra});
const row = (key,status="modified") => ({key,status,left:status==="added"?undefined:{path:key},right:status==="removed"?undefined:{path:key}});
test("traces direct and indirect reverse imports, excludes outgoing dependencies and cycles", () => {
  const result = traceImpact(stage([["login","auth"],["page","login"],["auth","db"],["auth","page"],["three","page"]]),"auth",true);
  assert.deepEqual(result.links,[{path:"login",depth:1,via:"auth"},{path:"page",depth:2,via:"login"}]);
  assert.equal(result.limited,false);
});
test("does not mix before and after edges or trace a file absent in a stage", () => {
  const before=stage([["A","seed"]]), after=stage([["B","A"]]);
  const both=compareImpact(row("seed"),before,after);
  assert.deepEqual(both.paths,["seed","A"]);
  assert.deepEqual(compareImpact(row("seed","added"),before,after).before,{links:[],limited:false,available:false});
  assert.equal(compareImpact(row("seed","removed"),before,after).after.available,false);
});
test("bounds nodes, makes incomplete coverage explicit, and excludes uncertain file status", () => {
  let result=traceImpact(stage(Array.from({length:100},(_,i)=>["file"+i,"seed"])),"seed",true);
  assert.equal(result.links.length,MAX_IMPACT_NODES);
  assert.equal(result.limited,true);
  assert.equal(traceImpact(stage([],{analyzedFiles:1}),"seed",true).limited,true);
  assert.deepEqual(changedRows([row("a"),row("b","uncertain"),row("c","unchanged")]).map(x=>x.key),["a"]);
});
test("requirement candidates are restricted to impact paths and ambiguous filenames are excluded", () => {
  const impact=compareImpact(row("src/auth.ts"),stage([]),stage([]));
  const match={path:"src/auth.ts",reason:"filename reference",terms:[]};
  const mapping={requirements:[{key:"req",path:"rules.md",line:2,text:"Auth must work",matches:[match]}],total:1,truncated:false};
  assert.equal(linkedRequirements(mapping,impact,["src/auth.ts","lib/auth.ts"],false).length,0);
  assert.equal(linkedRequirements(mapping,impact,["src/auth.ts"],true).length,0);
  assert.equal(linkedRequirements(mapping,impact,["src/auth.ts"],false).length,1);
});
test("AI prompt includes pinned stages, bounded evidence and explicit uncertainty", () => {
  const changed=row("seed"), impact=compareImpact(changed,stage([["before","seed"]]),stage([["after","seed"]],{analyzedFiles:1}));
  const prompt=impactPrompt(changed,impact,"111","222",["BR-1"]);
  assert.match(prompt,/Before commit: 111/);
  assert.match(prompt,/After commit: 222/);
  assert.match(prompt,/Sampling limited: true/);
  assert.match(prompt,/BR-1/);
  assert.ok(prompt.length<5000);
});

test("suggests only observed after-version test files with matching names", () => {
  const impact=compareImpact(row("src/auth.ts"),stage([]),stage([["src/login.ts","src/auth.ts"]]));
  assert.deepEqual(suggestTests(impact,["tests/auth.test.ts","tests/login.spec.ts","tests/payments.test.ts","src/auth.ts"]),["tests/auth.test.ts","tests/login.spec.ts"]);
});
