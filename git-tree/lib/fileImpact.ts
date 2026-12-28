import type { Connection } from "./featureMap";
import type { Entry } from "./explorer";

// A caller may depend on a changed file. Never follow outgoing dependencies.
export function fileImpact(path: string, files: Entry[], links: Connection[]) {
  const byId = new Map(files.map(file => [file.id, file.data.profile]));
  const incoming = new Map<string, Set<string>>();
  const possible = new Set<string>();
  for (const link of links) {
    if (!byId.has(link.source) || !byId.has(link.target) || link.source === link.target) continue;
    if (link.imported) {
      if (!incoming.has(link.target)) incoming.set(link.target, new Set());
      incoming.get(link.target)!.add(link.source);
    } else if (link.target === path && link.http.length) possible.add(link.source);
  }
  const direct = [...(incoming.get(path) ?? [])];
  const seen = new Set([path, ...direct]);
  const indirect: string[] = [];
  for (const caller of direct) {
    for (const parent of incoming.get(caller) ?? []) {
      if (seen.has(parent)) continue;
      seen.add(parent);
      indirect.push(parent);
    }
  }
  const features = new Set<string>();
  for (const file of seen)
    for (const name of byId.get(file)?.direct ?? []) features.add(name);
  return { direct, indirect, possible: [...possible], features: [...features].sort() };
}
