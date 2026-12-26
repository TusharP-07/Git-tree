"use client";
import { useMemo } from "react";
import { Folder, GitBranch, ArrowRight, Plus, Minus, Pencil, Check } from "lucide-react";
import { countChanges, folderOverview, fileChangeExplanation, type ComparisonRow } from "@/lib/compareRevisions";
import type { GitTreeItem } from "@/types";
import type { TechnologyDeclaration } from "@/types/repository";

const colors = { added: "bg-emerald-500", removed: "bg-rose-500", modified: "bg-amber-400", unchanged: "bg-slate-400 dark:bg-slate-600", uncertain: "bg-slate-300 dark:bg-slate-500" };
const labels = { added: "New", removed: "Removed", modified: "Updated", unchanged: "Unchanged", uncertain: "Not confirmed" };
export function ChangeOverview<T>({ rows, noun }: { rows: ComparisonRow<T>[]; noun: string }) {
  const counts = useMemo(() => countChanges(rows), [rows]);
  const entries = (["added", "removed", "modified", "unchanged", "uncertain"] as const).filter(key => key !== "uncertain" || counts.uncertain > 0);
  const changed = counts.added + counts.removed + counts.modified;
  return <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#121a2e] sm:p-5">
    <h3 className="text-base font-semibold">{changed ? `${changed.toLocaleString()} ${noun} changed` : `No confirmed ${noun} changes`}</h3>
    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{counts.added} new, {counts.removed} removed, {counts.modified} updated. {counts.unchanged} stayed the same.{counts.uncertain ? ` ${counts.uncertain} could not be confirmed.` : ""}</p>
    <div role="img" aria-label={entries.map(key => `${labels[key]}: ${counts[key]}`).join(", ")} className="mt-4 flex h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5">{entries.map(key => counts[key] > 0 && <span key={key} className={colors[key]} style={{ flex: counts[key] }} />)}</div>
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">{entries.map(key => <span key={key} className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"><span className={`size-2 rounded-full ${colors[key]}`} />{labels[key]} <strong className="tabular-nums">{counts[key]}</strong></span>)}</div>
  </div>;
}

/** Paired compact tree graphs: each branch is a folder group, each node reports observed files. */
export function FolderComparison({ rows, leftLabel, rightLabel, leftCount, rightCount }: { rows: ComparisonRow<GitTreeItem>[]; leftLabel: string; rightLabel: string; leftCount: number; rightCount: number }) {
  const { root, groups } = useMemo(() => folderOverview(rows), [rows]);
  const max = Math.max(1, ...groups.flatMap(group => [group.left, group.right]));
  return <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#121a2e] sm:p-5">
    <div className="mb-4"><h3 className="text-base font-semibold">How the project structure changed</h3><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Compare the same folders before and after. Bars show file counts; color labels show confirmed changes.</p></div>
    <div className="grid grid-cols-2 gap-3 sm:gap-8">
      {(["left", "right"] as const).map(side => <div key={side} className="min-w-0">
        <div className="mb-3 flex items-center gap-2"><span className="rounded-md bg-indigo-500/10 px-2 py-1 text-xs font-semibold text-indigo-600 dark:text-indigo-300">{side === "left" ? "Before" : "After"}</span><span title={side === "left" ? leftLabel : rightLabel} className="min-w-0 truncate text-xs text-slate-500 dark:text-slate-400">{side === "left" ? leftLabel : rightLabel}</span></div>
        <div className="flex items-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500/5 p-2.5 text-sm font-semibold"><GitBranch size={15} className="shrink-0 text-indigo-500"/><span className="truncate" title={root}>{root}</span><span className="ml-auto shrink-0 text-xs tabular-nums">{side === "left" ? leftCount : rightCount} files observed</span></div>
        <div className="ml-3 border-l border-slate-300 dark:border-slate-600">{groups.map(group => <div key={group.key} className="relative flex items-center pl-4 pt-3"><span className="absolute left-0 top-1/2 w-4 border-t border-slate-300 dark:border-slate-600"/><div className={`min-w-0 flex-1 rounded-lg border p-2 sm:p-3 ${group[side] ? "border-slate-200 dark:border-white/10" : "border-dashed border-slate-200 opacity-60 dark:border-white/10"}`}><div className="flex min-h-5 items-center gap-1.5"><Folder size={14} className="shrink-0 text-slate-400"/><span title={group.name} className="min-w-0 flex-1 truncate text-xs font-medium">{group.name}</span><span className="shrink-0 text-xs font-semibold tabular-nums">{group[side]}</span></div><div className="mt-2 h-1.5 rounded-full bg-slate-100 dark:bg-white/5"><div className={`h-full rounded-full ${side === "left" ? "bg-slate-400" : "bg-indigo-500"}`} style={{ width: `${group[side] / max * 100}%` }}/></div><div className="mt-2 flex min-h-4 flex-wrap gap-x-2 gap-y-1 text-[10px]">{side === "left" && group.removed > 0 && <span className="flex items-center gap-0.5 text-rose-600 dark:text-rose-300"><Minus size={10}/>{group.removed} removed</span>}{side === "right" && group.added > 0 && <span className="flex items-center gap-0.5 text-emerald-600 dark:text-emerald-300"><Plus size={10}/>{group.added} new</span>}{group.modified > 0 && <span className="flex items-center gap-0.5 text-amber-700 dark:text-amber-300"><Pencil size={10}/>{group.modified} updated</span>}{group.uncertain > 0 && <span className="text-slate-500">{group.uncertain} not confirmed</span>}{!group.added && !group.removed && !group.modified && !group.uncertain && <span className="flex items-center gap-0.5 text-slate-500"><Check size={10}/>Unchanged</span>}</div></div></div>)}</div>
      </div>)}
    </div>
    {!groups.length && <p className="py-4 text-center text-sm text-slate-500">No files observed.</p>}
  </div>;
}

