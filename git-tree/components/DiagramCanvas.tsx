"use client";
import { memo, useMemo } from "react";
import ReactFlow, {
  Background,
  Controls,
  Handle,
  Position,
  MarkerType,
  BaseEdge,
  getBezierPath,
  type NodeProps,
  type Node,
  type Edge,
  type EdgeProps,
} from "reactflow";
import "reactflow/dist/style.css";
import {
  Boxes,
  CreditCard,
  CalendarDays,
  KeyRound,
  Users,
  MessageSquare,
  FileText,
  Database,
  Monitor,
  Server,
  FolderGit2,
  ShieldCheck,
  Workflow,
  FileCode2,
  Layers3,
} from "lucide-react";
import type { Diagram, Block, Arrow } from "@/lib/diagrams";

const colors: Record<string, string> = {
  Project: "#6366f1",
  Interface: "#0284c7",
  API: "#9333ea",
  Middleware: "#e11d48",
  Service: "#d97706",
  Logic: "#4f46e5",
  Storage: "#059669",
};
const palette = ["#2563eb", "#059669", "#d97706", "#9333ea", "#db2777"];
const icons: Record<string, typeof Boxes> = {
  Project: FolderGit2,
  Feature: Boxes,
  Interface: Monitor,
  API: Server,
  Storage: Database,
  Middleware: ShieldCheck,
  Service: Layers3,
  Logic: Workflow,
};
const width = 206,
  height = 86;

function Tile({ data, selected }: NodeProps<{ block: Block; color: string }>) {
  const { block: b, color } = data;
  const Icon = b.feature
    ? /auth|sign in|login/i.test(b.feature)
      ? KeyRound
      : /payment|donat/i.test(b.feature)
        ? CreditCard
        : /events?|calendar/i.test(b.feature)
          ? CalendarDays
          : /user|volunteer/i.test(b.feature)
            ? Users
            : /chat/i.test(b.feature)
              ? MessageSquare
              : /summar/i.test(b.feature)
                ? FileText
                : Boxes
    : (icons[b.role] ?? FileCode2);
  return (
    <div
      style={{
        width,
        height,
        borderColor: color,
        boxShadow: selected || b.current ? "0 0 0 4px " + color + "50" : undefined,
      }}
      className="relative overflow-hidden rounded-xl border bg-white text-slate-900 shadow-md dark:bg-[#121d33] dark:text-white"
    >
      <div className="absolute inset-0" style={{ background: color + "16" }} />
      <div className="relative flex h-full items-center gap-3 px-3">
        <span
          className={
            "grid size-9 shrink-0 place-items-center rounded-lg text-white " +
            (b.current ? "current-step" : "")
          }
          style={{ background: color }}
        >
          <Icon size={19} />
        </span>
        <div className="min-w-0" title={b.paths.length === 1 ? b.paths[0] : b.title}>
          <div className="truncate text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-300">
            {b.step ? "Step " + b.step + " · " : ""}
            {b.role}
          </div>
          <div className="truncate text-sm font-bold">{b.title}</div>
          <div className="truncate text-[11px] text-slate-600 dark:text-slate-300">{b.subtitle}</div>
        </div>
      </div>
      {[Position.Top, Position.Bottom, Position.Left, Position.Right].map((pos) => (
        <Handle
          key={pos}
          type={pos === Position.Top || pos === Position.Left ? "target" : "source"}
          id={pos}
          position={pos}
          style={{ opacity: 0 }}
        />
      ))}
    </div>
  );
}
function Band({ data }: NodeProps<{ title: string; color: string; width: number }>) {
  return (
    <div
      className="rounded-2xl border px-4 py-2 text-xs font-semibold uppercase tracking-widest text-slate-600 dark:text-slate-200"
      style={{
        width: data.width,
        height: 140,
        borderColor: data.color + "80",
        backgroundColor: data.color + "10",
      }}
    >
      {data.title}
    </div>
  );
}

type WireData = { arrow: Arrow; route: "direct" | "outer" | "loop"; outside: number; show: boolean };
function Wire(p: EdgeProps<WireData>) {
  const { sourceX: x, sourceY: y, targetX: u, targetY: v } = p;
  const { arrow, route, outside, show } = p.data!;
  let [path, lx, ly] = getBezierPath(p);
  if (route === "outer") {
    path = `M${x},${y} H${outside} V${v - 84} H${u - 22} V${v} H${u}`;
    lx = outside;
    ly = (y + v) / 2;
  } else if (route === "loop") {
    const top = y + height / 2 + 28;
    path = `M${x},${y} h14 V${top} H${u - 14} V${v} H${u}`;
    lx = (x + u) / 2;
    ly = top;
  }
  const label = arrow.label.length > 25 ? arrow.label.slice(0, 23) + "…" : arrow.label;
  return (
    <BaseEdge
      id={p.id}
      path={path}
      style={p.style}
      markerEnd={p.markerEnd}
      interactionWidth={20}
      label={show || p.selected ? label : undefined}
      labelX={lx}
      labelY={ly}
      labelStyle={{ fill: "#e0e7ff", fontSize: 11, fontWeight: 600 }}
      labelBgStyle={{ fill: "#283451", fillOpacity: 1 }}
      labelBgPadding={[6, 4]}
      labelBgBorderRadius={5}
    />
  );
}
const nodeTypes = { tile: Tile, band: Band };
const edgeTypes = { wire: Wire };

