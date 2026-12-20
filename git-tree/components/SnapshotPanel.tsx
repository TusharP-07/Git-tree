"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Layers3, Search, X } from "lucide-react";
import type { SnapshotOverview } from "@/types/repository";

export default function SnapshotPanel({ owner, repo, revision }: { owner: string; repo: string; revision?: string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<SnapshotOverview>();
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(100);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || !revision || data) return;
    const controller = new AbortController();
    async function load() {
      setError("");
      try {
        const query = new URLSearchParams({ owner, repo, ref: revision! });
        const result = await fetch(`/api/snapshot?${query}`, { signal: controller.signal, cache: "no-store" });
        const body = await result.json();
        if (!result.ok) throw new Error(body.error || "Could not analyze snapshot");
        if (!controller.signal.aborted) setData(body);
      } catch (caught) {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Could not analyze snapshot");
      }
    }
    void load();
    return () => controller.abort();
  }, [open, owner, repo, revision, data, retry]);
  const filtered = data?.declarations.filter(item => `${item.name} ${item.version} ${item.source} ${item.ecosystem}`.toLowerCase().includes(search.toLowerCase())) ?? [];
  const partial = data && (data.treeTruncated || data.manifests.skipped > 0 || data.manifests.failed > 0 || data.manifests.limited > 0);
  return (
    <>
      <button type="button" disabled={!revision} aria-expanded={open} onClick={() => setOpen(value => !value)}
        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#121a2e] dark:text-slate-200">
        <Layers3 size={16} className="text-indigo-500" />Tech stack
      </button>
      {open && createPortal(<aside aria-label="Technology inventory" onKeyDown={event => { if (event.key === "Escape") setOpen(false); }}
        className="fixed bottom-3 right-3 top-3 z-[110] flex w-[min(29rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-800 shadow-2xl dark:border-white/10 dark:bg-[#121a2e] dark:text-slate-100">
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 p-5 dark:border-white/10">
          <div><h2 className="text-lg font-semibold">Technology stack</h2><p className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">Commit {revision?.slice(0, 7)}</p></div>
          <button type="button" aria-label="Close technology panel" onClick={() => setOpen(false)} className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"><X size={20} /></button>
        </header>
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {!data && !error && <p role="status" className="text-sm text-slate-500">Analyzing manifests…</p>}
          {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error} <button type="button" onClick={() => setRetry(value => value + 1)} className="underline">Retry</button></p>}
          {data && <>
            <div className="grid grid-cols-3 gap-2 text-center">
              {[[data.files, "Files"], [data.directories, "Directories"], [data.declarations.length, "Declarations"]].map(([value, label]) => <div key={label} className="rounded-xl border border-slate-200 p-3 dark:border-white/10"><p className="text-xl font-semibold tabular-nums">{value}</p><p className="text-xs text-slate-500 dark:text-slate-400">{label}</p></div>)}
            </div>
            <section>
              <h3 className="mb-2 text-sm font-semibold">Languages by file count</h3>
              {data.languages.length === 0 ? <p className="text-xs text-slate-500">No recognized source extensions.</p> : data.languages.slice(0, 8).map(item =>
                <div key={item.name} className="mb-2"><div className="mb-1 flex justify-between text-xs"><span>{item.name}</span><span className="tabular-nums text-slate-500">{item.files}</span></div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-white/10"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${item.files / data.languages[0].files * 100}%` }} /></div></div>)}
            </section>
            <section>
              <h3 className="mb-1 text-sm font-semibold">Declared dependencies</h3>
              <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">{data.manifests.analyzed} of {data.manifests.total} supported manifests read. Declared versions are not installed versions.</p>
              {partial && <p role="status" className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">Partial inventory: {data.manifests.skipped} skipped, {data.manifests.failed} failed, {data.manifests.limited} partially parsed{data.treeTruncated ? "; GitHub returned a partial tree" : ""}.</p>}
              <label className="mb-2 flex items-center gap-2 rounded-lg border border-slate-200 p-2 dark:border-white/10"><Search size={16} className="text-slate-500" /><input aria-label="Filter dependencies" value={search} onChange={event => { setSearch(event.target.value); setVisibleCount(100); }} placeholder="Filter dependencies" className="w-full bg-transparent text-sm outline-none" /></label>
              {filtered.length === 0 && <p className="text-xs text-slate-500">{search ? "No matching dependencies." : "No declarations found in supported manifests."}</p>}
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-white/5">
                {filtered.slice(0, visibleCount).map((item, index) => <li key={`${item.source}:${item.name}:${item.scope}:${index}`} className="py-2"><div className="flex items-baseline justify-between gap-2"><span className="break-all text-sm font-medium">{item.name}</span><span className="break-all text-right font-mono text-xs text-indigo-600 dark:text-indigo-300">{item.version}</span></div><p className="break-all text-xs text-slate-500 dark:text-slate-400">{item.ecosystem} · {item.scope} · {item.source}</p></li>)}
              </ul>
              {filtered.length > visibleCount && <button type="button" onClick={() => setVisibleCount(count => count + 100)} className="mt-2 text-xs font-semibold text-indigo-600 dark:text-indigo-300">Show more ({filtered.length - visibleCount} remaining)</button>}
            </section>
            <section><h3 className="mb-2 text-sm font-semibold">Configuration evidence</h3>
              {data.configurations.length === 0 && <p className="text-xs text-slate-500">No recognized configuration files found.</p>}
              <ul className="space-y-2">{data.configurations.map(item => <li key={item.source} className="text-xs"><span className="block font-medium">{item.name}</span><span className="break-all text-slate-500">{item.source}</span></li>)}</ul>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Up to 100 configuration files. These indicate possible tooling, not confirmed runtime use.</p>
            </section>
          </>}
        </div>
      </aside>, document.body)}
    </>
  );
}
