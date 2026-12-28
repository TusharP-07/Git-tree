import type { Connection, Profile } from "./featureMap";

export type Entry = { id: string; data: { profile?: Profile; feature?: string } };
export function matchesGroup(file: Entry, group: string) {
  if (group === "all") return true;
  const profile = file.data.profile;
  if (!profile) return false;
  if (group === "shared") return profile.supports.length > 1;
  if (group.startsWith("role:")) return profile.role === group.slice(5);
  if (group.startsWith("signal:")) return file.data.feature === group.slice(7);
  return profile.direct.includes(group) || profile.supports.includes(group);
}

const order = ["Interface", "API", "Middleware", "Service", "Logic", "Storage", "Tests", "Unread"];
const rank = (role: string) => (order.indexOf(role) < 0 ? order.length : order.indexOf(role));
export function featureGroups(files: Entry[]) {
  const groups = new Map<string, { name: string; direct: number; helpers: number }>();
  for (const file of files) {
    const profile = file.data.profile;
    if (!profile) continue;
    for (const name of new Set([...profile.direct, ...profile.supports])) {
      const group = groups.get(name) ?? { name, direct: 0, helpers: 0 };
      if (profile.direct.includes(name)) group.direct++;
      else group.helpers++;
      groups.set(name, group);
    }
  }
  return [...groups.values()].sort((a, b) => b.direct - a.direct || a.name.localeCompare(b.name));
}

// Pick at most one example per feature. Both endpoints must belong to it.
// A panel can call several APIs, so prefer the route that also names the feature.
export function featureExamples(files: Entry[], links: Connection[]) {
  const profiles = new Map(files.map((f) => [f.id, f.data.profile]));
  const examples = new Map<string, Connection>();
  const score = (link: Connection, name: string) => {
    const target = profiles.get(link.target);
    return (target?.direct.includes(name) ? 4 : 0) + (link.http.length ? 3 : link.calls.length ? 2 : 1);
  };
  for (const link of links) {
    const source = profiles.get(link.source),
      target = profiles.get(link.target);
    if (!source || !target) continue;
    for (const name of source.direct) {
      if (!target.direct.includes(name) && !target.supports.includes(name)) continue;
      const previous = examples.get(name);
      if (!previous || score(link, name) > score(previous, name)) examples.set(name, link);
    }
  }
  return examples;
}

export function scopeGraph(files: Entry[], links: Connection[], group: string) {
  const roles = new Map(files.map((f) => [f.id, f.data.profile?.role ?? "Unknown"]));
  const matched = new Set(files.filter((file) => matchesGroup(file, group)).map((file) => file.id));
  const visible = new Set(matched);
  const outgoing = new Map<string, Connection[]>();
  const pairs = new Map<string, { from: string; to: string; links: Connection[] }>();
  const incoming = new Set<string>();
  for (const link of links) {
    const { source, target } = link;
    const from = roles.get(source),
      to = roles.get(target);
    if (!from || !to || (!matched.has(source) && !matched.has(target))) continue;
    visible.add(source);
    visible.add(target);
    if (!outgoing.has(source)) outgoing.set(source, []);
    outgoing.get(source)!.push(link);
    incoming.add(target);
    const key = JSON.stringify([from, to]);
    if (!pairs.has(key)) pairs.set(key, { from, to, links: [] });
    pairs.get(key)!.links.push(link);
  }
  // Prefer feature-specific API requests and calls over unrelated imports.
  const priority = (link: Connection) =>
    (matched.has(link.target) ? 0 : 3) + (link.http.length ? 0 : link.calls.length ? 1 : 2);
  for (const group of outgoing.values())
    group.sort((a, b) => priority(a) - priority(b) || a.target.localeCompare(b.target));
  const startRank = (path: string) =>
    (matched.has(path) ? 0 : 50) +
    (outgoing.has(path) ? 0 : 25) +
    rank(roles.get(path)!) * 2 +
    Number(incoming.has(path));
  const starts = [...visible].sort((a, b) => startRank(a) - startRank(b) || a.localeCompare(b));
  const layers = [...new Set(starts.map((path) => roles.get(path)!))]
    .sort((a, b) => rank(a) - rank(b))
    .map((role) => ({
      role,
      files: starts.filter((path) => roles.get(path) === role),
      pairs: [...pairs.values()]
        .filter((p) => p.from === role)
        .sort((a, b) => b.links.length - a.links.length),
    }));
  return { matched, roles, starts, layers, outgoing };
}
export type Scope = ReturnType<typeof scopeGraph>;

// Follow a single user-selected branch. A path is evidence of connectivity only.
export function nextLinks(scope: Scope, path: string[]) {
  const current = path.at(-1);
  return current ? (scope.outgoing.get(current) ?? []).filter((link) => !path.includes(link.target)) : [];
}
