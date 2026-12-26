"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, GitCommitHorizontal, X } from "lucide-react";
import { isValidRevision } from "@/lib/validation";
import { getPopoverPosition } from "@/lib/popoverPosition";
import type { HistoryEntry, HistoryKind, HistoryPage } from "@/types/repository";

const kinds: { id: HistoryKind; label: string }[] = [
  { id: "commits", label: "Commits" }, { id: "branches", label: "Branches" },
  { id: "tags", label: "Tags" }, { id: "releases", label: "Releases" },
];

function HistoryList({ owner, repo, kind, onSelect }: { owner: string; repo: string; kind: HistoryKind; onSelect: (ref: string, label: string) => void }) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [page, setPage] = useState(1);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const query = new URLSearchParams({ owner, repo, kind, page: String(page) });
        const response = await fetch(`/api/history?${query}`, { signal: controller.signal, cache: "no-store" });
        const data = await response.json() as HistoryPage & { error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load history");
        if (controller.signal.aborted) return;
        setEntries(previous => page === 1 ? data.entries : [...previous, ...data.entries.filter(entry => !previous.some(item => item.id === entry.id))]);
        setNextPage(data.nextPage);
      } catch (caught) {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Could not load history");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [owner, repo, kind, page, retry]);
  return (
    <div className="min-h-24">
      {kind === "commits" && <p className="px-2 pb-2 text-xs text-slate-500 dark:text-slate-400">Commit history of the default branch. Search another revision below.</p>}
      <ul className="max-h-64 overflow-y-auto pr-1">
        {entries.map(entry => <li key={entry.id}>
          <button type="button" onClick={() => onSelect(entry.ref, kind === "commits" ? (entry.detail ?? entry.ref.slice(0, 7)) : entry.label)}
            className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/10">
            <GitCommitHorizontal size={16} className="mt-1 shrink-0 text-indigo-500" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{entry.label}</span>
              <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{entry.detail}{entry.date && !Number.isNaN(Date.parse(entry.date)) ? ` · ${new Date(entry.date).toLocaleDateString()}` : ""}</span>
            </span>
          </button>
        </li>)}
      </ul>
      {loading && <p role="status" className="p-3 text-sm text-slate-500">Loading {kind}…</p>}
      {!loading && !error && entries.length === 0 && <p className="p-3 text-sm text-slate-500">No {kind} found.</p>}
      {error && <div className="p-2 text-sm text-rose-600 dark:text-rose-300" role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)} className="underline">Retry</button></div>}
      {!loading && !error && nextPage !== null && <button type="button" onClick={() => setPage(nextPage)} className="w-full rounded-md p-2 text-xs font-semibold text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-white/5">Load more</button>}
    </div>
  );
}

export default function RevisionPicker({ owner, repo, label, onSelect }: { owner: string; repo: string; label: string; onSelect: (ref?: string, label?: string) => void }) {
  const manualId = useId();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<HistoryKind>("commits");
  const [manual, setManual] = useState("");
  const [error, setError] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<ReturnType<typeof getPopoverPosition>>();
  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) setPosition(getPopoverPosition(rect, window.innerWidth, window.innerHeight));
    };
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition);
    document.addEventListener("pointerdown", dismissOutside);
    menuRef.current?.focus();
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition);
      document.removeEventListener("pointerdown", dismissOutside);
    };
  }, [open]);
  const choose = (ref?: string, title?: string) => { setOpen(false); setError(""); onSelect(ref, title); };
  const close = () => { setOpen(false); triggerRef.current?.focus(); };
  return (
    <div className="relative" onKeyDown={event => { if (event.key === "Escape" && open) { event.stopPropagation(); close(); } }}>
      <button ref={triggerRef} type="button" aria-expanded={open} aria-haspopup="dialog" onClick={event => {
        if (open) { close(); return; }
        setPosition(getPopoverPosition(event.currentTarget.getBoundingClientRect(), window.innerWidth, window.innerHeight));
        setOpen(true);
      }} className="flex max-w-[min(13rem,100%)] items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#121a2e] dark:text-slate-200">
        <GitCommitHorizontal size={16} className="shrink-0 text-indigo-500" />
        <span className="truncate">{label}</span><ChevronDown size={14} className="shrink-0" />
      </button>
      {open && position && createPortal(<div ref={menuRef} role="dialog" aria-label="Repository history" tabIndex={-1} style={position} className="fixed z-[100] overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 text-slate-800 shadow-xl outline-none dark:border-white/10 dark:bg-[#121a2e] dark:text-slate-100">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-semibold">Repository history</h3>
          <button type="button" aria-label="Close revision picker" onClick={close} className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"><X size={18} /></button>
        </div>
        <div className="mb-3 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-white/5">
          {kinds.map(item => <button type="button" key={item.id} aria-pressed={kind === item.id} onClick={() => setKind(item.id)} className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium ${kind === item.id ? "bg-white text-indigo-600 shadow-sm dark:bg-[#25304a] dark:text-indigo-300" : "text-slate-500 dark:text-slate-300"}`}>{item.label}</button>)}
        </div>
        <HistoryList key={kind} owner={owner} repo={repo} kind={kind} onSelect={choose} />
        <form className="mt-3 border-t border-slate-200 pt-3 dark:border-white/10" onSubmit={event => {
          event.preventDefault();
          const ref = manual.trim();
          if (!isValidRevision(ref)) { setError("Enter a valid commit SHA, branch or tag."); return; }
          choose(ref, ref);
        }}>
          <label htmlFor={manualId} className="mb-1 block text-xs font-medium">Commit SHA, branch or tag</label>
          <div className="flex gap-2"><input id={manualId} value={manual} onChange={event => setManual(event.target.value)} placeholder="e.g. v1.0 or a commit SHA" className="min-w-0 flex-1 rounded-md border border-slate-200 bg-transparent px-2 py-2 text-sm dark:border-white/15" />
          <button type="submit" className="rounded-md bg-indigo-600 px-3 text-sm font-semibold text-white">View</button></div>
          {error && <p role="alert" className="mt-1 text-xs text-rose-500">{error}</p>}
        </form>
        <button type="button" onClick={() => choose(undefined, "Default branch")} className="mt-3 text-xs font-medium text-indigo-600 underline dark:text-indigo-300">Return to default branch</button>
      </div>, document.body)}
    </div>
  );
}
