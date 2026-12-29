import { useMemo } from "react";
import { ArrowRight, Repeat2, Network, Share2 } from "lucide-react";
import { architectureInsights } from "@/lib/architectureInsights";
import type { Scan } from "@/lib/simulation";

type Props = { scan: Scan; onSimulate: (file: string) => void; onFile: (file: string) => void };
const count = (n: number, noun: string) => n + " " + noun + (n === 1 ? "" : "s");
const card = "space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#151e33]";
const muted = "text-xs leading-relaxed text-slate-600 dark:text-slate-300";
const action = "shrink-0 rounded-lg border border-indigo-400/50 px-3 py-1.5 text-xs font-semibold hover:bg-indigo-500/10";

export default function ArchitectureInsights({ scan, onSimulate, onFile }: Props) {
  const stats = useMemo(() => architectureInsights(scan), [scan]);
  return (
    <section aria-label="Architecture insights" className="h-full space-y-3 overflow-auto p-3 sm:p-5">
      <p className={muted}>
        {count(stats.files, "file")} · {count(stats.imports, "import link")} across this scan. Possible API matches are excluded.
        Missing files and dynamic imports can hide connections.
      </p>
      <div className={card}>
        <h4 className="flex items-center gap-2 font-semibold">
          <Repeat2 className="text-amber-500" size={18} /> Circular imports · {count(stats.cycles.length, "group")}
        </h4>
        {!stats.cycles.length ? <p className={muted}>No circular imports found in the scanned files.</p> : <>
          <p className={muted}>Each arrow means “imports”. A loop can make initialization order matter.
            Check whether shared code can move into an independent file. Each group shows one example.</p>
          {stats.cycles.map(({ members, example }) => (
            <div key={members[0]} className="border-t border-slate-200 pt-3 dark:border-white/10">
              <div className="flex flex-wrap items-center gap-2">
                {example.map((path,i) => (
                  <div key={i} className="flex min-w-0 max-w-full items-center gap-2">
                    {i > 0 && <ArrowRight size={16} className="shrink-0 text-slate-500" />}
                    <button onClick={() => onFile(path)}
                      className={"break-all rounded-xl border px-3 py-2 text-left text-xs font-medium " +
                        (path === example[0] ? "border-amber-500/70 bg-amber-500/10" : "border-sky-500/50 bg-sky-500/10")}>
                      {path}
                    </button>
                  </div>
                ))}
              </div>
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer">Inspect all {members.length} files in this group</summary>
                {members.map(path => <div key={path} className="mt-2 flex items-center justify-between gap-2">
                  <button className="break-all text-left underline" onClick={() => onFile(path)}>{path}</button>
                  <button className={action} onClick={() => onSimulate(path)}>Simulate change</button>
                </div>)}
              </details>
            </div>
          ))}
        </>}
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-2">
        {([true,false] as const).map(shared => {
          const rows = shared ? stats.shared : stats.coupled;
          const Icon = shared ? Share2 : Network;
          return <div key={String(shared)} className={card}>
            <h4 className="flex items-center gap-2 font-semibold">
              <Icon className={shared ? "text-emerald-500" : "text-indigo-400"} size={18}/>
              {shared ? "Shared dependencies" : "Connected modules"}
            </h4>
            <p className={muted}>{shared
              ? "At least two files import each module below. Longer bars mean more direct and indirect callers to retest."
              : "These files both use and supply code. Longer bars mean more distinct neighbors. Review how much work each module handles."}</p>
            {!rows.length && <p className={muted}>No matching modules in this scan.</p>}
            {rows.map(row => {
              const value = shared ? row.affected : row.neighbors;
              return <div key={row.file} className="space-y-2 border-t border-slate-200 pt-3 dark:border-white/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button className="break-all text-left text-xs font-semibold hover:underline" onClick={() => onFile(row.file)}>{row.file}</button>
                  <button className={action} onClick={() => onSimulate(row.file)}>Simulate change</button>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden>
                  <div className={shared ? "h-full bg-emerald-500" : "h-full bg-indigo-500"}
                    style={{width: (100 * value / Math.max(1,stats.files-1)) + "%"}} />
                </div>
                <p className={muted}>{shared ? count(value, "caller") + " in total" : count(value, "neighbor")} · {count(row.consumers.length, "direct importer")} · {count(row.dependencies.length, "import")}</p>
                {shared && row.features.length > 0 && <p className={muted}>Used by {row.features.join(", ")}</p>}
                <details className="text-xs">
                  <summary className="cursor-pointer">Show direct links</summary>
                  {row.consumers.map(path => <button key={path} onClick={() => onFile(path)} className="block break-all py-1 text-left hover:underline">Imported by {path}</button>)}
                  {row.dependencies.map(path => <button key={path} onClick={() => onFile(path)} className="block break-all py-1 text-left hover:underline">Imports {path}</button>)}
                </details>
              </div>;
            })}
          </div>;
        })}
      </div>
    </section>
  );
}
