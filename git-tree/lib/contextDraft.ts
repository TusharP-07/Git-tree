import { MAX_CHARS, validateDocuments, type ContextDocument } from "./projectContext";

export type ContextDraft = {
  documents: ContextDocument[];
  notes: string;
  version: string | null;
};

export function draftKey(owner: string, repo: string, userId?: string) {
  return "git-tree:context:v1:" + JSON.stringify([owner.toLowerCase(), repo.toLowerCase(), userId ?? null]);
}

export function readDraft(key: string): ContextDraft | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const { documents, notes, version } = JSON.parse(raw);
    if (typeof notes !== "string" || notes.length > MAX_CHARS ||
        (version !== null && typeof version !== "string")) return null;
    return { documents: validateDocuments(documents), notes, version };
  } catch {
    return null;
  }
}

export function writeDraft(key: string, draft: ContextDraft | null) {
  try {
    if (draft && (draft.documents.length || draft.notes || draft.version)) {
      sessionStorage.setItem(key, JSON.stringify(draft));
    } else {
      sessionStorage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}
