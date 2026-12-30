"use client";

import { useEffect, useMemo, useState } from "react";
import { useSession, signIn } from "next-auth/react";
import { ArrowUpRight, BookOpen, LocateFixed, X } from "lucide-react";
import { outline, type Feature, type Overview } from "@/lib/projectOverview";

type Props = {
  owner: string; repo: string; revision: string; paths: string[];
  open: boolean; active: Feature | null; onFocus: (feature: Feature | null) => void;
  onClose: () => void; onFile: (path: string) => void;
};
type Result = { overview: Overview; ai: boolean; documented?: boolean };

export default function ProjectOverview({ owner, repo, revision, paths, open, active, onFocus, onFile, onClose }: Props) {
  const { data: session } = useSession();
  const [generating, setGenerating] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<Result | null>();
  const [attempt, retry] = useState(0);
  const local = useMemo(() => outline(paths), [paths]);
  const available = useMemo(() => new Set(paths), [paths]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 28000);
    let stale = false;
    fetch("/api/overview", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner, repo, ref: revision }), signal: controller.signal,
    }).then(async response => response.ok ? response.json() : null)
      .then(data => { if (!stale) setResult(data); })
      .catch(() => { if (!stale) setResult(null); })
      .finally(() => clearTimeout(timer));
    return () => { stale = true; clearTimeout(timer); controller.abort(); };
  }, [owner, repo, revision, attempt]);

  async function generate() {
    if (generating) return;
    setGenerating(true);
    setMessage("");
    try {
      const response = await fetch("/api/overview", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ owner, repo, ref: revision, consent: true }),
        signal: AbortSignal.timeout(45000),
      });
      const data = await response.json();
      if (response.ok && data.ai) {
        setResult(data);
        onFocus(null);
      } else {
        setMessage(data.error || "AI unavailable. Showing repository notes instead.");
      }
    } catch { setMessage("Could not finish the overview. Try again."); }
    finally { setGenerating(false); }
  }

  if (!open) return null;
  const summary = result?.overview ?? local;
  const features = summary.features.map(f => ({ ...f, paths: f.paths.filter(p => available.has(p)) })).filter(f => f.paths.length);
  const file = (path: string) => (
    <button key={path} onClick={() => onFile(path)} className="flex w-full items-center justify-between gap-2 rounded-md py-1.5 text-left font-mono text-xs text-indigo-700 hover:underline dark:text-indigo-300">
      <span className="break-all">{path}</span><ArrowUpRight className="shrink-0" size={14}/>
    </button>
  );
  return (
    <aside aria-label="Project overview" className="flex max-h-[41dvh] min-h-0 shrink-0 flex-col rounded-2xl border border-slate-200 bg-white text-sm text-slate-900 shadow-sm lg:max-h-none lg:w-[clamp(320px,28vw,414px)] dark:border-white/10 dark:bg-[#11172a] dark:text-slate-100">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2 dark:border-white/10">
        <BookOpen size={17} className="text-indigo-500"/><h2 className="font-semibold">Project overview</h2>
        <button aria-label="Close overview" onClick={onClose} className="ml-auto rounded-md p-2 hover:bg-slate-100 dark:hover:bg-white/10"><X size={17}/></button>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-5 [scrollbar-width:thin]">
        <div role="status" className="text-xs text-slate-500 dark:text-slate-400">
          {result === undefined ? "Reading repository…" : result?.ai ? "AI summary" : result?.documented ? "Repository notes · No AI" : "File names only"}
          {" · "}{revision.slice(0,7)}
          {result === null && <button className="ml-2 underline" onClick={() => {onFocus(null); setResult(undefined); retry(n => n+1);}}>Retry public lookup</button>}
        </div>
        <h3 className="mt-2 break-all text-xl font-semibold">{repo}</h3>
        <p className="mt-2 text-sm leading-6 break-words text-slate-600 dark:text-slate-300">{summary.purpose}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">{summary.stack.map(name => <span key={name} className="rounded-md bg-slate-100 px-2 py-1 text-xs dark:bg-white/10">{name}</span>)}</div>
        {result !== undefined && !result?.ai && <div className="mt-4 text-xs leading-5 text-slate-500 dark:text-slate-400">
          {session?.user ? <>
            <p>Generate an explanation with OpenAI using public README excerpts, file names, stack and entry point samples for this revision.</p>
            <button type="button" disabled={generating} onClick={generate} className="mt-2 rounded-lg bg-indigo-600 px-3 py-2 font-medium text-white hover:bg-indigo-500 disabled:opacity-60">{generating ? "Generating…" : "Generate AI overview"}</button>
          </> : <button className="underline" onClick={() => signIn("github")}>Sign in with GitHub for an AI overview</button>}
          {message && <p role="status" className="mt-2">{message}</p>}
        </div>}
        {summary.steps.length > 0 && <><h3 className="mt-5 font-semibold">{result?.ai ? "How it works" : "How to explore it"}</h3>
          <ol className="mt-2 list-decimal space-y-2 pl-5 leading-5 break-words text-slate-600 marker:text-indigo-500 dark:text-slate-300">{summary.steps.map((step,i) => <li key={i}>{step}</li>)}</ol></>}
        {features.length > 0 && <><h3 className="mt-5 font-semibold">{result?.ai ? "Key features" : "Likely features from filenames"}</h3>
          <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">Select a feature to isolate its files in the tree.</p>
          {features.map((feature,i) => {
            const selected = active?.name === feature.name && active.paths.join("/") === feature.paths.join("/");
            return <div key={i} className="border-t border-slate-200 dark:border-white/10">
              <button aria-pressed={selected} onClick={() => onFocus(selected ? null : feature)}
                className="flex w-full items-start gap-2 rounded-md px-1 py-3 text-left hover:bg-indigo-500/5 aria-pressed:bg-emerald-500/10">
                <LocateFixed size={16} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"/>
                <span className="min-w-0 break-words"><strong className="font-medium">{feature.name}</strong><span className="mt-0.5 block text-xs leading-5 text-slate-500 dark:text-slate-400">{feature.detail}</span></span>
              </button>{selected && feature.paths.map(file)}
            </div>;
          })}</>}
        <h3 className="mt-5 font-semibold">Where to start</h3>
        {summary.start.filter(path => available.has(path)).map(file)}
        {!paths.length && <p>No files are visible at this revision.</p>}
      </div>
    </aside>
  );
}
