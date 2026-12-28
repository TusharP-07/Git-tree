import { extractRequirements, type ContextDocument, type Requirement } from "./projectContext";

export const MAX_BUSINESS_REQUIREMENTS = 200;
const MAX_MATCHES = 8;
const generic = new Set("the and for with from must shall should required cannot users user system project service component controller route index main page app src lib api data code file files only when where access request response manager handler util utils test tests types business rule requirement".split(" "));

export type BusinessMatch = { path: string; reason: "path reference" | "filename reference" | "name overlap"; terms: string[] };
export type BusinessRequirement = Requirement & { key: string; matches: BusinessMatch[] };
export type BusinessMapping = { requirements: BusinessRequirement[]; total: number; truncated: boolean };

function words(text: string) {
  return new Set((text.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
    .map(word => word.replace(/([^s])s$/, "$1"))
    .filter(word => !generic.has(word) && !/^\d+$/.test(word)));
}

function containsReference(text: string, path: string) {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w./-])${escaped}(?=$|[^\\w./-]|\\.(?=\\s|$))`, "i").test(text);
}

/** Deterministic, bounded suggestions. Never treats a lexical match as implementation proof. */
export function mapBusinessRequirements(documents: ContextDocument[], paths: string[]): BusinessMapping {
  const all = extractRequirements(documents);
  const files = [...new Set(paths)].sort();
  const names = new Map<string, number>();
  for (const path of files) {
    const name = path.split("/").at(-1)!.toLowerCase();
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const commonRoot = files.length && files.every(p => p.includes("/") && p.split("/")[0] === files[0].split("/")[0]) ? files[0].split("/")[0] : undefined;
  const index = files.map(path => {
    const parts = path.split("/");
    const name = parts.pop()!;
    if (commonRoot) parts.shift();
    const stem = name.replace(/\.[^.]+$/, "");
    const terms = words(`${parts.slice(-2).join(" ")} ${stem}`);
    return { path, name, terms, unique: names.get(name.toLowerCase()) === 1 };
  });
  const requirements = all.slice(0, MAX_BUSINESS_REQUIREMENTS).map(req => {
    const text = req.text.slice(0, 3000);
    const tokens = words(text);
    const ranked: (BusinessMatch & { score: number })[] = [];
    for (const file of index) {
      const shared = [...file.terms].filter(term => tokens.has(term));
      if (file.path.includes("/") && containsReference(text, file.path)) ranked.push({ path: file.path, reason: "path reference", terms: [], score: 100 });
      else if (file.unique && containsReference(text, file.name)) ranked.push({ path: file.path, reason: "filename reference", terms: [], score: 80 });
      else if (shared.length >= 2 || shared.some(term => term.length >= 6)) ranked.push({ path: file.path, reason: "name overlap", terms: shared, score: shared.length * 3 });
    }
    ranked.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return { ...req, key: `${req.path}:${req.line}`, matches: (ranked.some(match => match.reason !== "name overlap") ? ranked.filter(match => match.reason !== "name overlap") : ranked).slice(0, MAX_MATCHES).map(({ path, reason, terms }) => ({ path, reason, terms })) };
  });
  return { requirements, total: all.length, truncated: all.length > MAX_BUSINESS_REQUIREMENTS };
}

/** One hop only: neighbors are detected imports, not additional requirement matches. */
export function businessNeighborhood(matches: BusinessMatch[], edges: { source: string; target: string }[]) {
  const direct = new Set(matches.map(match => match.path));
  const visible = new Set(direct);
  for (const edge of edges) {
    if (direct.has(edge.source)) visible.add(edge.target);
    if (direct.has(edge.target)) visible.add(edge.source);
  }
  return { direct, visible };
}

// Filter after matching against the full scan so duplicate filenames stay ambiguous.
export function forFeature(mapping: BusinessMapping, paths: string[]): BusinessMapping {
  const allowed = new Set(paths);
  const requirements = mapping.requirements.flatMap(rule => {
    const matches = rule.matches.filter(match => allowed.has(match.path));
    return matches.length ? [{ ...rule, matches }] : [];
  });
  return { ...mapping, requirements };
}
