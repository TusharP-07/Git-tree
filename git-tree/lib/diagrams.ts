import type { Connection } from "./featureMap";
import type { Entry, Scope, featureGroups } from "./explorer";
import { nextLinks } from "./explorer";

export type Block = {
  id: string;
  title: string;
  subtitle: string;
  role: string;
  paths: string[];
  feature?: string;
  step?: number;
  tint?: number;
  current?: boolean;
  next?: boolean;
};
export type Arrow = {
  from: string;
  to: string;
  label: string;
  links: Connection[];
  inferred: boolean;
  active?: boolean;
};
export type Diagram = { rows: { title?: string; blocks: Block[] }[]; arrows: Arrow[]; total: number };
export const PAGE = 5;
const basename = (path: string) =>
  path
    .split("/")
    .slice(/\/(route|index|page)\./.test(path) ? -2 : -1)
    .join("/");
const count = (n: number) => n + " " + (n === 1 ? "file" : "files");

export const roleNames: Record<string, string> = {
  Interface: "User interface",
  API: "Backend API",
  Middleware: "Request checks",
  Service: "Services",
  Logic: "App logic",
  Storage: "Data access",
  Tests: "Tests",
  Unread: "Unscanned",
  Unknown: "Other files",
};
function readable(name: string) {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .trim();
}
function fileTitle(path: string, role: string) {
  const stem = basename(path)
    .replace(/\.[^.]+$/, "")
    .replace(/\/(route|index|page)$/, "");
  const words = readable(stem)
    .replace(/ DB$/, " data")
    .replace(/ (Controller|Model)$/, "")
    .replace(/ Service$/, " service");
  return words.charAt(0).toUpperCase() + words.slice(1) || roleNames[role] || basename(path);
}

