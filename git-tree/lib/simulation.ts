import type { Entry } from "./explorer";
import type { Connection } from "./featureMap";

export type Scenario = "edit" | "remove" | "endpoint";
export type Reach = { file: string; path: string[]; possible: boolean; features: string[] };
export const endpointName = (r: Connection["http"][number]) => r.method + " " + r.path;

export function indexScan(files: Entry[], links: Connection[]) {
  const profiles = new Map(files.map(f => [f.id, f.data.profile]));
  const incoming = new Map<string, Connection[]>();
  const outgoing = new Map<string, Connection[]>();
  const endpoints = new Map<string, Set<string>>();
  for (const file of profiles.keys()) {
    incoming.set(file, []);
    outgoing.set(file, []);
  }
  for (const link of links) {
    if (!profiles.has(link.source) || !profiles.has(link.target) || link.source === link.target) continue;
    incoming.get(link.target)!.push(link);
    outgoing.get(link.source)!.push(link);
    for (const request of link.http) {
      if (!endpoints.has(link.target)) endpoints.set(link.target, new Set());
      endpoints.get(link.target)!.add(endpointName(request));
    }
  }
  return { profiles, incoming, outgoing, endpoints };
}

export type Scan = ReturnType<typeof indexScan>;

// Only traverse callers. Complete the import-only search first so a shorter
// inferred HTTP shortcut cannot obscure a concrete chain of imports.
export function simulate(scan: Scan, file: string, scenario: Scenario, endpoint = "") {
  const featuresOf = (id: string) => scan.profiles.get(id)?.direct ?? [];
  const seed: Reach = { file, path: [file], possible: false, features: featuresOf(file) };
  const seen = new Set([file]);
  const queue = [seed];
  const direct: Reach[] = [], indirect: Reach[] = [], possible: Reach[] = [];
  for (const speculative of [false, true]) {
    if (scenario === "endpoint" && !speculative) continue;
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      for (const link of scan.incoming.get(current.file) ?? []) {
        if (seen.has(link.source)) continue;
        if (scenario === "endpoint" && i === 0) {
          if (!link.http.some(r => endpointName(r) === endpoint)) continue;
        } else if (!link.imported && !(speculative && link.http.length)) continue;
        seen.add(link.source);
        const entry = { file: link.source, path: [link.source, ...current.path],
          possible: speculative, features: featuresOf(link.source) };
        queue.push(entry);
        if (speculative) possible.push(entry);
        else if (i === 0) direct.push(entry);
        else indirect.push(entry);
      }
    }
  }
  const features = [...new Set(queue.flatMap(item => item.features))].sort();
  return { direct, indirect, possible, features, paths: [...seen] };
}
