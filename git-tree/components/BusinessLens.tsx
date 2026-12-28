"use client";

import { useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { ListChecks, X, Search } from "lucide-react";
import { forFeature, mapBusinessRequirements, businessNeighborhood } from "@/lib/businessDependencies";
import { draftKey, readDraft } from "@/lib/contextDraft";
import { validateDocuments, type ContextDocument } from "@/lib/projectContext";

export type BusinessFocus = ReturnType<typeof businessNeighborhood>;
type Props = { feature?: { name: string; paths: string[] }; owner: string; repo: string; paths: string[]; edges: { source: string; target: string }[]; onFocus: (focus: BusinessFocus | null) => void; onClose: () => void; onFile: (path: string) => void };

export default function BusinessLens({ feature, owner, repo, paths, edges, onFocus, onClose, onFile }: Props) {
  const { data } = useSession();
  const signedIn = Boolean(data?.user?.id);
  const [documents, setDocuments] = useState<ContextDocument[]>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string>();
  const [count, setCount] = useState(20);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setError("");
      setDocuments(undefined);
      try {
        if (!signedIn) {
          const draft = readDraft(draftKey(owner, repo));
          setDocuments(validateDocuments(draft ? [...draft.documents, ...(draft.notes.trim() ? [{ path: "Written notes.txt", text: draft.notes }] : [])] : []));
          return;
        }
        const r = await fetch("/api/context?" + new URLSearchParams({ owner, repo }), { signal: controller.signal, cache: "no-store" });
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || "Could not load project context");
        if (!controller.signal.aborted) setDocuments(validateDocuments(body.documents));
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load context"); }
    }
    void load();
    return () => controller.abort();
  }, [owner, repo, signedIn, retry]);
  const mapping = useMemo(() => {
    if (!documents) return;
    const all = mapBusinessRequirements(documents, paths);
    return feature ? forFeature(all, feature.paths) : all;
  }, [documents, paths, feature]);
  const list = useMemo(() => mapping?.requirements.filter(r => `${r.id ?? ""} ${r.text} ${r.path}`.toLowerCase().includes(query.toLowerCase())) ?? [], [mapping, query]);
  const current = mapping?.requirements.find(r => r.key === selected);
  return <aside aria-label="Business requirements" className="flex max-h-[38vh] shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-800 dark:border-white/10 dark:bg-[#121a2e] dark:text-slate-100 lg:max-h-none lg:w-[22rem]">
    <header className="flex items-start justify-between gap-2 border-b border-slate-200 p-4 dark:border-white/10">
      <div><h2 className="flex items-center gap-2 text-sm font-semibold"><ListChecks size={18} className="text-indigo-500" />{feature ? feature.name + ' requirements' : 'Business requirements'}</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{signedIn ? "Saved context · all revisions" : "Local tab draft · not uploaded"}</p></div>
      <button type="button" onClick={onClose} aria-label="Close business requirements" className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"><X size={18} /></button>
    </header>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
      {!documents && !error && <p role="status" className="text-sm text-slate-500">Loading project context…</p>}
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error} <button onClick={() => { setSelected(undefined); onFocus(null); setRetry(v => v + 1); }} className="underline">Retry</button></p>}
      {mapping && <>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-slate-100 p-3 dark:bg-white/5"><p className="text-lg font-semibold tabular-nums">{mapping.requirements.length}</p><p className="text-xs text-slate-500 dark:text-slate-400">{feature ? 'Candidate requirements' : 'Requirements reviewed'}</p></div>
          <div className="rounded-xl bg-emerald-50 p-3 dark:bg-emerald-400/10"><p className="text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{mapping.requirements.filter(r => r.matches.length).length}</p><p className="text-xs text-slate-500 dark:text-slate-400">With candidate files</p></div>
        </div>
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">File-name suggestions are not proof of implementation. Select a requirement to see candidate files and one-hop detected imports. {mapping.truncated && `Source requirements were sampled before filtering.`}</p>
        {!mapping.requirements.length && <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500 dark:border-white/15">Add {signedIn ? "and save " : ""}requirements in Project context first. Use wording like “must” or a requirement ID.</p>}
        {mapping.requirements.length > 0 && <>
          <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-2 dark:border-white/15"><Search size={14} className="text-slate-400" /><input aria-label="Search requirements" value={query} onChange={e => { setQuery(e.target.value); setCount(20); }} placeholder="Search requirements" className="min-w-0 flex-1 bg-transparent py-2 text-xs outline-none" /></label>
          {current && <button type="button" onClick={() => { setSelected(undefined); onFocus(null); }} className="w-full rounded-lg border border-indigo-300 px-3 py-2 text-xs font-semibold text-indigo-700 dark:border-indigo-400/40 dark:text-indigo-300">Show entire dependency graph</button>}
          <ul className="space-y-2">
            {list.slice(0, count).map(r => <li key={r.key} className={`overflow-hidden rounded-xl border ${selected === r.key ? "border-indigo-500 bg-indigo-50/50 dark:bg-indigo-500/10" : "border-slate-200 dark:border-white/10"}`}>
              <button type="button" aria-pressed={selected === r.key} onClick={() => { setSelected(r.key); onFocus(businessNeighborhood(r.matches, edges)); }} className="w-full p-3 text-left hover:bg-slate-100 dark:hover:bg-white/5">
                <div className="flex items-center justify-between gap-2 text-[11px]"><span className="font-semibold text-indigo-600 dark:text-indigo-300">{r.id ?? `Line ${r.line}`}</span><span className={r.matches.length ? "text-emerald-700 dark:text-emerald-300" : "text-slate-500"}>{r.matches.length ? `${r.matches.length} candidates` : "No candidate"}</span></div>
                <p className="mt-1 break-words text-xs leading-relaxed">{r.text.slice(0, 400)}{r.text.length > 400 ? "…" : ""}</p><p className="mt-1 truncate text-[10px] text-slate-500" title={r.path}>{r.path} · line {r.line}</p>
              </button>
              {selected === r.key && <div className="space-y-1 border-t border-indigo-200/70 p-2 dark:border-indigo-400/25">{r.matches.map(m => <button key={m.path} type="button" onClick={() => onFile(m.path)} className="block w-full rounded-md bg-white px-2 py-2 text-left text-xs hover:bg-indigo-100 dark:bg-slate-900 dark:hover:bg-indigo-500/15"><span className="block break-all font-medium">{m.path}</span><span className="text-[10px] text-slate-500 dark:text-slate-400">{m.reason}{m.terms.length ? `: ${m.terms.join(", ")}` : ""}</span></button>)}{!r.matches.length && <p className="p-2 text-xs text-slate-500">No candidate found among the analyzed file names. This does not mean the requirement is missing.</p>}</div>}
            </li>)}
          </ul>
          {list.length > count && <button type="button" onClick={() => setCount(n => n + 20)} className="w-full rounded-lg py-2 text-xs font-semibold text-indigo-600 dark:text-indigo-300">Load more requirements</button>}
          {!list.length && <p className="text-xs text-slate-500">{feature ? 'No related requirements found in this sample. Check Project context or open the full Business view.' : 'No matching requirements.'}</p>}
        </>}
      </>}
    </div>
  </aside>;
}
