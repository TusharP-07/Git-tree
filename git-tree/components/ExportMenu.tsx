import { useState } from "react";
import { Download } from "lucide-react";
import type { Graph } from "@/lib/diagramExport";

type Format = "svg" | "png" | "pdf" | "txt";

async function render(graph: Graph, format: Format) {
  const { diagram, projectReport } = await import("@/lib/diagramExport");
  if (format === "txt") return new Blob([projectReport(graph)], { type: "text/plain;charset=utf-8" });
  const { svg, width, height } = diagram(graph);
  const vector = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  if (format === "svg") return vector;
  // Bound canvas memory even if a node has been dragged far from its neighbors.
  const scale = Math.min(2, 8192 / Math.max(width, height), Math.sqrt(12_000_000 / (width * height)));
  if (scale < 0.25) throw new Error("Diagram too large. Choose SVG or narrow the view.");
  const image = new Image();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable. Choose SVG.");
  image.src = URL.createObjectURL(vector);
  try {
    await image.decode();
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally {
    URL.revokeObjectURL(image.src);
  }
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Image export failed. Try SVG."))));
  if (format === "png") return png;
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const bitmap = await pdf.embedPng(await png.arrayBuffer());
  const page = pdf.addPage(width > height ? [842,595] : [595,842]);
  const size = bitmap.scaleToFit(page.getWidth()-40, page.getHeight()-40);
  page.drawImage(bitmap, { ...size, x: (page.getWidth()-size.width)/2, y: (page.getHeight()-size.height)/2 });
  return new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" });
}

export function ExportMenu({ full, current }: { full: Graph; current: () => Graph }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function download(format: Format) {
    setBusy(true);
    setMessage("");
    try {
      const blob = await render(format === "txt" ? full : current(), format);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = full.project.replace(/[^a-z0-9._-]+/gi, "-") + "-" + full.mode +
        (format === "txt" ? "-report" : "") + "." + format;
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      link.click();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Export failed. Try SVG.");
    } finally {
      setBusy(false);
    }
  }
  return <details className="mt-2 border-t border-slate-200 pt-2 text-xs dark:border-white/10">
    <summary className="cursor-pointer font-semibold"><Download size={14} className="mr-1 inline"/>Export</summary>
    <p className="my-2">Current diagram, including off-screen nodes</p>
    <div className="flex flex-wrap gap-2">
      {(["svg","png","pdf","txt"] as const).map(format =>
        <button key={format} type="button" disabled={busy} onClick={() => download(format)}
          className="rounded-md border px-2 py-1.5 hover:bg-indigo-500/10 disabled:opacity-50">
          {format === "txt" ? "Full scan report (.txt)" : format.toUpperCase()}
        </button>)}
    </div>
    <p role="status" className="max-w-64 pt-1">{busy ? "Preparing download…" : message}</p>
  </details>;
}
