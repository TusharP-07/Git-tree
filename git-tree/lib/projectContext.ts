export const MAX_DOCUMENTS = 20;
export const MAX_CHARS = 160_000;
export const MAX_FILE = 5 * 1024 * 1024;
export const EXTENSIONS = ".pdf,.docx,.txt,.md,.csv,.json";
export type ContextDocument = { path: string; text: string };
export type Requirement = { path: string; line: number; text: string; id?: string };
export type ContextRecord = { documents: ContextDocument[]; version: string | null };

export function supportedPath(path: string) {
  return path.length <= 240 && !/[\p{Cc}\\:]/u.test(path) &&
    path.split("/").every(part => part && !part.startsWith(".") && !/^(node_modules|vendor|dist|build)$/i.test(part)) &&
    /\.(pdf|docx|txt|md|csv|json)$/i.test(path) &&
    !/(^|\/)(credentials?|secrets?|service[-_]?account|package-lock|private[-_]?key)([._-]|$)/i.test(path);
}

export function validateDocuments(input: unknown): ContextDocument[] {
  if (!Array.isArray(input) || input.length > MAX_DOCUMENTS) throw new Error("Use up to 20 documents including notes.");
  let total = 0;
  const seen = new Set<string>();
  return input.map(item => {
    if (!item || typeof item.path !== "string" || !supportedPath(item.path) ||
        typeof item.text !== "string" || !item.text.trim() || item.text.includes("\0")) {
      throw new Error("A document has an invalid name or no readable text.");
    }
    if (seen.has(item.path)) throw new Error("Remove duplicate document paths.");
    seen.add(item.path);
    const text = item.text.replace(/\r\n?/g, "\n").trim();
    total += text.length;
    if (total > MAX_CHARS) throw new Error("Use up to 160,000 characters per repository.");
    return { path: item.path, text };
  });
}

// Exact source lines remain available for review, including identifiers from a specification.
export function extractRequirements(documents: ContextDocument[]): Requirement[] {
  const results: Requirement[] = [];
  for (const doc of documents) {
    const seen = new Set<string>();
    const lines = doc.text.split(/\r?\n/);
    const values = /\.json$/i.test(doc.path)
      ? lines.flatMap((line,index)=>Array.from(line.matchAll(/"(?:[^"\\]|\\.)*"/g)).flatMap(m=>{
          if (/^\s*:/.test(line.slice(m.index!+m[0].length))) return [];
          try { return [{raw:String(JSON.parse(m[0])),index}]; } catch {return [];}
        }))
      : lines.map((raw,index)=>({raw,index}));
    values.forEach(({raw,index}) => {
      const text = raw.replace(/^\s*(?:[-*#>]+\s*|\d+[.)]\s+)/, "").trim();
      const id = text.match(/\b(?:BR|FR|NFR|REQ|SRS|US)[-_ ]?\d+\b/i)?.[0];
      if (!id && !/\b(must|shall|should|required to|may only|cannot|needs? to|as an? .+? i want|only if|is prohibited)\b/i.test(text)) return;
      if (seen.has(text)) return;
      seen.add(text);
      results.push({ path: doc.path, line: index + 1, text, ...(id ? { id } : {}) });
    });
  }
  return results;
}
