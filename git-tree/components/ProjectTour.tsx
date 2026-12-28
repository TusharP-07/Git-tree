"use client";

import { useMemo } from "react";
import { ArrowDown, ArrowUpRight, GitFork, MapPin } from "lucide-react";
import { projectTour } from "@/lib/projectTour";
import type { Scope } from "@/lib/explorer";
import { roleNames } from "@/lib/diagrams";

const shapes: Record<string, string> = {
  Interface: "rounded-full bg-[#1e2a43]",
  API: "bg-[#302240] [clip-path:polygon(9%_0,91%_0,100%_50%,91%_100%,9%_100%,0_50%)]",
  Service: "rounded-full bg-[#1e3139]",
  Middleware: "rounded-xl bg-[#412323]",
  Logic: "rounded-xl bg-[#42291f]",
  Storage: "rounded-[50%/20%] bg-[#1f312a]",
};

type Props = {
  scope: Scope;
  name: string;
  onFile: (path: string) => void;
  onFlow: (path: string[]) => void;
};

export default function ProjectTour({ scope, name, onFile, onFlow }: Props) {
  const steps = useMemo(() => projectTour(scope), [scope]);
  const last = steps.at(-1);
  const paths = steps.map(step => step.file);
  return (
    <section aria-label="Project tour" className="bg-white p-3 sm:h-full sm:overflow-y-auto sm:p-6 dark:bg-[#11172a]">
      <div className="mx-auto max-w-3xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-white/10">
          <div>
            <h3 className="flex items-center gap-2 font-semibold">
              <MapPin size={17} className="text-indigo-500" />
              <span className="break-all">{name}</span>
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {steps.length > 1 ? "One possible path through the scanned files. Runtime order may vary."
                : "The scan found no connected path in this selection."}
            </p>
          </div>
          {steps.length > 1 && (
            <button className="flex items-center gap-2 rounded-lg border border-indigo-400/50 px-3 py-2 text-xs font-medium hover:underline"
              onClick={() => onFlow(paths)}>
              Open in Flow <ArrowUpRight size={14} />
            </button>
          )}
        </div>
        <ol className="mt-3">
          {steps.map((step, i) => (
            <li key={step.file}>
              {i > 0 && (
                <div className="grid items-center gap-2 py-2 text-center sm:grid-cols-[14rem_1fr] sm:gap-6 sm:text-left">
                  <div className="flex flex-col items-center">
                    <div className="h-3 border-l border-slate-400" />
                    <span className="max-w-full [overflow-wrap:anywhere] rounded-2xl border border-sky-800 bg-[#03111c] px-2 py-1 text-center text-xs font-medium text-sky-200">
                      {step.connection}
                    </span>
                    <ArrowDown size={17} className="text-slate-500 dark:text-slate-400" />
                  </div>
                  <span className="break-words text-xs text-slate-600 dark:text-slate-400">{step.evidence}</span>
                </div>
              )}
              <div className="grid items-center gap-3 sm:grid-cols-[14rem_1fr] sm:gap-6">
                <div className={"mx-auto w-52 border border-white/15 px-5 py-4 text-center font-semibold text-white " + shapes[step.role]}>
                  {i + 1} · {roleNames[step.role]}
                </div>
                <div className="min-w-0 break-words text-center sm:text-left">
                  <button className="break-all text-left text-sm font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
                    title="Open file details" onClick={() => onFile(step.file)}>{step.file}</button>
                  <p className="mt-1 text-sm leading-relaxed text-slate-700 dark:text-slate-200">{step.description}</p>
                  {step.alternatives > 0 && (
                    <button className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2 py-1 text-xs hover:underline dark:border-white/20"
                      onClick={() => onFlow(paths.slice(0, i + 1))}>
                      <GitFork size={14} /> Explore {step.alternatives} other {step.alternatives === 1 ? "link" : "links"}
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
        {last && <p className="mt-6 border-t border-slate-200 pt-3 text-xs text-slate-600 dark:border-white/10 dark:text-slate-400">
          {last.role === "Storage" ? "The example ends at a possible data access module."
            : last.alternatives ? "This short tour ends here. Open Flow to continue exploring."
            : "The scan found no further unvisited links here. Storage access remains unknown."}
        </p>}
      </div>
    </section>
  );
}
