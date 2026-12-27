"use client";

import { useEffect, useMemo, useState } from "react";
import { chatTransport } from "@/lib/chatTransport";
import { useChat } from "@ai-sdk/react";
import { useSession } from "next-auth/react";
import { ArrowDown, FileCode, GitBranch, ListChecks, Search, Sparkles } from "lucide-react";
import { changedRows, compareImpact, impactPrompt, linkedRequirements, suggestTests, type ImpactResult, type StageImpact } from "@/lib/changeImpact";
import { mapBusinessRequirements } from "@/lib/businessDependencies";
import { draftKey, readDraft } from "@/lib/contextDraft";
import { validateDocuments, type ContextDocument } from "@/lib/projectContext";
import { fileChangeExplanation, type ComparisonRow, type DependencyStage, type FileChangeEvidence } from "@/lib/compareRevisions";
import type { GitTreeItem } from "@/types";

type Props = { owner: string; repo: string; before: DependencyStage; after: DependencyStage; rows: ComparisonRow<GitTreeItem>[]; partialTree: boolean; evidence: Map<string, FileChangeEvidence> };
const panel = "rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#121a2e]";
const action = "rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50";
const shortName = (path: string) => path.split("/").pop() ?? path;

function StageGraph({ title, stage, seed }: { title: string; stage: StageImpact; seed: string }) {
  const [expanded, setExpanded] = useState(false);
  const direct = stage.links.filter(link => link.depth === 1);
  const visible = expanded ? direct : direct.slice(0, 5);
  return <section className={panel} aria-label={title + " impact graph"}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{title}</h3><span className="text-xs text-slate-500 dark:text-slate-400">{stage.available ? `${stage.links.length} observed dependents` : "File not present"}</span></div>
    {!stage.available ? <p className="mt-4 rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500 dark:border-white/15">The changed file does not exist in this version.</p> : <>
      <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-400/50 bg-amber-500/10 p-3 text-sm font-semibold"><FileCode size={16} className="shrink-0 text-amber-600 dark:text-amber-300"/><span className="min-w-0 break-all">{shortName(seed)}</span><span className="ml-auto shrink-0 text-xs font-normal text-amber-700 dark:text-amber-300">Changed file</span></div>
      {!direct.length ? <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">No importing files were observed. This is not proof of no impact.</p> : <div className="ml-3 mt-1 border-l border-indigo-300/70 pl-3 dark:border-indigo-400/30">
        {visible.map(link => <div key={link.path} className="relative pt-3"><span className="absolute -left-3 top-8 w-3 border-t border-indigo-300/70 dark:border-indigo-400/30"/><div className="rounded-lg border border-indigo-300/40 bg-indigo-500/5 p-3"><p className="break-all text-xs font-medium">{link.path}</p><p className="mt-1 text-[11px] text-indigo-700 dark:text-indigo-300">Directly imports the changed file</p></div>
          {stage.links.filter(child=>child.depth===2 && child.via===link.path).map(child=><div key={child.path} className="ml-3 border-l border-slate-300 pl-3 pt-2 dark:border-slate-600"><div className="rounded-lg border border-slate-200 p-2 dark:border-white/10"><p className="break-all text-xs">{child.path}</p><p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">Imports {shortName(link.path)} · indirect impact</p></div></div>)}
        </div>)}
      </div>}
      {direct.length > 5 && <button type="button" onClick={()=>setExpanded(v=>!v)} className="mt-3 text-xs font-semibold text-indigo-600 dark:text-indigo-300">{expanded ? "Show fewer branches" : `Show all ${direct.length} branches`}</button>}
      {stage.limited && <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">Limited analysis. Other importing files may exist.</p>}
    </>}
  </section>;
}

function ImpactAssistant({ owner, repo, row, impact, before, after, ids, canUseSavedContext }: { owner: string; repo: string; row: ComparisonRow<GitTreeItem>; impact: ImpactResult; before: string; after: string; ids: string[]; canUseSavedContext: boolean }) {
  const signedIn = Boolean(useSession().data?.user?.id);
  const [useContext, setUseContext] = useState(false);
  const { messages, sendMessage, regenerate, status, error } = useChat({ transport: chatTransport(), id: JSON.stringify(["impact", owner, repo, before, after, row.key]) });
  const loading = status === "submitted" || status === "streaming";
  const response = messages.filter(message=>message.role === "assistant").at(-1)?.parts.filter(part=>part.type==="text").map(part=>part.text).join("").trim();
  const request = { body: { owner, repo, ref: after, useContext } };
  function explain() {
    if (loading || !window.confirm("Allow OpenAI to process this comparison and selected source, including private code? Answers can be incomplete.")) return;
    if (messages.length) void regenerate(request);
    else void sendMessage({ text: impactPrompt(row, impact, before, after, useContext ? ids : []) }, request);
  }
  return <section className={panel}>
    <h3 className="flex items-center gap-2 text-sm font-semibold"><Sparkles size={16} className="text-indigo-500"/>Explain the impact with AI</h3>
    <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">Optional: sends the selected file and bounded import evidence from both commits to OpenAI. The AI can inspect the after version; the before version is represented by the observed evidence. Local drafts are never sent.</p>
    {canUseSavedContext && <label className="mt-3 flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5 accent-indigo-600" checked={useContext} disabled={loading || messages.length>0} onChange={e=>setUseContext(e.target.checked)}/><span>Include relevant saved business context in the AI request.</span></label>}
    <button type="button" disabled={loading || !signedIn} onClick={explain} className={`${action} mt-3`}>{!signedIn ? "Sign in to use AI" : loading ? "Preparing explanation…" : messages.length ? "Retry explanation" : "Explain with AI"}</button>
    {response && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{response}</p>}
    {!loading && messages.length>0 && !response && <p role="alert" className="mt-3 text-xs text-rose-600 dark:text-rose-300">{error?.message || "No explanation was generated. You can retry."}</p>}
  </section>;
}

export default function ImpactView({ owner, repo, before, after, rows, partialTree, evidence }: Props) {
  const { data, status } = useSession();
  const userId = data?.user?.id;
  const changes = useMemo(()=>changedRows(rows),[rows]);
  const [query,setQuery] = useState("");
  const [selected,setSelected] = useState<string>();
  const [showAll,setShowAll] = useState(false);
  const [loadContext,setLoadContext] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const [documents,setDocuments] = useState<ContextDocument[]>();
  const [contextError,setContextError] = useState("");
  const [docLoading,setDocLoading] = useState(false);
  const active = changes.find(row=>row.key===selected) ?? changes[0];
  const filtered = useMemo(()=>changes.filter(row=>row.key.toLowerCase().includes(query.trim().toLowerCase())),[changes,query]);
  const impact = useMemo(()=>active ? compareImpact(active,before,after) : undefined,[active,before,after]);
  const observedPaths = useMemo(()=>rows.map(row=>row.key),[rows]);
  const tests = useMemo(()=>impact ? suggestTests(impact,rows.filter(row=>row.right).map(row=>row.key)) : [],[impact,rows]);

  useEffect(()=>{
    if (!loadContext || status === "loading") return;
    const controller = new AbortController();
    async function load() {
      setDocuments(undefined);setContextError("");setDocLoading(true);
      try {
        if (!userId) {
          const draft = readDraft(draftKey(owner,repo));
          setDocuments(validateDocuments(draft ? [...draft.documents,...(draft.notes.trim() ? [{path:"Written notes.txt",text:draft.notes}] : [])] : []));
        } else {
          const r=await fetch("/api/context?"+new URLSearchParams({owner,repo}),{signal:controller.signal,cache:"no-store"});
          const body=await r.json();
          if(!r.ok) throw new Error(body.error||"Could not load project context");
          if(!controller.signal.aborted) setDocuments(validateDocuments(body.documents));
        }
      } catch(e) { if(!controller.signal.aborted) setContextError(e instanceof Error?e.message:"Could not load project context"); }
      finally { if(!controller.signal.aborted) setDocLoading(false); }
    }
    void load();
    return ()=>controller.abort();
  },[loadContext,attempt,owner,repo,userId,status]);

  const mapping = useMemo(()=>documents && impact ? mapBusinessRequirements(documents,impact.paths) : undefined,[documents,impact]);
  const requirements = useMemo(()=>mapping && impact ? linkedRequirements(mapping,impact,observedPaths,partialTree) : [],[mapping,impact,observedPaths,partialTree]);

  if (!active || !impact) return <div className={panel}><h3 className="font-semibold">No confirmed file changes to trace</h3><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Choose two different versions. Uncertain file changes are not used as impact seeds.</p></div>;
  const direct = new Set([...impact.before.links,...impact.after.links].filter(link=>link.depth===1).map(link=>link.path));
  const indirect = impact.paths.filter(path=>path!==impact.seed&&!direct.has(path));
  return <div className="space-y-4">
    <div className={panel}><div className="flex items-center gap-2"><GitBranch size={18} className="text-indigo-500"/><h3 className="font-semibold">What could this change affect?</h3></div><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Select a changed file. Follow the detected imports to see which files may need review. The graphs keep the two revisions separate.</p><p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Source files checked: before {before.analyzedFiles}/{before.totalSourceFiles}, after {after.analyzedFiles}/{after.totalSourceFiles}. Up to two steps away and 60 dependents per revision. These are static import relationships, not confirmed runtime effects.</p></div>
    <div className="grid gap-4 lg:grid-cols-[minmax(14rem,0.8fr)_minmax(0,2fr)]">
      <aside className={panel}><h3 className="text-sm font-semibold">Changed files ({changes.length})</h3><label className="mt-3 flex items-center gap-2 rounded-lg border border-slate-200 px-2 dark:border-white/10"><Search size={15} className="text-slate-400"/><input aria-label="Find changed file" placeholder="Find a file" value={query} onChange={e=>{setQuery(e.target.value);setShowAll(false)}} className="min-w-0 w-full bg-transparent py-2 text-sm outline-none"/></label>
        <div className="mt-3 max-h-[24rem] space-y-1 overflow-y-auto">{filtered.slice(0,showAll?100:12).map(row=><button type="button" key={row.key} aria-pressed={active.key===row.key} onClick={()=>setSelected(row.key)} className={`block w-full rounded-lg border p-2 text-left text-xs ${active.key===row.key?"border-indigo-400 bg-indigo-500/10":"border-transparent hover:bg-slate-100 dark:hover:bg-white/5"}`}><span className="break-all font-medium">{row.key}</span><span className={`mt-1 block capitalize ${row.status==="added"?"text-emerald-600 dark:text-emerald-300":row.status==="removed"?"text-rose-600 dark:text-rose-300":"text-amber-700 dark:text-amber-300"}`}>{row.status}</span></button>)}</div>
        {filtered.length===0 && <p className="mt-3 text-xs text-slate-500">No matching changes.</p>}{filtered.length>12 && <button type="button" className="mt-2 text-xs font-semibold text-indigo-600 dark:text-indigo-300" onClick={()=>setShowAll(v=>!v)}>{showAll?"Show fewer":`Show more (up to 100)`}</button>}{showAll&&filtered.length>100&&<p className="mt-2 text-xs text-slate-500">Search to find other changed files.</p>}
      </aside>
      <div className="min-w-0 space-y-3">
        <div className={panel}><p className="break-all font-semibold">{active.key}</p><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{fileChangeExplanation(active,evidence.get(active.key))}</p><div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-lg bg-indigo-500/10 p-3"><p className="text-xl font-semibold text-indigo-700 dark:text-indigo-300">{direct.size}</p><p className="text-xs">Direct dependents observed</p></div><div className="rounded-lg bg-slate-100 p-3 dark:bg-white/5"><p className="text-xl font-semibold">{indirect.length}</p><p className="text-xs">Additional indirect dependents</p></div></div><p className="mt-2 text-xs text-slate-500">Counts combine unique observed files, not verified failures.</p></div>
        <div className="grid gap-3 md:grid-cols-2"><StageGraph key={active.key+"/before"} title="Before" stage={impact.before} seed={impact.seed}/><StageGraph key={active.key+"/after"} title="After" stage={impact.after} seed={impact.seed}/></div>
      </div>
    </div>
    <section className={panel}><h3 className="flex items-center gap-2 text-sm font-semibold"><ListChecks size={16} className="text-indigo-500"/>Business requirements to review</h3><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Find candidate requirements in your {userId?"saved project context":"local tab draft"} that refer to the changed file or observed dependents. These are filename/path suggestions, not proof of behavior.</p>
      {!loadContext && <button type="button" disabled={status==="loading"} className={`${action} mt-3`} onClick={()=>setLoadContext(true)}>Link project context</button>}
      {docLoading && <p role="status" className="mt-3 text-xs text-slate-500">Loading requirements…</p>}
      {contextError && <p role="alert" className="mt-3 text-xs text-rose-600 dark:text-rose-300">{contextError} <button onClick={()=>setAttempt(n=>n+1)} className="underline">Retry</button></p>}
      {mapping && <><p className="mt-3 text-xs text-slate-500">{requirements.length} candidate requirements among {mapping.requirements.length} reviewed{mapping.truncated?" (bounded)":""}. Context is shared across revisions, not a historical snapshot.</p>{requirements.length===0 && <p className="mt-2 text-sm text-slate-500">No candidate requirement found. Add and save project context or review manually.</p>}<div className="mt-3 max-h-64 space-y-2 overflow-y-auto">{requirements.map(req=><div key={req.key} className="rounded-lg border border-slate-200 p-3 text-xs dark:border-white/10"><p className="font-semibold text-indigo-600 dark:text-indigo-300">{req.id??"Requirement"} · {req.path}:{req.line}</p><p className="mt-1 break-words">{req.text.slice(0,400)}</p><p className="mt-1 break-all text-slate-500">Candidate: {req.matches.map(match=>match.path+` (${match.reason})`).join(", ")}</p></div>)}</div></>}
    </section>
    <section className={panel}><h3 className="flex items-center gap-2 text-sm font-semibold"><ArrowDown size={16} className="text-indigo-500"/>Suggested retesting</h3><ul className="mt-3 space-y-2 text-sm"><li>• Review the changed file and its expected behavior.</li><li>• Check directly importing files first{direct.size ? ` (${direct.size} observed across both stages)` : ""}, then any indirect imports.</li><li>• Recheck linked business requirements and run relevant existing tests. Verify the actual behavior before marking anything broken.</li></ul>{tests.length>0 ? <div className="mt-3 rounded-lg bg-slate-100 p-3 dark:bg-white/5"><p className="text-xs font-semibold">Existing test files to inspect (name matches)</p><ul className="mt-2 space-y-1">{tests.map(path=><li key={path} className="break-all text-xs text-slate-600 dark:text-slate-300">{path}</li>)}</ul><p className="mt-2 text-xs text-slate-500">These are possible tests, not verified coverage.</p></div> : <p className="mt-3 text-xs text-slate-500">No matching test filenames were observed. Review the project test suite manually.</p>}</section>
    <ImpactAssistant key={JSON.stringify([active.key,userId])} owner={owner} repo={repo} row={active} impact={impact} before={before.commitSha} after={after.commitSha} ids={requirements.map(r=>r.id).filter((id):id is string=>Boolean(id))} canUseSavedContext={Boolean(userId&&documents?.length)}/>
  </div>;
}
