import type { Scope } from "./explorer";
import type { Connection } from "./featureMap";

const purposes = new Map([
  ["Sign in", "How people access their accounts"],
  ["Donations", "How people make contributions"],
  ["Payments", "How the app handles payments"],
  ["Volunteers", "How the app supports volunteers"],
  ["Events", "How the app manages events or attendance"],
  ["Notifications", "How the app sends updates"],
  ["Certificates", "How the app handles certificates"],
  ["Summaries", "How the app creates shorter explanations"],
  ["Chat", "How people exchange messages with the assistant"],
  ["Revision history", "How people explore changes between versions"],
  ["Dependencies", "How the app finds connections between files"],
  ["Repository browsing", "How people explore a repository"],
  ["Project context", "How project notes and requirements are used"],
]);

const nameOf = (file: string) => file.split("/").slice(/\/(route|index|page)\./.test(file) ? -2 : -1).join("/");

export function featureSummary(name: string, example?: Connection) {
  const purpose = purposes.get(name) ?? ("Files grouped under “" + name + "” by name or route");
  if (!example) return purpose + ". No connection within this group was identified.";
  const from = nameOf(example.source);
  const to = nameOf(example.target);
  const request = example.http[0];
  const call = example.calls[0];
  if (request) return purpose + ". " + from + " sends " + request.method + " " + request.path + ". " + to + " may handle it.";
  if (call) return purpose + ". " + from + " calls " + call.name + "() from " + to + ".";
  return purpose + ". " + from + " imports code from " + to + ".";
}

const roles = new Map([
  ["Interface", "This file appears to show a screen or respond to user input."],
  ["API", "This file appears to handle requests on the server."],
  ["Middleware", "This file may check or prepare requests before they continue."],
  ["Service", "This module appears to provide a service to other parts of the app."],
  ["Logic", "This file contains application code. Its exact role is unclear."],
  ["Storage", "This module appears to work with stored data. A read or write is not confirmed."],
]);

function describe(role: string, next?: Connection) {
  if (!next) return roles.get(role)!;
  const destination = nameOf(next.target);
  const request = next.http[0];
  if (request) {
    const count = request.transfer?.fields;
    const data = count === undefined ? "" : " with " + count + (count === 1 ? " field" : " fields");
    return "Sends a request" + data + " to " + request.path + ". The route and method suggest " + destination + " handles it.";
  }
  const call = next.calls[0];
  if (call) return "Uses " + call.name + "() from " + destination + " to handle part of the work.";
  return "Imports code from " + destination + ". The scan could not identify a specific function call.";
}

export const MAX_STOPS = 5;

// Breadth-first search from candidate entry files. Each file is visited at most
// once per start. Never stitch disconnected layers together to complete a story.
export function projectTour(scope: Scope) {
  const usable = (file: string) => scope.matched.has(file) && roles.has(scope.roles.get(file) ?? "");
  const starts = scope.starts.filter(usable);
  const outgoing = new Map(starts.map(file => [file, (scope.outgoing.get(file) ?? [])
    .filter(link => usable(link.target) && link.source !== link.target)]));
  let best: string[] = [];
  let bestScore = -1;
  for (const start of starts) {
    const role = scope.roles.get(start);
    const initial = role === "Interface" ? 35 : role === "API" ? 20 : 0;
    const queue = [{ path: [start], score: initial }];
    const visited = new Set([start]);
    for (let i = 0; i < queue.length; i++) {
      const { path, score } = queue[i];
      const current = path[path.length - 1];
      const storage = scope.roles.get(current) === "Storage";
      const rank = score + (path.length > 1 ? 100 : 0) + (storage && path.length > 1 ? 25 : 0);
      if (rank > bestScore) {
        best = path;
        bestScore = rank;
      }
      if (path.length >= MAX_STOPS || storage) continue;
      for (const link of outgoing.get(current) ?? []) {
        if (visited.has(link.target)) continue;
        visited.add(link.target);
        const weight = link.http.length ? 16 : link.calls.length ? 5 : 1;
        queue.push({ path: [...path, link.target], score: score + weight });
      }
    }
  }
  return best.map((file, index) => {
    const role = scope.roles.get(file)!;
    const previous = best[index - 1];
    const via = outgoing.get(previous)?.find(link => link.target === file);
    const request = via?.http[0];
    const call = via?.calls[0];
    const connection = request
      ? request.method + " " + request.path + " · possible match"
      : call ? "Calls " + call.name + "()" : via ? "Imports code" : "";
    const evidence = request
      ? nameOf(previous) + " line " + request.line + " → handler line " + request.handlerLine
      : call ? nameOf(previous) + " line " + call.line : via ? "Imported by " + nameOf(previous) : "";
    const alternatives = (outgoing.get(file) ?? []).filter(link =>
      link.target !== best[index + 1] && !best.slice(0, index + 1).includes(link.target));
    const next = outgoing.get(file)?.find(link => link.target === best[index + 1]);
    return { file, role, connection, evidence, description: describe(role, next), alternatives: alternatives.length };
  });
}
