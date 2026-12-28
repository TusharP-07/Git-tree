import { useMemo, useState } from "react";
import type { Decision } from "@/lib/behavior";
import type { Entry } from "@/lib/explorer";
import type { Connection } from "@/lib/featureMap";
import { fileImpact } from "@/lib/fileImpact";

const pill = "rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:border-indigo-400 dark:border-white/20";
export type Check = Decision & { file: string };

export function DecisionMap({ checks, onFile }: { checks: Check[]; onFile: (path: string) => void }) {
  const [index, setIndex] = useState(0);
  const item = checks[index] ?? checks[0];
  if (!item) return <p className="p-4">No supported checks found in these files.</p>;
  return <section className="h-full overflow-y-auto bg-white px-3 py-5 dark:bg-[#11172a]" aria-label="Decision diagram">
    <div className="mx-auto flex max-w-xl flex-col items-center text-center">
      <label className="w-full text-xs font-semibold">Check in the selected files
        <select className={pill + " mt-2 w-full bg-white dark:bg-[#18223a]"} value={index}
          onChange={e => setIndex(Number(e.target.value))}>
          {checks.map((c,i) => <option key={i} value={i}>{c.file} · line {c.line} · {c.question}</option>)}
        </select>
      </label>
      <button className="mt-6 max-w-full break-all rounded-2xl bg-[#252642] px-6 py-3 font-semibold text-white hover:underline"
        onClick={() => onFile(item.file)}>{item.file} · line {item.line}</button>
      <div aria-hidden className="h-7 border-l border-slate-400" />
      <div className="rounded-2xl border border-dashed border-sky-600 bg-[#03111c] px-6 py-4 font-semibold text-sky-200">{item.question}</div>
      <div aria-hidden className="h-5 border-l border-slate-400" />
      <div aria-hidden className="h-5 w-1/2 rounded-t-xl border-x border-t border-slate-400" />
      <div className="grid w-full grid-cols-2">
        {[item.yes, item.no].map((result, i) =>
          <div key={i} className="flex flex-col items-center px-1">
            <span className="rounded-full border border-sky-800 bg-[#03111c] px-4 py-1 text-sky-200">{i ? "No" : "Yes"}</span>
            <span aria-hidden className="text-xl text-slate-500 dark:text-slate-300">↓</span>
            <strong className={"rounded-2xl px-4 py-3 text-white " + (/^(Throw|Return HTTP [45])/.test(result) ? "bg-[#512628]" : "bg-[#1e3139]")}>{result}</strong>
          </div>)}
      </div>
      <p className="mt-6 text-xs text-slate-600 dark:text-slate-300">Each diagram shows one condition and its first branch actions. Names suggest the meaning. The check may run in a different function from the selected request.</p>
    </div>
  </section>;
}

export function Impact({ path, files, links, onFile }: {
  path: string; files: Entry[]; links: Connection[]; onFile: (path: string) => void;
}) {
  const result = useMemo(() => fileImpact(path, files, links), [path, files, links]);
  const groups = [
    ["Files importing this file", result.direct],
    ["Second-level importers", result.indirect],
    ["Possible API callers", result.possible],
  ] as const;
  return <section className="my-3 space-y-2 rounded-xl bg-slate-100 p-3 text-xs dark:bg-white/5">
    <h4 className="text-sm font-semibold">What could change?</h4>
    {result.features.length > 0 && <p>Related features · {result.features.join(", ")}</p>}
    {!groups.some(([,paths]) => paths.length) && <p>No callers found in the scanned files.</p>}
    {groups.map(([label,paths]) => paths.length > 0 && <details key={label}>
      <summary className="cursor-pointer font-medium">{label} · {paths.length}</summary>
      {paths.map(file => <button className="block break-all py-1 text-left underline" key={file} onClick={() => onFile(file)}>{file}</button>)}
    </details>)}
    <p>Uses up to two import hops across the scan. Actual impact depends on the change.</p>
  </section>;
}
