"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { GitCompareArrows, ArrowLeftRight, X, Search } from "lucide-react";
import { useSession } from "next-auth/react";
import RevisionPicker from "./RevisionPicker";
import dynamic from "next/dynamic";
import { ChangeOverview, FolderComparison, ConnectionExamples, TechnologyExamples, ChangeHighlights } from "./ComparisonVisuals";
import { assertPinned, compareTrees, compareTechnology, compareDependencies, technologyPartial, dependencyPartial, countChanges, fileChangeExplanation, type ChangeEvidence, type ComparisonRow, type ComparisonStatus, type TreeStage, type DependencyStage } from "@/lib/compareRevisions";
import type { SnapshotOverview } from "@/types/repository";

const ImpactView = dynamic(() => import("./ImpactView"), { loading: () => <p role="status" className="p-4 text-sm">Opening impact analysis…</p> });

type Choice = { ref?: string; label: string };
type Pair<T> = { left: T; right: T };
type Result = Pair<TreeStage> & { labels: Pair<string> };
type Tab = "files" | "stack" | "dependencies" | "impact";
const styles: Record<ComparisonStatus, string> = { added: "text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-400/10", removed: "text-rose-700 bg-rose-50 dark:text-rose-300 dark:bg-rose-400/10", modified: "text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-400/10", unchanged: "text-slate-500 bg-slate-100 dark:bg-white/5", uncertain: "text-slate-600 bg-slate-100 dark:text-slate-300 dark:bg-white/10" };
const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#121a2e] dark:hover:bg-white/10";

