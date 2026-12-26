import dagre from "dagre";
import type { Node, Edge } from "reactflow";
import type { FileNodeData } from "@/types";

const NODE_WIDTH = 160;
const NODE_HEIGHT = 50;

// File trees have a single parent per item and bounded depth. Place each
// leaf once and center folders over their children without a graph solver.
export function layoutTree(nodes: Node<FileNodeData>[], edges: Edge[]) {
  const children = new Map<string, string[]>();
  const nested = new Set<string>();
  for (const { source, target } of edges) {
    const siblings = children.get(source) ?? [];
    siblings.push(target);
    children.set(source, siblings);
    nested.add(target);
  }

  let nextX = 0;
  const positions = new Map<string, { x: number; y: number }>();
  function place(id: string, depth: number): number {
    const branch = children.get(id);
    let x = nextX;
    if (branch) {
      const left = place(branch[0], depth + 1);
      let right = left;
      for (let i = 1; i < branch.length; i++) right = place(branch[i], depth + 1);
      x = (left + right) / 2;
    } else {
      nextX += NODE_WIDTH + 60;
    }
    positions.set(id, { x, y: depth * (NODE_HEIGHT + 100) });
    return x;
  }
  for (const node of nodes) if (!nested.has(node.id)) place(node.id, 0);
  return { nodes: nodes.map(node => ({ ...node, position: positions.get(node.id)! })), edges };
}

export function layoutGraph(
  nodes: Node<FileNodeData>[],
  edges: Edge[],
  direction: "TB" | "LR" = "TB"
): { nodes: Node<FileNodeData>[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: direction, nodesep: 60, ranksep: 100 });
  g.setDefaultEdgeLabel(() => ({}));

  nodes.forEach((node) => {
    g.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  });

  edges.forEach((edge) => {
    g.setEdge(edge.source, edge.target);
  });

  dagre.layout(g);

  const layoutedNodes = nodes.map((node) => {
    const { x, y } = g.node(node.id);
    return {
      ...node,
      position: { x: x - NODE_WIDTH / 2, y: y - NODE_HEIGHT / 2 },
    };
  });

  return { nodes: layoutedNodes, edges };
}
