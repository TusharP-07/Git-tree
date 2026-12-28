import * as ts from "typescript";
import { posix as path } from "node:path";

export function extractImports(content: string, extension: string, observe?: (node: ts.Node, file: ts.SourceFile) => void): string[] {
  const imports = new Set<string>();
  if (extension === "py") {
    for (const m of content.matchAll(/^\s*(?:from\s+([\w.]+)\s+import\s+([\w]+)|import\s+([\w.]+))/gm)) {
      imports.add(m[3] || (/^\.+$/.test(m[1]) ? m[1]+m[2] : m[1]));
    }
  } else {
    const file = ts.createSourceFile("input."+extension, content, ts.ScriptTarget.Latest, Boolean(observe));
    function visit(node: ts.Node) {
      if (imports.size >= 256) return;
      observe?.(node, file);
      const spec = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier :
        ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          ts.isIdentifier(node.expression) && node.expression.text === "require") ? node.arguments[0] : undefined;
      if (spec && ts.isStringLiteralLike(spec) && spec.text.length <= 512) imports.add(spec.text);
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  return [...imports].slice(0,256);
}

export function parseConfig(filename: string, text: string) {
  const {config,error} = ts.parseConfigFileTextToJson(filename,text);
  if (error || !config) throw Error("Invalid import configuration");
  const opts = config.compilerOptions ?? {};
  const dir = path.dirname(filename);
  const hasBase = typeof opts.baseUrl === "string";
  const base = hasBase ? path.join(dir,opts.baseUrl) : dir;
  const rules = Object.entries(opts.paths ?? {}).slice(0,32).flatMap(([pattern,targets]) =>
    Array.isArray(targets) ? [{pattern, targets: targets.filter((v):v is string=>typeof v==="string" && v.length<=512).slice(0,4)}] : []
  ).sort((a,b)=>Number(a.pattern.includes("*"))-Number(b.pattern.includes("*")) || b.pattern.length-a.pattern.length);
  return {dir,base,hasBase,rules};
}

export function resolveImportPath(importer: string, spec: string, paths: Set<string>, python=false, configs: ReturnType<typeof parseConfig>[] = []): string | null {
  const dir = path.dirname(importer);
  const bases: string[] = [];
  if (python) {
    const dots = spec.match(/^\.+/)?.[0].length ?? 0;
    const mod = spec.slice(dots).replaceAll(".","/");
    if (dots) bases.push(path.join(dir,"../".repeat(dots-1),mod));
    else bases.push(mod,"src/"+mod);
  } else if (spec.startsWith(".")) bases.push(path.join(dir,spec));
  else {
    const cfg = configs.find(c=>c.dir!=="." && importer.startsWith(c.dir+"/")) ?? configs.find(c=>c.dir===".");
    if (cfg) {
      for (const {pattern,targets} of cfg.rules) {
        const [prefix,suffix] = pattern.split("*");
        if (suffix===undefined ? spec!==pattern : !spec.startsWith(prefix)||!spec.endsWith(suffix)||spec.length<prefix.length+suffix.length) continue;
        const match = spec.slice(prefix.length,spec.length-(suffix?.length ?? 0));
        for (const target of targets) bases.push(path.join(cfg.base,target.replace("*",()=>match)));
        break;
      }
      if (cfg.hasBase) bases.push(path.join(cfg.base,spec));
    }
    if (!bases.length && spec.startsWith("@/")) {
      for (const sub of ["","src"]) bases.push(path.join(cfg?.dir ?? ".",sub,spec.slice(2)));
    }
  }
  for (const base of bases) {
    const candidates = python ? [base+".py",base+"/__init__.py"] :
      [base,base.replace(/\.js$/,".ts"),base.replace(/\.js$/,".tsx"),...["ts","tsx","js","jsx","mjs","cjs"].flatMap(ext=>[base+"."+ext,base+"/index."+ext])];
    for (const file of candidates) if (paths.has(file)) return file;
  }
  return null;
}
