import type { Scan } from "./simulation";

// The dependency scan is capped at 60 files. Reuse each breadth-first search
// for impact counts and for finding files that can reach each other.
export function architectureInsights(scan: Scan) {
  const files = [...scan.profiles.keys()].sort();
  const outgoing = new Map(files.map(file => [file, [...new Set(
    (scan.outgoing.get(file) ?? []).filter(link => link.imported).map(link => link.target)
  )].sort()]));
  const reach = new Map<string, Map<string, string>>();
  const importers = new Map(files.map(file => [file, [] as string[]]));
  for (const start of files) {
    const parents = new Map<string, string>();
    for (const target of outgoing.get(start)!) importers.get(target)!.push(start);
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      for (const target of outgoing.get(queue[i])!) {
        if (target === start || parents.has(target)) continue;
        parents.set(target, queue[i]);
        queue.push(target);
      }
    }
    reach.set(start, parents);
  }

  const grouped = new Set<string>();
  const cycles: { members: string[]; example: string[] }[] = [];
  for (const file of files) {
    if (grouped.has(file)) continue;
    const members = files.filter(other => other === file ||
      (reach.get(file)!.has(other) && reach.get(other)!.has(file)));
    if (members.length < 2) continue;
    for (const member of members) grouped.add(member);
    // List one real, closed walk. Arbitrarily sorting a component can invent links.
    const end = importers.get(file)!.find(source => reach.get(file)!.has(source))!;
    const example = [file, end];
    while (example.at(-1) !== file) example.push(reach.get(file)!.get(example.at(-1)!)!);
    cycles.push({ members, example: example.reverse() });
  }

  const stats = files.map(file => {
    const consumers = importers.get(file)!;
    const dependencies = outgoing.get(file)!;
    const features = [...new Set(consumers.flatMap(id => scan.profiles.get(id)?.direct ?? []))].sort();
    const affected = files.filter(other => reach.get(other)!.has(file)).length;
    const neighbors = new Set([...consumers, ...dependencies]).size;
    return { file, consumers, dependencies, features, affected, neighbors };
  });
  const shared = stats.filter(s => s.consumers.length >= 2)
    .sort((a,b) => b.affected - a.affected || b.consumers.length - a.consumers.length || a.file.localeCompare(b.file));
  const coupled = stats.filter(s => s.dependencies.length && s.consumers.length)
    .sort((a,b) => b.neighbors - a.neighbors || a.file.localeCompare(b.file));
  return { cycles, shared, coupled, files: files.length,
    imports: stats.reduce((n,s) => n + s.dependencies.length, 0) };
}
