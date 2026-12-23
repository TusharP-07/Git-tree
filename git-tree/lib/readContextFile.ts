import { MAX_CHARS, MAX_FILE, supportedPath, type ContextDocument } from "./projectContext";

export async function readContextFile(file: File): Promise<ContextDocument> {
  const path = file.webkitRelativePath || file.name;
  if (!supportedPath(path)) throw new Error("unsupported or excluded path");
  if (!file.size || file.size > MAX_FILE) throw new Error("empty or over 5 MiB");
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let text = "";
  if (/\.pdf$/i.test(path)) {
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") throw new Error("invalid PDF");
    const pdf = await import("pdfjs-dist");
    pdf.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const task = pdf.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: false });
    try {
      const document = await task.promise;
      if (document.numPages > 100) throw new Error("PDF exceeds 100 pages");
      for (let i = 1; i <= document.numPages; i++) {
        const page = await document.getPage(i);
        const content = await page.getTextContent();
        for (const part of content.items) {
          if ("str" in part) text += part.str + (part.hasEOL ? "\n" : " ");
        }
        text += "\n";
        page.cleanup();
        if (text.length > MAX_CHARS) throw new Error("too much text");
      }
    } finally { await task.destroy(); }
  } else if (/\.docx$/i.test(path)) {
    if (bytes[0] !== 80 || bytes[1] !== 75) throw new Error("invalid DOCX");
    const mammoth = (await import("mammoth")).default;
    text = (await mammoth.extractRawText({ arrayBuffer: buffer })).value;
  } else {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (/\.json$/i.test(path)) JSON.parse(text);
  }
  text = text.replace(/\r\n?/g, "\n").trim();
  if (!text || text.includes("\0")) throw new Error("no readable text, scanned PDFs need OCR");
  if (text.length > MAX_CHARS) throw new Error("over 160,000 characters");
  return { path, text };
}
