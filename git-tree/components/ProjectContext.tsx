"use client";

import DocumentList from "./DocumentList";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { signIn, useSession } from "next-auth/react";
import { FilePlus2, FolderOpen, Paperclip, X } from "lucide-react";
import { EXTENSIONS, extractRequirements, MAX_DOCUMENTS, validateDocuments, type ContextDocument, type ContextRecord } from "@/lib/projectContext";
import { readContextFile } from "@/lib/readContextFile";
import { draftKey, readDraft, writeDraft } from "@/lib/contextDraft";

const NOTES = "Written notes.txt";
const button = "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/10";

export default function ProjectContext({ owner, repo, onSaved }: { owner: string; repo: string; onSaved?: () => void }) {
  const { data, status } = useSession();
  if (status === "loading") return <button type="button" disabled className={button}>Project context</button>;
  const storageKey = draftKey(owner, repo, data?.user?.id);
  return <ContextEditor key={storageKey} storageKey={storageKey} owner={owner} repo={repo} signedIn={Boolean(data?.user?.id)} onSaved={onSaved} />;
}

function ContextEditor({ owner, repo, signedIn, storageKey, onSaved }: { owner: string; repo: string; signedIn: boolean; storageKey: string; onSaved?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [opened, setOpened] = useState(false);
  const [record, setRecord] = useState<ContextRecord>();
  const [initial] = useState(() => readDraft(storageKey));
  const guestKey = draftKey(owner, repo);
  const [guestAvailable, setGuestAvailable] = useState(() => signedIn && Boolean(readDraft(guestKey)));
  const [documents, setDocuments] = useState<ContextDocument[]>(initial?.documents ?? []);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [baseVersion, setBaseVersion] = useState(initial?.version ?? null);
  const [storageError, setStorageError] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [failures, setFailures] = useState<string[]>([]);
  const [dirty, setDirty] = useState(Boolean(initial));
  const [visible, setVisible] = useState(30);
  const endpoint = "/api/context?" + new URLSearchParams({ owner, repo });
  const draft = useMemo(() => notes.trim() ? [...documents, { path: NOTES, text: notes.trim() }] : documents, [documents, notes]);
  const fileRequirements = useMemo(() => extractRequirements(documents), [documents]);
  const requirements = useMemo(() => notes.trim()
    ? fileRequirements.concat(extractRequirements([{ path: NOTES, text: notes.trim() }]))
    : fileRequirements, [fileRequirements, notes]);
  const removeFile = useCallback((path: string) => {
    setDocuments(current => current.filter(doc => doc.path !== path));
    setDirty(true);
    setMessage("");
  }, []);
  const count = draft.reduce((sum, doc) => sum + doc.text.length, 0);
  const [loading, setLoading] = useState(signedIn);
  const conflict = dirty && record && record.version !== baseVersion;
  const persist = useCallback(() => {
    if (!dirty) return true;
    const ok = writeDraft(storageKey, { documents, notes, version: baseVersion });
    setStorageError(!ok);
    return ok;
  }, [storageKey, dirty, documents, notes, baseVersion]);

  useEffect(() => {
    if (!dirty) return;
    // Batch typing, but flush before closing the dialog or leaving the page.
    const timer = window.setTimeout(persist, 250);
    window.addEventListener("pagehide", persist);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", persist);
    };
  }, [dirty, persist]);

  function restoreGuest() {
    const guest = readDraft(guestKey);
    if (!guest) { setGuestAvailable(false); return; }
    if (!writeDraft(storageKey, guest)) { setStorageError(true); return; }
    setStorageError(!writeDraft(guestKey, null));
    setGuestAvailable(false);
    setDocuments(guest.documents);
    setNotes(guest.notes);
    setBaseVersion(null);
    setDirty(true);
    setMessage("Guest draft restored. Review it before saving privately.");
  }

  function discard() {
    if (!window.confirm("Discard your unsaved changes in this tab?")) return;
    if (!writeDraft(storageKey, null)) { setStorageError(true); return; }
    setStorageError(false);
    setDocuments(record?.documents.filter(doc => doc.path !== NOTES) ?? []);
    setNotes(record?.documents.find(doc => doc.path === NOTES)?.text ?? "");
    setBaseVersion(record?.version ?? null);
    setDirty(false);
    setMessage("");
    setFailures([]);
  }

  useEffect(() => {
    if (!opened || !signedIn) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        const saved = validateDocuments(body.documents);
        if (controller.signal.aborted) return;
        setRecord({ documents: saved, version: body.version });
        if (!initial) {
          setBaseVersion(body.version);
          setDocuments(saved.filter(doc => doc.path !== NOTES));
          setNotes(saved.find(doc => doc.path === NOTES)?.text ?? "");
        }
      } catch {
        if (!controller.signal.aborted) setMessage("Private storage unavailable. You can preview locally. Refresh to retry after setup.");
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [opened, signedIn, endpoint, initial]);

  async function addFiles(list: FileList | null) {
    if (!list?.length || busy || loading) return;
    const incoming = Array.from(list).slice(0, 200);
    const errors: string[] = [];
    if (list.length > 200) errors.push("Only the first 200 folder entries were considered.");
    setMessage("");
    const next = [...documents];
    let chars = count;
    try {
      for (const file of incoming) {
        if (next.length + Number(Boolean(notes.trim())) >= MAX_DOCUMENTS) { errors.push("20 document limit reached. Remaining files skipped."); break; }
        const path = file.webkitRelativePath || file.name;
        setBusy("Reading " + path);
        if (path === NOTES || next.some(doc => doc.path === path)) { errors.push(path + " — duplicate or reserved name"); continue; }
        try {
          const doc = await readContextFile(file);
          if (next.some(item => item.text === doc.text)) { errors.push(path + " — duplicate content"); continue; }
          if (chars + doc.text.length > 160000) { errors.push(path + " — project text limit exceeded"); continue; }
          chars += doc.text.length;
          next.push(doc);
        } catch (error) {
          errors.push(path + " — " + (error instanceof Error ? error.message.slice(0, 140) : "unreadable file"));
        }
      }
      if (next.length !== documents.length) { setDocuments(next); setDirty(true); }
      setFailures(errors);
    } finally {
      setBusy("");
      if (files.current) files.current.value = "";
      if (folder.current) folder.current.value = "";
    }
  }

  async function save() {
    if (!record || busy) return;
    setBusy("Saving…");
    try {
      const payload = validateDocuments(draft);
      if (conflict && payload.length && !window.confirm("Replace the newer saved context with this draft? This replaces all saved documents and notes.")) return;
      if (!payload.length && record.version && !window.confirm("Delete all saved context for this repository?")) return;
      const response = await fetch(endpoint, {
        method: "PUT", headers: { "Content-Type": "application/json", "X-Git-Tree-Context": "1" },
        body: JSON.stringify({ documents: payload, version: record.version }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setRecord({ documents: payload, version: body.version });
      setBaseVersion(body.version);
      setStorageError(!writeDraft(storageKey, null));
      setDirty(false);
      setMessage(payload.length ? "Saved privately for this repository." : "Saved context deleted.");
      onSaved?.();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save context."); }
    finally { setBusy(""); }
  }

  return <>
    <button type="button" className={button + " text-slate-700 dark:text-slate-200"} onClick={() => {
      folder.current?.setAttribute("webkitdirectory", "");
      setOpened(true);
      dialog.current?.showModal();
    }}><Paperclip size={15} />Project context{draft.length ? " (" + draft.length + ")" : ""}</button>
    <dialog ref={dialog} onCancel={event => { if (busy) event.preventDefault(); else persist(); }} aria-label="Project context" className="fixed inset-0 m-auto max-h-[90dvh] w-[min(42rem,94vw)] overflow-y-auto rounded-2xl bg-white text-left text-slate-900 shadow-2xl backdrop:bg-slate-950/50 dark:bg-[#121a2e] dark:text-slate-100">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4 dark:border-white/10 dark:bg-[#121a2e]">
        <div className="min-w-0"><h2 className="text-lg font-semibold">Project context</h2><p className="truncate text-xs text-slate-500 dark:text-slate-400">{owner}/{repo} · All revisions</p></div>
        <button type="button" disabled={Boolean(busy)} aria-label="Close project context" className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-white/10" onClick={() => { persist(); dialog.current?.close(); }}><X size={18}/></button>
      </header>
      <div className="space-y-4 p-5 text-sm">
        <p className="text-slate-600 dark:text-slate-300">Add business rules and specifications missing from the repository. Review extracted text before saving. Original files stay on this device.</p>
        {!signedIn && <p className="rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">Guest drafts stay in this tab when you visualize. <button type="button" disabled={Boolean(busy)} className="underline" onClick={() => { if (persist()) void signIn("github", { callbackUrl: "/graph/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) }); }}>Sign in with GitHub</button> to save privately.</p>}
        {storageError && <p role="alert">Could not update this tab’s draft. Changes may be lost when you leave.</p>}
        {guestAvailable && !dirty && !loading && <button type="button" className={button} disabled={Boolean(busy)} onClick={restoreGuest}>Restore guest draft from this tab</button>}
        {conflict && <p role="alert">This draft differs from the saved context. Saving will replace it. Discard the draft to see the saved version.</p>}
        {message && <p role="status" className="rounded-lg bg-indigo-50 p-3 text-indigo-800 dark:bg-indigo-500/10 dark:text-indigo-200">{message}</p>}
        {loading && <p role="status">Loading saved context…</p>}
        <fieldset disabled={loading || Boolean(busy)} className="min-w-0 space-y-4">
          <div className="rounded-xl border border-dashed border-slate-300 p-4 dark:border-white/20">
            <div className="flex flex-wrap gap-2">
              <input hidden multiple type="file" ref={files} accept={EXTENSIONS} onChange={event => void addFiles(event.target.files)} />
              <input hidden multiple type="file" ref={folder} onChange={event => void addFiles(event.target.files)} />
              <button type="button" className={button} onClick={() => files.current?.click()}><FilePlus2 size={16}/>Add files</button>
              <button type="button" className={button} onClick={() => folder.current?.click()}><FolderOpen size={16}/>Choose folder</button>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">PDF, DOCX, TXT, Markdown, CSV or JSON · 5 MiB each · 20 documents including notes. Use trusted documents only.</p>
          </div>
          {failures.length > 0 && <details className="text-xs text-amber-700 dark:text-amber-300"><summary className="cursor-pointer">Skipped files and warnings ({failures.length})</summary><ul className="max-h-32 overflow-y-auto">{failures.map((failure, i) => <li className="break-all py-1" key={i}>{failure}</li>)}</ul></details>}
          {documents.length > 0 && <DocumentList documents={documents} onRemove={removeFile}/>}
          <label className="block font-medium">Business rules and notes<textarea value={notes} rows={4} maxLength={160000} onChange={event => { setNotes(event.target.value); setDirty(true); setMessage(""); }} placeholder="For example, customers may only cancel an order before shipment." className="mt-2 block w-full rounded-lg border border-slate-300 bg-transparent p-3 font-normal dark:border-white/15"/></label>
        </fieldset>
        <section><h3 className="font-semibold">Possible requirements ({requirements.length})</h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Suggested from rule wording and requirement IDs. Line numbers refer to the extracted text.</p>
          <ol className="mt-2 max-h-56 space-y-2 overflow-y-auto">{requirements.slice(0, visible).map(item => <li key={JSON.stringify([item.path,item.line])} className="break-words rounded-lg bg-slate-100 p-3 dark:bg-white/5"><p>{item.text}</p><p className="mt-1 break-all text-xs text-slate-500 dark:text-slate-400">{item.path} · Line {item.line}</p></li>)}</ol>
          {requirements.length > visible && <button type="button" className="mt-2 underline" onClick={() => setVisible(visible + 30)}>Show more</button>}
        </section>
        <p className="break-words text-xs text-slate-500 dark:text-slate-400" role="status">{busy || (count.toLocaleString() + " / 160,000 characters" + (dirty && !storageError ? " · Draft in this tab only" : ""))}</p>
        {dirty && <button type="button" className={button + " mr-2"} disabled={loading || Boolean(busy)} onClick={discard}>Discard draft</button>}
        {record && <button type="button" disabled={Boolean(busy) || !dirty || count > 160000 || draft.length > 20 || (!record.version && !draft.length)} onClick={() => void save()} className="rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50">{!draft.length && record.version ? "Delete saved context" : "Save private context"}</button>}
      </div>
    </dialog>
  </>;
}
