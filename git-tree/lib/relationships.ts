import * as ts from "typescript";
import { extractImports } from "./parseImports";

import { decision, transfer, type Decision, type Transfer } from "./behavior";

export type Site = { line: number; name: string };
type Endpoint = { transfer?: Transfer; method: string; path: string; line: number };
type Binding = { spec: string; symbol: string };
export type Signals = {
  imports: string[];
  calls: (Site & { spec: string })[];
  requests: Endpoint[];
  handlers: Endpoint[];
  decisions: Decision[];
  limited: boolean;
};

const verbs = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

// Only static local paths. Never include query values, headers or request bodies.
function route(value: string) {
  const path = value.split(/[?#]/, 1)[0].replace(/\/$/, "");
  return /^\/[A-Za-z0-9_-]{1,48}(?:\/[A-Za-z0-9_-]{1,48}){0,7}$/.test(path) ? path : "";
}

export function inspectSource(path: string, content: string, extension: string): Signals {
  const result: Signals = { imports: [], calls: [], requests: [], handlers: [], decisions: [], limited: false };
  const bindings = new Map<string, Binding>();
  const shadowed = new Set<string>();
  const next = path.match(/(?:^|\/)app\/(.+)\/route\.[cm]?[jt]sx?$/);
  const endpoint = next ? route("/" + next[1]) : "";
  const calls: ts.CallExpression[] = [];
  function add<T>(items: T[], item: T) {
    if (items.length < 64) items.push(item);
    else result.limited = true;
  }

  result.imports = extractImports(content, extension, (node, file) => {
    const line = () => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    if (ts.isIfStatement(node)) {
      const item = decision(node, line());
      if (item && result.decisions.length < 8) result.decisions.push(item);
      else if (item) result.limited = true;
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (!clause || clause.isTypeOnly) return;
      const spec = node.moduleSpecifier.text;
      if (spec.length > 512) return;
      if (clause.name) bindings.set(clause.name.text, { spec, symbol: "default" });
      const names = clause.namedBindings;
      if (names && ts.isNamespaceImport(names)) bindings.set(names.name.text, { spec, symbol: "*" });
      if (names && ts.isNamedImports(names))
        for (const part of names.elements) {
          if (!part.isTypeOnly)
            bindings.set(part.name.text, { spec, symbol: (part.propertyName ?? part.name).text });
        }
    }
    // Prefer missing a call to linking a local parameter to an unrelated import.
    if (
      ts.isParameter(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isBindingElement(node) ||
      ts.isFunctionDeclaration(node)
    ) {
      if (node.name && ts.isIdentifier(node.name)) shadowed.add(node.name.text);
    }
    if (
      endpoint &&
      (ts.isFunctionDeclaration(node) || ts.isVariableStatement(node)) &&
      node.parent === file &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      const declarations = ts.isFunctionDeclaration(node) ? [node] : node.declarationList.declarations;
      for (const d of declarations)
        if (d.name && ts.isIdentifier(d.name) && verbs.has(d.name.text)) {
          add(result.handlers, { method: d.name.text, path: endpoint, line: line() });
        }
    }
    if (ts.isCallExpression(node)) {
      if (calls.length < 2048) calls.push(node);
      else result.limited = true;
    }
  });
  if (result.imports.length >= 256) result.limited = true;

  for (const call of calls) {
    const member = ts.isPropertyAccessExpression(call.expression) ? call.expression : undefined;
    const root = member?.expression ?? call.expression;
    if (!ts.isIdentifier(root)) continue;
    const local = root.text;
    const binding = bindings.get(local);
    const methodName = member?.name.text;
    const line = call.getSourceFile().getLineAndCharacterOfPosition(call.getStart()).line + 1;
    if (binding && !shadowed.has(local) && (methodName || binding.symbol !== "*")) {
      const name = methodName
        ? binding.symbol === "*"
          ? methodName
          : local + "." + methodName
        : binding.symbol === "default"
          ? local
          : binding.symbol;
      if (name.length <= 100) add(result.calls, { name, spec: binding.spec, line });
    }
    const arg = call.arguments[0];
    // A variable query leaves the route static. Never infer a path with variable segments.
    if (!arg) continue;
    const url = ts.isStringLiteralLike(arg)
      ? arg.text
      : ts.isTemplateExpression(arg) && /[?#]/.test(arg.head.text)
        ? arg.head.text
        : "";
    const path = route(url);
    if (!path) continue;
    if (local === "fetch" && !member && !binding && !shadowed.has(local)) {
      const options = call.arguments[1];
      let method = "GET";
      let body: Transfer | undefined;
      if (options) {
        if (!ts.isObjectLiteralExpression(options)) continue;
        for (const prop of options.properties) {
          if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) {
            method = "";
            break;
          }
          if (ts.isComputedPropertyName(prop.name)) {
            method = "";
            break;
          }
          if (prop.name.getText().replace(/["']/g, "") === "body")
            body = ts.isPropertyAssignment(prop) ? transfer(prop.initializer) : { format: "Body" };
          if (prop.name.getText().replace(/["']/g, "") === "method") {
            method =
              ts.isPropertyAssignment(prop) && ts.isStringLiteralLike(prop.initializer)
                ? prop.initializer.text.toUpperCase()
                : "";
          }
        }
      }
      if (verbs.has(method)) add(result.requests, { method, path, line, ...(body && { transfer: body }) });
    } else if (methodName && verbs.has(methodName.toUpperCase())) {
      const method = methodName.toUpperCase();
      if (binding?.spec === "axios" && !shadowed.has(local)) {
        const body = ["POST", "PUT", "PATCH"].includes(method) ? transfer(call.arguments[1]) : undefined;
        add(result.requests, { method, path, line, ...(body && { transfer: body }) });
      }
      else if (local === "app" && call.arguments.length >= 2) add(result.handlers, { method, path, line });
    }
  }
  return result;
}
