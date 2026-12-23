import { memo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { ContextDocument } from "@/lib/projectContext";

const PAGE_SIZE = 2000;
const control = "inline-flex items-center gap-1 rounded-md p-2 text-xs font-medium hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-white/10";

export function PreviewPage({ text, page, onPage }: {
  text: string;
  page: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.ceil(text.length / PAGE_SIZE);
  // Move a boundary back if it would split a UTF-16 surrogate pair.
  const boundary = (i: number) => {
    const offset = i * PAGE_SIZE;
    const code = text.charCodeAt(offset);
    return code >= 0xdc00 && code <= 0xdfff ? offset - 1 : offset;
  };
  return <div className="border-t border-slate-200 bg-slate-50 dark:border-white/10 dark:bg-black/15">
    <div className="flex items-center justify-between px-3 py-1 text-xs text-slate-600 dark:text-slate-300">
      <span aria-live="polite">Extracted text{pages > 1 && " · " + (page + 1) + " / " + pages}</span>
      {pages > 1 && <div>
        <button type="button" className={control} disabled={!page} onClick={() => onPage(page - 1)}><ChevronLeft size={14}/>Previous</button>
        <button type="button" className={control} disabled={page + 1 === pages} onClick={() => onPage(page + 1)}>Next<ChevronRight size={14}/></button>
      </div>}
    </div>
    <pre key={page} tabIndex={0} className="max-h-48 overflow-auto whitespace-pre-wrap break-words px-3 pb-3 font-sans text-sm leading-6">{text.slice(boundary(page), boundary(page + 1))}</pre>
  </div>;
}

export default memo(function DocumentList({ documents, onRemove }: {
  documents: ContextDocument[];
  onRemove: (path: string) => void;
}) {
  const [active, setActive] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  return <ul className="space-y-2" aria-label="Context files">
    {documents.map(({ path, text }) => {
      const open = active === path;
      const name = path.slice(path.lastIndexOf("/") + 1);
      const folder = path.slice(0, -name.length);
      return <li key={path} className="overflow-hidden rounded-xl border border-slate-200 dark:border-white/10">
        <div className="flex items-center gap-1 pr-1">
          <button type="button" aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left hover:bg-slate-50 dark:hover:bg-white/5"
            onClick={() => { setActive(open ? null : path); setPage(0); }}>
            <span className="hidden rounded-md bg-indigo-50 px-2 py-1 text-[10px] font-bold uppercase text-indigo-700 sm:block dark:bg-indigo-400/15 dark:text-indigo-300">{name.split(".").pop()}</span>
            <span className="min-w-0 flex-1" title={path}>
              <span className="block break-all font-medium">{name}</span>
              <span className="block break-all text-xs text-slate-500 dark:text-slate-400">{folder && folder + " · "}{text.length.toLocaleString()} characters</span>
            </span>
            <span className="flex items-center gap-1 text-xs font-medium text-indigo-700 dark:text-indigo-300">{open ? "Hide" : "Preview"}<ChevronDown size={14} className={open ? "rotate-180" : ""}/></span>
          </button>
          <button type="button" className={control + " hover:text-red-500"} aria-label={"Remove " + path} onClick={() => { if (open) setActive(null); onRemove(path); }}><X size={16}/></button>
        </div>
        {open && <PreviewPage text={text} page={page} onPage={setPage}/>}
      </li>;
    })}
  </ul>;
});