function layout(model: Diagram) {
  const nodes: Node[] = [];
  const places = new Map<string, { id: string; row: number }>();
  const span = Math.max(...model.rows.map((row) => row.blocks.length), 1) * 264;
  const layered = model.rows.some((row) => row.title);
  model.rows.forEach(({ title, blocks }, row) => {
    const y = row * (layered ? 218 : 184);
    if (title)
      nodes.push({
        id: "band" + row,
        type: "band",
        position: { x: -span / 2 - 10, y: y - 38 },
        data: { title, color: colors[blocks[0].role] ?? "#64748b", width: span + 20 },
        selectable: false,
        draggable: false,
        focusable: false,
        zIndex: -2,
        style: { pointerEvents: "none" },
      });
    blocks.forEach((block, col) => {
      const id = "tile-" + row + "-" + col;
      places.set(block.id, { id, row });
      const color =
        block.role === "Feature" ? palette[col % palette.length] : (colors[block.role] ?? "#64748b");
      nodes.push({
        id,
        type: "tile",
        position: { x: (col - (blocks.length - 1) / 2) * 264 - width / 2, y },
        data: { block, color },
        ariaLabel: block.title + " · " + block.subtitle,
        draggable: !layered,
        zIndex: 2,
      });
    });
  });
  const edges: Edge<WireData>[] = model.arrows.map((arrow, i) => {
    const a = places.get(arrow.from)!,
      b = places.get(arrow.to)!;
    const route = a.row === b.row ? "loop" : a.row + 1 === b.row ? "direct" : "outer";
    const color = arrow.active ? "#818cf8" : arrow.inferred ? "#d97706" : "#8494b0";
    return {
      id: "wire-" + i,
      source: a.id,
      target: b.id,
      type: "wire",
      data: {
        arrow,
        route,
        outside: span / 2 + 30 + i * 4,
        show: route === "direct" && model.arrows.filter((e) => e.label).length <= 7,
      },
      sourceHandle: route === "direct" ? Position.Bottom : Position.Right,
      targetHandle: route === "direct" ? Position.Top : Position.Left,
      ariaLabel: arrow.label || "Suggested feature",
      focusable: !!arrow.links.length,
      selectable: !!arrow.links.length,
      style: {
        stroke: color,
        strokeWidth: arrow.active ? 3 : 1.7,
        strokeDasharray: arrow.inferred ? "6 5" : undefined,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 17, height: 17 },
    };
  });
  return { nodes, edges };
}
export default memo(function DiagramCanvas({
  model,
  playing,
  onBlock,
  onArrow,
}: {
  model: Diagram;
  playing: boolean;
  onBlock: (b: Block) => void;
  onArrow: (a: Arrow) => void;
}) {
  const { nodes, edges } = useMemo(() => layout(model), [model]);
  return (
    <ReactFlow
      className={playing ? "motion-safe:[&_.current-step]:animate-pulse" : ""}
      onKeyDownCapture={(event) => {
        if (event.key !== "Enter" || !(event.target instanceof Element)) return;
        const id = event.target.closest(".react-flow__node, .react-flow__edge")?.getAttribute("data-id");
        if (!id) return;
        const block = nodes.find((n) => n.id === id)?.data.block;
        const arrow = edges.find((e) => e.id === id)?.data?.arrow;
        if (block || arrow?.links.length) {
          event.preventDefault();
          event.stopPropagation();
          if (block) onBlock(block);
          else if (arrow) onArrow(arrow);
        }
      }}
      defaultNodes={nodes}
      defaultEdges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      fitViewOptions={{ padding: 0.16, maxZoom: 1.15 }}
      minZoom={0.18}
      maxZoom={2.5}
      nodesConnectable={false}
      deleteKeyCode={null}
      onNodeClick={(_, n) => {
        if (n.data.block) onBlock(n.data.block);
      }}
      onEdgeClick={(_, e) => {
        if (e.data.arrow.links.length) onArrow(e.data.arrow);
      }}
    >
      <Background color="#64748b55" gap={22} size={1.2} />
      <Controls showInteractive={false} className="max-sm:!m-1 max-sm:!flex max-sm:!flex-row" />
    </ReactFlow>
  );
});
