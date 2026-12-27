import type { GitTreeItem, FileNodeData } from "@/types";
import type { Node, Edge } from "reactflow";

const IGNORED_PATTERNS = [
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "coverage",
  ".vercel",
];

const IGNORED_EXTENSIONS = [
  "png", "jpg", "jpeg", "gif", "svg", "ico", "webp", "bmp",
];

function isIgnored(path: string): boolean {
  const matchesPattern = path.split("/").some((segment) => IGNORED_PATTERNS.includes(segment));
  const ext = path.split(".").pop()?.toLowerCase() || "";
  const matchesExtension = IGNORED_EXTENSIONS.includes(ext);
  return matchesPattern || matchesExtension;
}

function getExtension(path: string): string {
  const parts = path.split(".");
  return parts.length > 1 ? parts[parts.length - 1] : "";
}

export function buildTreeGraph(
  items: GitTreeItem[],
  maxDepth: number = Infinity
): { nodes: Node<FileNodeData>[]; edges: Edge[] } {
  const nodes: Node<FileNodeData>[] = [];
  const edges: Edge[] = [];
  const addedPaths = new Set<string>();

  // Bucket by depth instead of repeatedly splitting paths in an O(n log n) sort.
  const buckets = new Map<number, { item: GitTreeItem; segments: string[] }[]>();
  const childCounts = new Map<string, number>();
  for (const item of items) {
    if (isIgnored(item.path)) continue;
    const segments = item.path.split("/");
    const depth = segments.length;
    if (depth > maxDepth) continue;
    const bucket = buckets.get(depth) ?? [];
    bucket.push({ item, segments });
    buckets.set(depth, bucket);
    if (depth > 1) {
      const parent = segments.slice(0, -1).join("/");
      childCounts.set(parent, (childCounts.get(parent) || 0) + 1);
    }
  }
  const levelCounts: Record<number, number> = {};
  const filtered = [...buckets.keys()].sort((a, b) => a - b).flatMap(depth => buckets.get(depth)!);
  filtered.forEach(({ item, segments }) => {
    if (addedPaths.has(item.path)) return;
    addedPaths.add(item.path);

    const depth = segments.length;
    const label = segments[segments.length - 1];

    levelCounts[depth] = (levelCounts[depth] || 0) + 1;
    const yPos = depth * 140;
    const xPos = levelCounts[depth] * 200;

    nodes.push({
      id: item.path,
      type: "fileNode",
      position: { x: xPos, y: yPos },
      data: {
        label,
        fullPath: item.path,
        fileType: item.type,
        extension: getExtension(label),
        childCount: item.type === "tree" ? childCounts.get(item.path) || 0 : undefined,
      },
    });

    if (segments.length > 1) {
      const parentPath = segments.slice(0, -1).join("/");
      if (addedPaths.has(parentPath)) {
        edges.push({
          id: `${parentPath}->${item.path}`,
          source: parentPath,
          target: item.path,
          type: "smoothstep",
        });
      }
    }
  });

  return { nodes, edges };
}
