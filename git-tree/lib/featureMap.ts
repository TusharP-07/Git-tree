import type { Decision, Transfer } from "./behavior";
import type { Signals, Site } from "./relationships";

export type Connection = {
  source: string;
  target: string;
  imported: boolean;
  calls: Site[];
  http: { transfer?: Transfer; method: string; path: string; line: number; handlerLine: number }[];
};
export type Profile = { decisions?: Decision[]; role: string; direct: string[]; supports: string[] };
type File = { path: string; signals?: Signals; imports: { target: string; calls: Site[] }[] };

const topics: [RegExp, string][] = [
  [/^(auth|login|logout|signup|oauth|authentication|session|signin|nextauth)$/, "Sign in"],
  [/^(donations?|donate)$/, "Donations"],
  [/^(payments?|checkout|stripe|razorpay)$/, "Payments"],
  [/^volunteers?$/, "Volunteers"],
  [/^(events?|attendance)$/, "Events"],
  [/^(emails?|notifications?|mailer|nodemailer)$/, "Notifications"],
  [/^certificates?$/, "Certificates"],
  [/^(summary|summaries|summarize)$/, "Summaries"],
  [/^(chat|assistant)$/, "Chat"],
  [/^(compare|comparison|revisions?)$/, "Revision history"],
  [/^(deps|dependencies|dependency)$/, "Dependencies"],
  [/^(tree|graph)$/, "Repository browsing"],
  [/^context$/, "Project context"],
];

function labels(path: string) {
  // Ignore workspace prefixes like "git-tree/" when naming individual files.
  const relevant =
    path.match(
      /(?:^|\/)(?:features|modules|api|pages|components|routes|controllers|views|app|src|lib)\/(.+)$/,
    )?.[1] ??
    path.split("/").pop() ??
    "";
  const words = relevant
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  const matches = topics
    .filter(([pattern]) => words.some((word) => pattern.test(word)))
    .map(([, label]) => label);
  // A nested history route belongs to its parent feature (e.g. chat or payments).
  if (/(?:^|\/)api\/history(?:\/|$)/i.test(path)) matches.push("Revision history");
  // Let unfamiliar projects supply their own names from explicit feature boundaries.
  const segment = path.match(
    /(?:^|\/)(?:features|modules|api)\/(?:v\d+\/)?([a-zA-Z][\w-]{1,35})(?:\/|$)/,
  )?.[1];
  if (
    segment &&
    !topics.some(([pattern]) => pattern.test(segment.toLowerCase())) &&
    !/^(index|route|routes|common|shared|utils|history)$/i.test(segment)
  ) {
    const name = segment
      .replace(/[-_]/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase();
    matches.push(name[0].toUpperCase() + name.slice(1));
  }
  return matches;
}

function role(path: string, signals?: Signals) {
  if (!signals) return "Unread";
  if (/(^|\/)(__tests__|tests?|fixtures)\/|\.(test|spec)\./i.test(path)) return "Tests";
  if (signals.handlers.length || /(^|\/)(api|routes?|controllers?)\//i.test(path)) return "API";
  if (/middleware/i.test(path)) return "Middleware";
  if (/\.[jt]sx$|(^|\/)(pages|components|views)\//i.test(path)) return "Interface";
  if (/(^|\/)(models?|db|database|repositories)\/|\b(redis|supabase|prisma)\./i.test(path)) return "Storage";
  if (/(service|provider|client)/i.test(path)) return "Service";
  return "Logic";
}

export function featureMap(files: File[]) {
  const profiles = new Map<string, Profile>();
  const handlers = new Map<string, { target: string; line: number }[]>();
  const links = new Map<string, Connection>();
  let unmatched = 0;
  function link(source: string, target: string) {
    const key = JSON.stringify([source, target]);
    let value = links.get(key);
    if (!value) {
      value = { source, target, imported: false, calls: [], http: [] };
      links.set(key, value);
    }
    return value;
  }
  for (const { path, signals } of files) {
    const kind = role(path, signals);
    const active = signals && kind !== "Tests";
    const direct = active ? new Set(labels(path)) : new Set<string>();
    if (active) {
      // Derive ownership from endpoint names and project boundaries, not SDK imports.
      // A panel that uses a login hook is not automatically the sign-in feature.
      for (const request of [...signals.requests, ...signals.handlers]) {
        for (const label of labels(request.path)) direct.add(label);
      }
      for (const handler of signals.handlers) {
        const key = handler.method + " " + handler.path;
        const group = handlers.get(key) ?? [];
        group.push({ target: path, line: handler.line });
        handlers.set(key, group);
      }
    }
    profiles.set(path, { ...(active && signals.decisions?.length && { decisions: signals.decisions }), role: kind, direct: [...direct].sort(), supports: [] });
  }
  for (const file of files) {
    for (const { target, calls } of file.imports) {
      if (!profiles.has(target) || target === file.path) continue;
      const edge = link(file.path, target);
      edge.imported = true;
      edge.calls.push(...calls.slice(0, Math.max(0, 4 - edge.calls.length)));
    }
    if (profiles.get(file.path)?.role === "Tests") continue;
    for (const request of file.signals?.requests ?? []) {
      const group = handlers.get(request.method + " " + request.path);
      if (group?.length !== 1 || group[0].target === file.path) {
        unmatched++;
        continue;
      }
      const edge = link(file.path, group[0].target);
      if (edge.http.length < 4) edge.http.push({ ...request, handlerLine: group[0].line });
    }
  }
  // One hop only. Shared libraries must not spread their callers' features to each other.
  for (const edge of links.values()) {
    const caller = profiles.get(edge.source)!;
    const target = profiles.get(edge.target)!;
    if (!edge.imported || ["Tests", "Unread"].includes(target.role)) continue;
    for (const label of caller.direct) {
      if (!target.direct.includes(label) && !target.supports.includes(label)) target.supports.push(label);
    }
  }
  return {
    profiles: Object.fromEntries(profiles),
    connections: [...links.values()],
    unmatched,
    limitedFiles: files.filter((file) => file.signals?.limited).length,
  };
}
