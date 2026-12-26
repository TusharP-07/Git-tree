import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function load(path, mocks = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL("../" + path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  new Function("require", "exports", outputText)(name => { assert.ok(Object.hasOwn(mocks, name), name); return mocks[name]; }, exports);
  return exports;
}
const { mapBusinessRequirements, businessNeighborhood, MAX_BUSINESS_REQUIREMENTS } = load("lib/businessDependencies.ts", { "./projectContext": load("lib/projectContext.ts") });

test("business requirements retain source lines and prioritize explicit file references", () => {
  const { requirements } = mapBusinessRequirements([{ path: "rules.md", text: "Overview\nBR-42: Refunds must be processed by src/refunds/refundService.ts.\nFR-2: Customers must receive notifications." }], ["src/refunds/refundService.ts", "src/refunds/refundPolicy.ts", "src/notification.ts", "src/main.ts"]);
  assert.equal(requirements[0].line, 2);
  assert.equal(requirements[0].id, "BR-42");
  assert.equal(requirements[0].matches[0].reason, "path reference");
  assert.equal(requirements[0].matches[0].path, "src/refunds/refundService.ts");
  assert.equal(requirements[1].matches[0].path, "src/notification.ts");
  assert.deepEqual(requirements[0].matches.map(m => m.path), ["src/refunds/refundService.ts"]);
});

test("ambiguous filenames and generic words do not fabricate matches", () => {
  const result = mapBusinessRequirements([{ path: "rules.md", text: "The system must use route.ts.\nBR-1: Passwords must never be displayed." }], ["app/api/foo/route.ts", "app/api/bar/route.ts", "src/index.ts"]);
  assert.deepEqual(result.requirements.map(r => r.matches), [[], []]);
});

test("only direct import neighbors are included, and not labeled as matches", () => {
  const { direct, visible } = businessNeighborhood([{ path: "a", reason: "name overlap", terms: ["refund"] }], [{ source: "b", target: "a" }, { source: "a", target: "c" }, { source: "c", target: "d" }]);
  assert.deepEqual([...direct], ["a"]);
  assert.deepEqual([...visible], ["a", "b", "c"]);
});

test("requirements and results are bounded and partial coverage is explicit", () => {
  const documents = [{ path: "rules.txt", text: Array.from({length: MAX_BUSINESS_REQUIREMENTS + 3}, (_, i) => `BR-${i}: Refund authorization must be implemented.`).join("\n") }];
  const result = mapBusinessRequirements(documents, Array.from({ length: 40 }, (_, i) => `src/refundAuthorization${i}.ts`));
  assert.equal(result.requirements.length, MAX_BUSINESS_REQUIREMENTS);
  assert.equal(result.total, MAX_BUSINESS_REQUIREMENTS + 3);
  assert.equal(result.truncated, true);
  assert.ok(result.requirements.every(r => r.matches.length <= 8));
});
