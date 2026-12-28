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
          ? call.name + "()"
          : "Imports";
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
  const services = [...chosen].map((path, index) => {
    const owners = targets.get(path)!;
    const id = "target-" + index;
    for (const [from, evidence] of owners) arrows.push(arrow(from, id, evidence));
    return {
      id,
      title: basename(path),
      role: profiles.get(path)!.role,
      paths: [path],
      subtitle: owners.size > 1 ? "Shared by " + owners.size + " features" : "Example dependency",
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
    title: basename(p),
    role: scope.roles.get(p)!,
    paths: [p],
    subtitle: p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "Repository root",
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

const bands = [
  ["Interface", "Interface"],
  ["Server & access", "API", "Middleware"],
  ["Services & logic", "Service", "Logic"],
  ["Data", "Storage"],
  ["Other files", "Tests", "Unread", "Unknown"],
];
export function architectureDiagram(scope: Scope): Diagram {
  const ids = new Map<string, string>();
  const rows: Diagram["rows"] = [];
  for (const [title, ...roles] of bands) {
    const layers = scope.layers.filter((layer) => roles.includes(layer.role));
    const blocks: Block[] = [];
    for (const layer of layers) {
      const limit = Math.floor(4 / layers.length);
      const pieces = layer.files.length > limit ? [layer.files] : layer.files.map((path) => [path]);
      for (const paths of pieces) {
        const id = "layer-" + rows.length + "-" + blocks.length;
        paths.forEach((p) => ids.set(p, id));
        blocks.push({
          id,
          role: layer.role,
          title: paths.length > 1 ? count(paths.length) : basename(paths[0]),
          paths,
          subtitle:
            paths.length > 1 ? "Explore group" : paths[0].split("/").slice(-2, -1)[0] || "Repository root",
        });
      }
    }
    if (blocks.length) rows.push({ title, blocks });
  }
  const groups = new Map<string, Connection[]>();
  for (const edges of scope.outgoing.values())
    for (const link of edges) {
      const key = ids.get(link.source) + "_" + ids.get(link.target);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(link);
    }
  const arrows = [...groups.values()].map((links) =>
    arrow(ids.get(links[0].source)!, ids.get(links[0].target)!, links),
  );
  return { rows, arrows, total: 0 };
}
