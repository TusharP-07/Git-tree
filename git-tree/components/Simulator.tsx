import { useMemo, useState } from "react";
import { ArrowDown, FlaskConical } from "lucide-react";
import { endpointName, simulate, type Scan, type Scenario, type Reach } from "@/lib/simulation";

const control = "min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-[#18223a]";
const muted = "text-xs leading-relaxed text-slate-600 dark:text-slate-300";
const card = "rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#151e33]";

type Props = {
  scan: Scan;
  file: string;
  onSelect: (file: string) => void;
  onFile: (file: string) => void;
  onRequirements: (name: string, files: string[]) => void;
};

export default function Simulator({ scan, file, onSelect, onFile, onRequirements }: Props) {
  const [mode, setMode] = useState<Scenario>("edit");
  const [route, setRoute] = useState("");
  const [focus, setFocus] = useState("");
  const files = [...scan.profiles.keys()].sort();
  const endpoints = [...(scan.endpoints.get(file) ?? [])];
  const scenario = mode === "endpoint" && !endpoints.length ? "edit" : mode;
  const endpoint = endpoints.includes(route) ? route : endpoints[0];
  const result = useMemo(() => simulate(scan, file, scenario, endpoint), [scan, file, scenario, endpoint]);
  if (!file) return <p className={card}>No scanned files to simulate.</p>;
  const groups: [string, Reach[]][] = [
    [scenario === "remove" ? "Imports to repair" : "Direct importers", result.direct],
    ["Indirect importers", result.indirect],
    ["Possible API paths", result.possible],
  ];
  const candidates = groups.flatMap(([,items]) => items);
  const picked = candidates.find(item => item.file === focus) ?? candidates[0];
  const advice = scenario === "remove" ? "Update direct imports before removing this file. Retest callers that depend on those imports."
    : scenario === "endpoint" ? "Check clients for this method and route, then retest the callers above them. Route matches are inferred."
    : "Check the direct importers first. A change inside this file may leave its callers unaffected.";
  return (
    <section aria-label="Change simulator" className="min-h-0 flex-1 space-y-3 overflow-auto">
      <div className={card}>
        <h3 className="flex items-center gap-2 font-semibold"><FlaskConical size={18} /> What if I change this file?</h3>
        <p className={muted}>Uses the full dependency scan for this revision. No files are changed.</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <label className="min-w-0 flex-auto text-xs font-medium">File
            <select className={control + " mt-1 block w-full"} value={file} onChange={e => {
              onSelect(e.target.value); setRoute(""); setFocus(""); setMode("edit");
            }}>{files.map(f => <option key={f}>{f}</option>)}</select>
          </label>
          <label className="min-w-0 text-xs font-medium">Change
            <select className={control + " mt-1 block"} value={scenario} onChange={e => {
              setMode(e.target.value as Scenario); setFocus("");
            }}>
              <option value="edit">Edit code</option>
              <option value="remove">Remove file</option>
              <option value="endpoint" disabled={!endpoints.length}>Change API contract</option>
            </select>
          </label>
          {scenario === "endpoint" && <label className="min-w-0 text-xs font-medium">Endpoint
            <select className={control + " mt-1 block"} value={endpoint} onChange={e => {
              setRoute(e.target.value); setFocus("");
            }}>{endpoints.map(r => <option key={r}>{r}</option>)}</select>
          </label>}
        </div>
        <p role="status" className="mt-4 text-sm font-medium">
          {candidates.length ? candidates.length + (candidates.length === 1 ? " caller to review. " : " callers to review. ") + advice
            : "No callers found in the scan. Unscanned files or external clients may still depend on this file."}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span>Features to check</span>
          {result.features.length ? result.features.map(name => <span key={name} className="rounded-full bg-indigo-100 px-3 py-1 text-indigo-800 dark:bg-indigo-400/15 dark:text-indigo-200">{name}</span>) : " · none identified"}
          <button className="ml-auto rounded-lg bg-indigo-600 px-3 py-2 font-semibold text-white hover:bg-indigo-500"
            onClick={() => onRequirements("Potentially affected", result.paths)}>Check related requirements</button>
        </div>
      </div>
      {picked && <div className="grid items-start gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className={card}>
          <h4 className="font-semibold">Where to test</h4>
          {groups.map(([title,items]) => items.length > 0 && <div className="mt-4" key={title}>
            <p className={muted}>{title} · {items.length}</p>
            {items.map(item => <button key={item.file} aria-pressed={item.file===picked.file}
              className={"mt-1 block w-full break-all rounded-lg border px-3 py-2 text-left text-xs " +
                (item.file===picked.file ? "border-indigo-400 bg-indigo-500/10" : "border-transparent hover:border-slate-400")}
              onClick={() => setFocus(item.file)}>{item.file}</button>)}
          </div>)}
        </div>
        <div className={card + " md:sticky md:top-0 md:max-h-[55vh] md:overflow-auto"}>
          <h4 className="font-semibold">Why this file?</h4>
          <p className={muted}>Follow the arrows from the caller to the file you selected.</p>
          <ol className="mt-3 text-center">
            {picked.path.map((path,i) => {
              const edge = scan.outgoing.get(picked.path[i-1])?.find(link => link.target===path);
              const api = scenario==="endpoint" && path===file ? endpoint
                : edge && !edge.imported && edge.http.length ? endpointName(edge.http[0]) : null;
              return <li key={path}>
                {edge && <div className="flex flex-col items-center py-1 text-xs">
                  <span className={"break-all rounded-full border px-3 py-1 " + (api ? "border-dashed border-amber-500" : "border-sky-500")}>
                    {api ? "Possible " + api : edge.calls[0] ? "Calls " + edge.calls[0].name + "()" : "Imports"}
                  </span><ArrowDown size={16} />
                </div>}
                <button onClick={() => onFile(path)} className={"max-w-full break-all rounded-2xl border border-white/20 px-5 py-3 text-sm font-medium text-white hover:underline " +
                  (path===file ? scenario==="remove" ? "bg-[#623038]" : "bg-[#392a58]" : "bg-[#1e314c]")}>{path}</button>
              </li>;
            })}
          </ol>
        </div>
      </div>}
    </section>
  );
}
