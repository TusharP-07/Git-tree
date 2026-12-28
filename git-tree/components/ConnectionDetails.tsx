import type { Connection, Profile } from "@/lib/featureMap";

export function relationshipLabel(edge: Connection) {
  if (edge.http.length) return edge.http[0].method + " request";
  if (edge.calls.length) return edge.calls[0].name.slice(0, 24) + "()";
  return "Imports";
}

function explainRequest(method: string) {
  switch (method) {
    case "GET":
      return "The first file asks the server for information.";
    case "POST":
      return "The first file submits a request for the server to process.";
    case "DELETE":
      return "The first file asks the server to remove something.";
    case "PATCH":
    case "PUT":
      return "The first file asks the server to update a resource.";
    default:
      return "The first file sends a request to a server.";
  }
}

export function ConnectionDetails({
  edge,
  source,
  target,
  close,
}: {
  edge: Connection;
  source?: Profile;
  target?: Profile;
  close: () => void;
}) {
  const shared =
    source?.direct.filter((name) => target?.direct.includes(name) || target?.supports.includes(name)) ?? [];
  return (
    <section
      aria-label="Connection details"
      aria-live="polite"
      className="absolute bottom-4 left-4 z-20 max-h-[48%] w-[calc(100%-2rem)] max-w-md overflow-auto rounded-xl border border-indigo-400/30 bg-[#11172a] p-4 text-xs leading-5 text-slate-200 shadow-xl"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-indigo-200">Why are these connected?</h3>
        <button
          type="button"
          onClick={close}
          aria-label="Close connection details"
          className="rounded px-2 text-lg hover:bg-white/10"
        >
          ×
        </button>
      </div>
      {shared.length > 0 && <p className="mt-1 text-emerald-300">Suggested features · {shared.join(", ")}</p>}
      <p className="mt-2">
        {edge.http.length
          ? explainRequest(edge.http[0].method)
          : edge.calls.length
            ? "The first file uses a function provided by the second file."
            : "The first file references code, types or exports from the second file."}
      </p>
      <dl className="my-3 space-y-2 break-all">
        <div>
          <dt className="text-slate-400">From · {source?.role}</dt>
          <dd>{edge.source}</dd>
        </div>
        <div>
          <dt className="text-slate-400">To · {target?.role}</dt>
          <dd>{edge.target}</dd>
        </div>
      </dl>
      {edge.imported && (
        <div className="border-t border-white/10 pt-2">
          <strong>Detected in code</strong>
          {edge.calls.length ? (
            edge.calls.map((call, index) => (
              <p key={index}>
                Line {call.line} calls <code>{call.name}()</code> from this module.
              </p>
            ))
          ) : (
            <p>The first file imports or re-exports this module. No direct call was identified.</p>
          )}
        </div>
      )}
      {edge.http.length > 0 && (
        <div className="mt-2 border-t border-white/10 pt-2">
          <strong className="text-amber-200">Likely API connection</strong>
          {edge.http.map((request, index) => (
            <p key={index} className="break-words">
              Line {request.line} sends{" "}
              <code>
                {request.method} {request.path}
              </code>
              . A handler on line {request.handlerLine} matches the method and path.
            </p>
          ))}
          <p>Routing settings can change which server receives it.</p>
        </div>
      )}
      <p className="mt-2 text-slate-400">
        Based on scanned code. Up to four examples per kind. Actual execution and data values are unknown.
      </p>
    </section>
  );
}