function action(name: string) {
  const words = readable(name);
  if (
    !/^(find|fetch|get|store|save|send|notify|load|check|validate|verify|create|delete|update|read|write|generate|parse|process|render|format|build|compare)\b/i.test(
      words,
    )
  )
    return "Calls " + name + "()";
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

export function flowSummary(model: Diagram) {
  const titles = new Map(model.rows.flatMap((row) => row.blocks.map((b) => [b.id, b.title] as const)));
  const lead = model.arrows.filter((a) => a.active).at(-1);
  const branches = model.arrows.filter((a) => !a.active);
  const describe = (a: Arrow) => {
    const l = a.links[0],
      request = l.http[0],
      call = l.calls[0];
    const source = titles.get(a.from),
      target = titles.get(a.to);
    if (request)
      return (
        source +
        " sends a " +
        request.method +
        " request to " +
        request.path +
        ". " +
        target +
        " appears to handle it."
      );
    if (call) return source + " calls " + call.name + "() in " + target + ".";
    return source + " imports code from " + target + ".";
  };
  if (!lead && !branches.length) return "No outgoing connections were found for this file in the scan.";
  const context = lead ? describe(lead) : "";
  if (branches.length === 1) return (context + " " + describe(branches[0])).trim();
  if (!branches.length) return context;
  return (
    context +
    " " +
    titles.get(branches[0].from) +
    " has " +
    model.total +
    " outgoing paths to explore."
  ).trim();
}

function arrow(from: string, to: string, links: Connection[], active = false): Arrow {
  const first = links[0];
  const request = first.http[0];
  const call = first.calls[0];
  const inferred = links.every((link) => !link.imported);
  const label =
    links.length > 1
      ? links.length + " links"
      : request && !first.imported
        ? request.method + " " + request.path
        : call
          ? action(call.name)
          : "Imports code";
  return { from, to, links, label, inferred, active };
}

type Groups = ReturnType<typeof featureGroups>;
export function featureDiagram(
  repo: string,
  files: Entry[],
  links: Connection[],
  groups: Groups,
  offset: number,
  limit = PAGE,
  tintOffset = offset,
): Diagram {
  const slice = groups.slice(offset, offset + limit);
  const profiles = new Map(files.map((f) => [f.id, f.data.profile]));
  const root: Block = {
    id: "root",
    title: repo,
    subtitle: groups.length === 1 ? "1 suggested feature" : groups.length + " suggested features",
    paths: [],
    role: "Project",
  };
  const features = slice.map(({ name, direct, helpers }, i) => ({
    id: "group-" + i,
    title: name,
    feature: name,
    tint: tintOffset + i,
    role: "Feature",
    subtitle: count(direct + helpers) + " · " + helpers + " supporting",
    paths: files
      .filter((f) => f.data.profile?.direct.includes(name) || f.data.profile?.supports.includes(name))
      .map((f) => f.id),
  }));
  const arrows: Arrow[] = features.map((f) => ({
    from: root.id,
    to: f.id,
    label: "",
    links: [],
    inferred: false,
  }));
  // A shared target must have a real edge from each referring feature.
  const targets = new Map<string, Map<string, Connection[]>>();
  for (const link of links) {
    const src = profiles.get(link.source),
      dst = profiles.get(link.target);
    if (!src || !dst) continue;
    for (const f of features) {
      if (
        !src.direct.includes(f.feature) ||
        (!dst.direct.includes(f.feature) && !dst.supports.includes(f.feature))
      )
        continue;
      if (!targets.has(link.target)) targets.set(link.target, new Map());
      const owners = targets.get(link.target)!;
      if (!owners.has(f.id)) owners.set(f.id, []);
      owners.get(f.id)!.push(link);
    }
  }
  const ranked = [...targets].sort((a, b) => b[1].size - a[1].size);
  const chosen = new Set<string>();
  // Keep concrete endpoints alongside shared modules. Bound the row on small screens.
  for (const f of features) {
    const endpoint = ranked.find(([, owners]) => owners.get(f.id)?.some((link) => link.http.length));
    const match = endpoint ?? ranked.find(([, owners]) => owners.has(f.id));
    if (match) chosen.add(match[0]);
  }
  for (const [path] of ranked) {
    if (chosen.size >= limit) break;
    chosen.add(path);
  }
  // Position a shared module near the centre of its referring features.
  const ownerCentre = (path: string) => {
    const owners = targets.get(path)!;
    return features.reduce((sum, feature, i) => sum + (owners.has(feature.id) ? i : 0), 0) / owners.size;
  };
  const services = [...chosen]
    .sort((a, b) => ownerCentre(a) - ownerCentre(b))
    .map((path, index) => {
      const owners = targets.get(path)!;
      const id = "target-" + index;
      for (const [from, evidence] of owners) arrows.push(arrow(from, id, evidence));
      return {
        id,
        title: fileTitle(path, profiles.get(path)!.role),
        role: profiles.get(path)!.role,
        paths: [path],
        subtitle: owners.size > 1 ? "Shared by " + owners.size + " features" : basename(path),
      };
    });
  return {
    rows: [{ blocks: [root] }, { blocks: features }, ...(services.length ? [{ blocks: services }] : [])],
    arrows,
    total: groups.length,
  };
}

export function flowDiagram(scope: Scope, path: string[], offset: number, limit = PAGE): Diagram {
  const options = nextLinks(scope, path);
  const arrows: Arrow[] = [];
  const file = (p: string): Block => ({
    id: p,
    title: fileTitle(p, scope.roles.get(p)!),
    role: scope.roles.get(p)!,
    paths: [p],
    subtitle: basename(p),
  });
  const start = Math.max(0, path.length - 3);
  const rows = path.slice(start).map((p, index) => {
    const i = start + index;
    if (index) {
      const link = scope.outgoing.get(path[i - 1])?.find((l) => l.target === p);
      if (link) arrows.push(arrow(link.source, p, [link], true));
    }
    return { blocks: [{ ...file(p), step: i + 1, current: i === path.length - 1 }] as Block[] };
  });
  const children = options.slice(offset, offset + limit).map((link) => {
    arrows.push(arrow(link.source, link.target, [link]));
    return { ...file(link.target), next: true };
  });
  if (children.length) rows.push({ blocks: children });
  return { rows, arrows, total: options.length };
}

// Reveal a short chain without guessing a branch or following a cycle.
export function previewPath(scope: Scope, trail: string[]) {
  const path = [...trail];
  for (let i = 0; i < 2; i++) {
    const choices = nextLinks(scope, path);
    if (choices.length !== 1) break;
    path.push(choices[0].target);
  }
  return path;
}

const duties: Record<string, string> = {
  Interface: "Displays screens and handles user input",
  API: "Receives requests and prepares responses",
  Middleware: "Checks or prepares incoming requests",
  Service: "Connects the app to helper services",
  Logic: "Implements rules and reusable functions",
  Storage: "Works with stored records",
  Tests: "Checks application behaviour",
  Unread: "Contents unavailable in this scan",
  Unknown: "Role unclear from the available code",
};
export function architectureDiagram(scope: Scope): Diagram {
  const rows = scope.layers.map(({ role, files }) => ({
    title: duties[role] ?? duties.Unknown,
    blocks: [{ id: role, role, title: roleNames[role] ?? role, subtitle: count(files.length), paths: files }],
  }));
  const arrows = scope.layers.flatMap((layer) =>
    layer.pairs.map((pair) => arrow(pair.from, pair.to, pair.links)),
  );
  return { rows, arrows, total: 0 };
}