export function ConnectionExamples({ rows }: { rows: ComparisonRow<{ source: string; target: string }>[] }) {
  const changed = rows.filter(row => row.status === "added" || row.status === "removed").slice(0, 4);
  return changed.length ? <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#121a2e]"><h3 className="text-sm font-semibold">Examples of changed connections</h3><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">The file on the left {"uses"} code from the file on the right.</p><div className="mt-3 space-y-3">{changed.map(row => { const edge = (row.right ?? row.left)!; return <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2"><span className="truncate rounded-lg border border-slate-200 p-2 text-xs dark:border-white/10" title={edge.source}>{edge.source.split("/").pop()}</span><span className={`flex flex-col items-center text-[10px] ${row.status === "added" ? "text-emerald-600 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300"}`}><ArrowRight size={18}/>{row.status === "added" ? "New" : "Removed"}</span><span className="truncate rounded-lg border border-slate-200 p-2 text-xs dark:border-white/10" title={edge.target}>{edge.target.split("/").pop()}</span></div>; })}</div></div> : null;
}

export function TechnologyExamples({ rows }: { rows: ComparisonRow<TechnologyDeclaration>[] }) {
  const changes = rows.filter(row => row.status !== "unchanged" && row.status !== "uncertain").slice(0, 5);
  return changes.length ? <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#121a2e]"><h3 className="mb-3 text-sm font-semibold">Technology changes at a glance</h3><div className="space-y-2">{changes.map(row => <div key={row.key} className="rounded-lg border border-slate-200 p-3 dark:border-white/10"><div className="mb-2 flex flex-wrap items-center gap-2"><strong className="text-sm">{(row.right ?? row.left)!.name}</strong><span className="text-xs text-slate-500">{labels[row.status]}</span></div><div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 text-xs"><span className="break-all text-slate-500 dark:text-slate-400">{row.left?.version ?? "Not present"}</span><ArrowRight size={14} className="text-indigo-500"/><span className="break-all font-semibold">{row.right?.version ?? "Removed"}</span></div><p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{row.status === "modified" ? "The declared package version changed." : row.status === "added" ? "The project now declares this package." : "The project no longer declares this package here."}</p></div>)}</div></div> : null;
}
export function ChangeHighlights({ rows, evidence, state, retry }: { rows: ComparisonRow<GitTreeItem>[]; evidence?: import("@/lib/compareRevisions").ChangeEvidence; state: "idle" | "loading" | "failed"; retry: () => void }) {
  const items = useMemo(() => {
    const byPath = new Map(evidence?.files.map(file => [file.path, file]) ?? []);
    return rows.filter(row => row.status === "added" || row.status === "removed" || row.status === "modified").sort((a, b) => {
      const score = (row: ComparisonRow<GitTreeItem>) => /(?:lock\.(json|yaml)|yarn\.lock)$/i.test(row.key) ? -1 : Math.min(500, (byPath.get(row.key)?.additions ?? 0) + (byPath.get(row.key)?.deletions ?? 0));
      return score(b) - score(a) || a.key.localeCompare(b.key);
    }).slice(0, 4).map(row => ({ row, evidence: byPath.get(row.key) }));
  }, [rows, evidence]);
  if (!items.length && !evidence?.commits.length) return null;
  return <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#121a2e] sm:p-5"><h3 className="text-base font-semibold">What actually changed?</h3>
    {evidence?.commits.length ? <div className="mt-3"><p className="text-xs font-medium text-slate-500 dark:text-slate-400">Developer notes from commits{evidence.limited ? " (sample)" : ""}</p><ul className="mt-1 space-y-1 text-sm">{evidence.commits.slice(0, 3).map((message, i) => <li key={i} className="flex gap-2"><span className="text-indigo-500">•</span><span className="break-words">{message}</span></li>)}</ul></div> : null}
    <div className="mt-4 grid gap-2 sm:grid-cols-2">{items.map(({ row, evidence: file }) => <div key={row.key} className="min-w-0 rounded-lg border border-slate-200 p-3 dark:border-white/10"><div className="flex items-center gap-2"><span className={`size-2 shrink-0 rounded-full ${colors[row.status]}`} /><strong className="truncate text-sm" title={row.key}>{row.key.split("/").pop()}</strong><span className="ml-auto text-xs text-slate-500">{labels[row.status]}</span></div><p className="mt-1 break-words text-xs text-slate-500 dark:text-slate-400" title={row.key}>{row.key}</p><p className="mt-2 text-sm">{fileChangeExplanation(row, file)}</p></div>)}</div>
    <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">{state === "loading" ? "Loading exact edit details…" : state === "failed" ? <>Detailed edits could not be loaded. <button onClick={retry} className="underline text-indigo-600 dark:text-indigo-300">Try again</button></> : evidence?.available === false ? "These versions do not form a direct earlier-to-later history. File changes are confirmed; exact edit details and commit notes are unavailable." : evidence?.limited ? "Edit details may be incomplete for large histories." : "Highlights are based on GitHub change records, not a guess about runtime behavior."} See all file changes below.</p>
  </div>;
}
