import type { Node, Edge } from "reactflow";
import type { FileNodeData } from "@/types";
import { indexScan } from "./simulation";
import { architectureInsights } from "./architectureInsights";

export type Graph = {
  nodes: Node<FileNodeData>[];
  edges: Edge[];
  mode: "tree" | "dependency";
  project: string;
};

function escapeXml(text: string) {
  return text.replace(/[\u0000-\u001f&<>"]/gu, c => {
    switch (c) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return " ";
    }
  });
}

export function diagram({ nodes, edges, mode, project }: Graph) {
  if (!nodes.length) throw new Error("No files to export.");
  const points = new Map(nodes.map(n => [n.id, n.position]));
  const xs = nodes.map(n => n.position.x);
  const ys = nodes.map(n => n.position.y);
  const x = Math.floor(Math.min(...xs)) - 36;
  const y = Math.floor(Math.min(...ys)) - 100;
  const width = Math.max(600, Math.ceil(Math.max(...xs)) - x + 196);
  const height = Math.ceil(Math.max(...ys)) - y + 90;
  const title = project + (mode === "tree" ? " / File tree" : " / Dependencies");
  const paths = edges.map(edge => {
    const a = points.get(edge.source), b = points.get(edge.target);
    if (!a || !b) return "";
    const link = edge.data?.connection;
    const inferred = link?.http?.length && !link.imported;
    const mid = (a.y + 50 + b.y) / 2;
    const path = b.y > a.y + 50
      ? `M${a.x+80} ${a.y+50} C${a.x+80} ${mid} ${b.x+80} ${mid} ${b.x+80} ${b.y}`
      : `M${a.x+160} ${a.y+25} C${a.x+200} ${a.y+25} ${b.x+200} ${b.y+25} ${b.x+160} ${b.y+25}`;
    return `<path d="${path}" fill="none" stroke-width="2" ${inferred ? 'stroke="#b45309" stroke-dasharray="6 4"' : 'stroke="#64748b"'} marker-end="url(#arrow)"/>`;
  });
  const cards = nodes.map(({data, position: p}) => {
    const folder = data.fileType === "tree";
    const chars = Array.from(data.label);
    const label = chars.length > 19 ? [...chars.slice(0,10), "…", ...chars.slice(-8)].join("") : data.label;
    return `<g transform="translate(${p.x} ${p.y})"><title>${escapeXml(data.fullPath)}</title>
      <rect width="160" height="50" rx="9" fill="${folder ? "#e0e7ff" : "#fff"}" stroke="${data.businessMatch ? "#059669" : "#818cf8"}"/>
      <text x="80" y="30" text-anchor="middle" font-family="monospace" font-size="12">${escapeXml(label)}</text></g>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}" font-family="sans-serif" fill="#172554">
    <defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="6" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#64748b"/></marker></defs>
    <rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#f8fafc"/>
    <text x="${x+36}" y="${y+36}" font-size="17" font-weight="bold">${escapeXml(title.slice(0,55))}</text>
    <text x="${x+36}" y="${y+60}" font-size="12">Git-Tree · ${nodes.length} items · Current view${mode === "dependency" ? " · Dashed lines indicate possible API requests" : ""}</text>
    ${paths.join("")}${cards.join("")}</svg>`;
  return { svg, width, height };
}

export function projectReport({ nodes, edges, mode, project }: Graph) {
  const files = nodes.filter(n => n.data.fileType === "blob");
  const lines = ["Git-Tree project report", project, "", "Full loaded " + mode + " scan, independent of display filters.",
    "Scans can be incomplete. Dependencies do not prove runtime behavior.", "", "Files: " + files.length];
  const types = new Map<string, number>();
  for (const file of files) {
    const ext = file.data.extension || "(no extension)";
    types.set(ext, (types.get(ext) ?? 0) + 1);
  }
  lines.push("", "File types", ...Array.from(types, ([ext,n]) => ext + ": " + n).sort());
  if (mode === "dependency") {
    const stats = architectureInsights(indexScan(nodes, edges.map(e => e.data.connection)));
    lines.push("", "Imports: " + stats.imports, "Circular groups: " + stats.cycles.length,
      ...stats.cycles.map(c => c.example.join(" → ")), "", "Shared dependencies (reachable callers)",
      ...stats.shared.map(s => s.file + ": " + s.affected), "", "Connected modules (neighbors)",
      ...stats.coupled.map(s => s.file + ": " + s.neighbors));
  }
  return [...lines, "", "File inventory", ...files.map(f => f.data.fullPath).sort()].join("\n");
}