function Details({ title, children }: { title: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#121a2e]"><button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)} className="flex w-full items-center justify-between gap-2 text-left text-sm font-semibold"><span>{title}</span><span className="text-xs text-indigo-600 dark:text-indigo-300">{expanded ? "Hide details" : "Show details"}</span></button>{expanded && <div className="mt-4">{children}</div>}</div>;
}

function DiffTable<T>({ rows, render, searchText, explain }: { rows: ComparisonRow<T>[]; render: (item: T) => ReactNode; searchText: (item: T) => string; explain?: (row: ComparisonRow<T>) => string }) {
  const [filter, setFilter] = useState<"changes" | "all" | ComparisonStatus>("changes");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(80);
  const counts = useMemo(() => countChanges(rows), [rows]);
  const filtered = useMemo(() => rows.filter(row => {
    if (filter === "changes" ? row.status === "unchanged" : filter !== "all" && row.status !== filter) return false;
    const q = search.trim().toLowerCase();
    return !q || [row.left, row.right].some(item => item !== undefined && searchText(item).toLowerCase().includes(q));
  }), [rows, filter, search, searchText]);
  return <div className="space-y-3">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {(["added", "removed", "modified", "unchanged", "uncertain"] as const).map(status => <button type="button" key={status} aria-pressed={filter === status} onClick={() => { setFilter(filter === status ? "changes" : status); setLimit(80); }} className={`rounded-xl border p-3 text-left ${styles[status]} ${filter === status ? "border-current" : "border-transparent"}`}><span className="block text-xl font-semibold tabular-nums">{counts[status]}</span><span className="text-xs capitalize">{status}</span></button>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => { setFilter("changes"); setLimit(80); }} aria-pressed={filter === "changes"} className={`${button} ${filter === "changes" ? "ring-1 ring-indigo-500" : ""}`}>Changes only</button>
      <button type="button" onClick={() => { setFilter("all"); setLimit(80); }} aria-pressed={filter === "all"} className={`${button} ${filter === "all" ? "ring-1 ring-indigo-500" : ""}`}>All entries</button>
      <label className="flex min-w-44 flex-1 items-center gap-2 rounded-lg border border-slate-200 px-3 dark:border-white/10"><Search size={15} className="text-slate-400" /><input aria-label="Search comparison" value={search} onChange={e => { setSearch(e.target.value); setLimit(80); }} placeholder="Search differences" className="w-full min-w-0 bg-transparent py-2 text-sm outline-none" /></label>
    </div>
    <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-white/10">
      <div className="grid grid-cols-2 divide-x divide-slate-200 bg-slate-100 text-xs font-semibold dark:divide-white/10 dark:bg-white/5"><div className="p-3">Before</div><div className="p-3">After</div></div>
      {filtered.slice(0, limit).map(row => <div key={row.key} className="border-t border-slate-200 dark:border-white/10">{explain && <p className="bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-white/[0.03] dark:text-slate-300">{explain(row)}</p>}<div className="grid grid-cols-2 divide-x divide-slate-200 dark:divide-white/10">
        {(["left", "right"] as const).map(side => <div key={side} className={`min-w-0 p-3 text-xs ${row[side] === undefined ? "bg-slate-50 dark:bg-white/[0.02]" : ""}`}><span className={`mb-2 inline-block rounded px-2 py-0.5 text-[10px] font-semibold capitalize ${styles[row.status]}`}>{row.status}</span>{row[side] !== undefined ? render(row[side]) : <p className="text-slate-400">{row.status === "uncertain" ? "Not observed" : "Not present"}</p>}</div>)}
      </div></div>)}
      {!filtered.length && <p className="p-8 text-center text-sm text-slate-500">No matching differences.</p>}
    </div>
    {filtered.length > limit && <button type="button" className={`${button} w-full`} onClick={() => setLimit(v => v + 80)}>Show more ({Math.min(limit, filtered.length)} of {filtered.length})</button>}
  </div>;
}

const fileSearch = (item: { path: string }) => item.path;
const techSearch = (item: { name: string; source: string; version: string; scope: string; ecosystem: string }) => `${item.name} ${item.source} ${item.version} ${item.scope} ${item.ecosystem}`;
const edgeSearch = (item: { source: string; target: string }) => `${item.source} ${item.target}`;

async function fetchStage<T>(kind: string, owner: string, repo: string, ref: string | undefined, signal: AbortSignal): Promise<T> {
  const q = new URLSearchParams({ owner, repo });
  if (ref) q.set("ref", ref);
  const response = await fetch(`/api/${kind}?${q}`, { cache: "no-store", signal: AbortSignal.any([signal,AbortSignal.timeout(25000)]) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Could not load ${kind}`);
  return data;
}

async function fetchPair<T>(kind: string, owner: string, repo: string, before: string, after: string, signal: AbortSignal): Promise<T> {
  const q = new URLSearchParams({ owner, repo, before, after, kind });
  const response = await fetch(`/api/compare?${q}`, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(65_000)]) });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `Could not load ${kind} (${response.status}). Please retry.`);
  }
  return response.json();
}

export default function RevisionComparison({ owner, repo, revision, after }: { after?: string; owner: string; repo: string; revision?: string }) {
  const [open, setOpen] = useState(Boolean(revision && after));
  return <><button type="button" disabled={!revision} onClick={() => setOpen(true)} className={`${button} flex items-center gap-2`}><GitCompareArrows size={16} className="text-indigo-500" /> Compare stages</button>{open && createPortal(<ComparisonWorkspace after={after} owner={owner} repo={repo} revision={revision!} onClose={() => setOpen(false)} />, document.body)}</>;
}

function ComparisonWorkspace({ owner, repo, revision, after, onClose }: { after?: string; owner: string; repo: string; revision: string; onClose: () => void }) {
  const { status } = useSession();
  const [left, setLeft] = useState<Choice>({ ref: revision, label: `Current view · ${revision.slice(0, 7)}` });
  const [right, setRight] = useState<Choice>(after ? {ref:after,label:after.slice(0,7)} : { label: "Default branch" });
  const [result, setResult] = useState<Result>();
  const [evidence, setEvidence] = useState<ChangeEvidence>();
  const [evidenceState, setEvidenceState] = useState<"idle" | "loading" | "failed">("idle");
  const evidenceController = useRef<AbortController | null>(null);
  const [stack, setStack] = useState<Pair<SnapshotOverview>>();
  const [dependencies, setDependencies] = useState<Pair<DependencyStage>>();
  const [tab, setTab] = useState<Tab>("files");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); return () => { controller.current?.abort(); evidenceController.current?.abort(); }; }, []);

  const files = useMemo(() => result ? compareTrees(result.left, result.right,evidence) : undefined, [result,evidence]);
  const technology = useMemo(() => stack ? compareTechnology(stack.left, stack.right,files?.rows) : undefined, [stack,files]);
  const imports = useMemo(() => dependencies ? compareDependencies(dependencies.left, dependencies.right) : undefined, [dependencies]);

  function reset() {
    controller.current?.abort(); evidenceController.current?.abort(); setEvidence(undefined); setEvidenceState("idle"); setBusy(""); setError(""); setResult(undefined); setStack(undefined); setDependencies(undefined); setTab("files");
  }
  async function compare() {
    reset();
    const job = new AbortController(); controller.current = job;
    setBusy("Resolving and comparing revisions…");
    try {
      const a = fetchStage<TreeStage>("tree", owner, repo, left.ref, job.signal);
      const b = left.ref === right.ref ? a : fetchStage<TreeStage>("tree", owner, repo, right.ref, job.signal);
      const [l, r] = await Promise.all([a, b]);
      if (left.ref && /^[a-f0-9]{40}$/i.test(left.ref)) assertPinned(left.ref.toLowerCase(),l);
      if (right.ref && /^[a-f0-9]{40}$/i.test(right.ref)) assertPinned(right.ref.toLowerCase(),r);
      if (!job.signal.aborted) { setResult({ left: l, right: r, labels: { left: left.label, right: right.label } }); void loadEvidence(l.commitSha, r.commitSha); }
    } catch (e) { if (!job.signal.aborted) setError(e instanceof Error ? e.message : "Comparison failed"); }
    finally { if (!job.signal.aborted) setBusy(""); }
  }

  async function loadEvidence(before: string, after: string) {
    evidenceController.current?.abort();
    const job = new AbortController(); evidenceController.current = job;
    setEvidenceState("loading");
    try { const data = await fetchPair<ChangeEvidence>("changes", owner, repo, before, after, job.signal); if (!job.signal.aborted) { setEvidence(data); setEvidenceState("idle"); } }
    catch { if (!job.signal.aborted) setEvidenceState("failed"); }
  }

  async function openTab(next: Tab) {
    controller.current?.abort(); setBusy(""); setTab(next); setError("");
    if (!result || next === "files" || next === "stack" && stack || (next === "dependencies" || next === "impact") && dependencies) return;
    const job = new AbortController(); controller.current = job;
    setBusy(next === "stack" ? "Reading technology declarations…" : "Analyzing detected imports…");
    const l = result.left.commitSha, r = result.right.commitSha;
    try {
      if (next === "stack") {
        const pair = await fetchPair<Pair<SnapshotOverview>>("stack", owner, repo, l, r, job.signal);
        if (!job.signal.aborted) setStack({ left: assertPinned(l, pair.left), right: assertPinned(r, pair.right) });
      } else {
        const pair = await fetchPair<Pair<DependencyStage>>("connections", owner, repo, l, r, job.signal);
        if (!job.signal.aborted) setDependencies({ left: assertPinned(l, pair.left), right: assertPinned(r, pair.right) });
      }
    } catch (e) { if (!job.signal.aborted) setError(e instanceof Error ? e.message : "Comparison failed"); }
    finally { if (!job.signal.aborted) setBusy(""); }
  }

  const fileEvidence = useMemo(() => new Map(evidence?.files.flatMap(item => item.previousPath && item.previousPath !== item.path ? [[item.previousPath, item] as const, [item.path, item] as const] : [[item.path, item] as const]) ?? []), [evidence]);
  const partial = tab === "files" ? files && (files.leftPartial || files.rightPartial) : tab === "stack" ? stack && (technologyPartial(stack.left) || technologyPartial(stack.right)) : dependencies && (dependencyPartial(dependencies.left) || dependencyPartial(dependencies.right));
  return <section aria-label="Compare repository stages" role="dialog" onKeyDown={e => { if (e.key === "Escape") onClose(); }} className="fixed inset-2 z-[90] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 text-slate-800 shadow-2xl dark:border-white/10 dark:bg-[#0c1120] dark:text-slate-100 sm:inset-5">
    <header className="flex items-start justify-between border-b border-slate-200 bg-white px-4 py-4 dark:border-white/10 dark:bg-[#121a2e] sm:px-6"><div><h2 className="flex items-center gap-2 text-lg font-semibold"><GitCompareArrows size={20} className="text-indigo-500" /> Compare versions</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{owner}/{repo} · Choose an earlier and a later version.</p></div><button ref={closeRef} onClick={onClose} aria-label="Close comparison" className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-white/10"><X size={20} /></button></header>
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-white/10 dark:bg-[#121a2e] sm:gap-4 sm:p-4">
        <div className="min-w-0"><p className="mb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">Before</p><RevisionPicker owner={owner} repo={repo} label={left.label} onSelect={(ref, label) => { reset(); setLeft({ ref, label: label ?? "Default branch" }); }} /></div>
        <button type="button" onClick={() => { reset(); setLeft(right); setRight(left); }} title="Swap baseline and target" aria-label="Swap baseline and target" className="rounded-lg p-2 text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-white/10"><ArrowLeftRight size={18} /></button>
        <div className="min-w-0"><p className="mb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">After</p><RevisionPicker owner={owner} repo={repo} label={right.label} onSelect={(ref, label) => { reset(); setRight({ ref, label: label ?? "Default branch" }); }} /></div>
        <button type="button" disabled={Boolean(busy)} onClick={() => void compare()} className="sm:col-span-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">See what changed</button>
      </div>
      {busy && <p role="status" className="mt-4 flex items-center gap-2 text-sm text-slate-500"><span className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />{busy}<button type="button" className="underline" onClick={reset}>Cancel comparison</button></p>}
      {error && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-400/10 dark:text-rose-300">{error} <button className="underline" onClick={() => result ? void openTab(tab) : void compare()}>Retry</button></p>}
      {result && files && <div className="mt-4 space-y-4">
        <a className="text-sm underline" href={"?ref="+result.left.commitSha+"&after="+result.right.commitSha} target="_blank" rel="noreferrer">Link to these two revisions</a>

        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-white/10">{([['files','Project overview'], ['stack','Technologies'], ['dependencies','Connections'], ['impact','Impact analysis']] as const).map(([id, label]) => <button type="button" key={id} disabled={Boolean(busy)} aria-pressed={tab === id} onClick={() => void openTab(id)} className={`rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50 ${tab === id ? "bg-indigo-600 text-white" : "bg-white text-slate-600 dark:bg-white/5 dark:text-slate-300"}`}>{label}</button>)}</div>
        {partial && tab !== "impact" && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-100">Analysis is incomplete or bounded. Entries absent from a partial side are marked uncertain, not confirmed added or removed.</p>}
        {tab === "files" && <><ChangeOverview rows={files.rows} noun="files" /><ChangeHighlights rows={files.rows} evidence={evidence} state={evidenceState} retry={() => void loadEvidence(result.left.commitSha, result.right.commitSha)} /><FolderComparison rows={files.rows} leftLabel={result.labels.left} rightLabel={result.labels.right} leftCount={files.leftCount} rightCount={files.rightCount} /><Details key="file-details" title="See individual file changes"><p className="text-xs text-slate-500 dark:text-slate-400">Files are compared by path, blob SHA and mode. Confirmed moves count as modified. Without GitHub rename evidence, moves appear as removals and additions.</p><DiffTable key="files" rows={files.rows} searchText={fileSearch} explain={row => fileChangeExplanation(row, fileEvidence.get(row.key))} render={item => <><p className="break-all font-medium">{item.path}</p><p className="mt-1 font-mono text-[10px] text-slate-500">{item.sha.slice(0, 10)}{item.size !== undefined ? ` · ${item.size.toLocaleString()} bytes` : ""}</p></>} /></Details></>}
        {tab === "stack" && <p className="text-sm text-slate-500 dark:text-slate-400">See which packages the project uses and how their declared versions changed.</p>}
        {tab === "stack" && stack && <div className="grid grid-cols-2 gap-2">{(["left", "right"] as const).map(side => <div key={side} className="rounded-xl border border-slate-200 bg-white p-3 dark:border-white/10 dark:bg-[#121a2e]"><p className="text-xs text-slate-500 dark:text-slate-400">{side === "left" ? "Before" : "After"}</p><p className="mt-1 text-sm font-semibold">{stack[side].declarations.length} declared packages</p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{stack[side].languages.slice(0, 4).map(item => item.name).join(", ") || "No recognized languages"}</p>{stack[side].manifests.total === 0 && <p className="mt-1 text-xs text-slate-500">No supported package files found.</p>}</div>)}</div>}
        {tab === "stack" && technology && <><ChangeOverview rows={technology} noun="package declarations" /><TechnologyExamples rows={technology} /><Details key="tech-details" title="See technology versions"><p className="text-xs text-slate-500 dark:text-slate-400">Declared versions and manifest locations, not verified installed versions.</p><DiffTable key="stack" rows={technology} searchText={techSearch} explain={row => row.status === "modified" ? `Declared version changed from ${row.left?.version} to ${row.right?.version}.` : row.status === "added" ? "This package is now declared in the project." : row.status === "removed" ? "This package is no longer declared here." : row.status === "uncertain" ? "The package could not be checked in both versions." : "The declared version stayed the same."} render={item => <><p className="break-all font-semibold">{item.name}</p><p className="mt-1 break-all text-indigo-600 dark:text-indigo-300">{item.version}</p><p className="mt-1 break-all text-[10px] text-slate-500">{item.ecosystem} · {item.scope} · {item.source}</p></>} /></Details></>}
        {tab === "dependencies" && <p className="text-sm text-slate-500 dark:text-slate-400">An arrow means one file imports code from another. {status !== "authenticated" ? "Guest preview checks up to 12 source files per stage; sign in for a broader comparison." : "Analysis checks up to 60 source files per stage."}</p>}
        {tab === "dependencies" && dependencies && <p className="text-xs text-slate-500 dark:text-slate-400">Before: {dependencies.left.analyzedFiles}/{dependencies.left.totalSourceFiles} source files checked. After: {dependencies.right.analyzedFiles}/{dependencies.right.totalSourceFiles} checked.</p>}
        {tab === "impact" && dependencies && <ImpactView key={result.left.commitSha + result.right.commitSha} owner={owner} repo={repo} before={dependencies.left} after={dependencies.right} rows={files.rows} partialTree={files.leftPartial || files.rightPartial} evidence={fileEvidence}/>}
        {tab === "dependencies" && imports && <><ChangeOverview rows={imports} noun="connections" /><ConnectionExamples rows={imports} /><Details key="connection-details" title="See every changed connection"><p className="text-xs text-slate-500 dark:text-slate-400">These connections represent detected code imports, not confirmed runtime data flows.</p><DiffTable key="dependencies" rows={imports} searchText={edgeSearch} explain={row => row.status === "added" ? "The source file now imports this dependency." : row.status === "removed" ? "The source file no longer imports this dependency." : row.status === "uncertain" ? "This connection was observed in only one stage; the other stage was not fully checked." : "The same import exists in both stages."} render={item => <><p className="break-all font-medium">{item.source}</p><p className="mt-1 break-all text-slate-500">depends on {item.target}</p></>} /></Details></>}
      </div>}
    </div>
  </section>;
}
