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
  ArrowRight,
  ArrowDown,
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
import { roleNames, type Diagram, type Block, type Arrow } from "@/lib/diagrams";

const colors: Record<string, string> = {
  Project: "#4f46d6",
  Interface: "#1465c8",
  API: "#7436c6",
  Middleware: "#be244b",
  Service: "#087687",
  Logic: "#b64b0c",
  Storage: "#047553",
};
const palette = ["#1e61d2", "#047553", "#b64b0c", "#7937bf", "#ba2559"];
function shape(role: string) {
  switch (role) {
    case "Project":
      return { borderRadius: 60 };
    case "Storage":
      return { borderRadius: "50% / 17%" };
    case "Interface":
      return { borderRadius: 9 };
    case "API":
      return { clipPath: "polygon(8% 0,92% 0,100% 50%,92% 100%,8% 100%,0 50%)" };
    case "Middleware":
      return { clipPath: "polygon(9% 0,91% 0,100% 50%,91% 100%,9% 100%,0 50%)" };
    case "Service":
      return { borderRadius: "28px 6px" };
    case "Logic":
      return { borderRadius: 4 };
    default:
      return { borderRadius: 18 };
  }
}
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
        background: color,
        ...shape(b.role),
        boxShadow: selected || b.current ? "0 0 0 4px " + color + "50" : undefined,
      }}
      className="relative overflow-hidden text-white shadow-md"
    >
      {b.role === "Storage" && (
        <div className="absolute -top-3 h-7 w-full rounded-[50%] border border-white/50 bg-white/15" />
      )}
      {b.role === "Interface" && (
        <div className="absolute inset-x-0 top-0 h-3 bg-black/20 pl-3 text-xs leading-3 tracking-widest">
          •••
        </div>
      )}
      <div className="flex h-full items-center gap-2 px-5 pt-1">
        <Icon className="shrink-0" size={22} />
        <div className="min-w-0" title={b.paths.length === 1 ? b.paths[0] : b.title}>
          <div className="truncate text-[10px] font-semibold uppercase tracking-wider text-white/90">
            {b.step ? b.step + " · " : ""}
            {roleNames[b.role] ?? b.role}
          </div>
          <div className="truncate text-[15px] font-bold">{b.title}</div>
          <div className="truncate text-xs text-white/95">{b.subtitle}</div>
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
type Actions = { model: Diagram; onBlock: (b: Block) => void; onArrow: (a: Arrow) => void };
function Layers({ model, onBlock, onArrow }: Actions) {
  return (
    <div className="h-full overflow-auto p-3 sm:p-5">
      <div className="mx-auto max-w-4xl">
        {model.rows.map(({ title, blocks }, index) => {
          const block = blocks[0],
            color = colors[block.role] ?? "#475569",
            Icon = icons[block.role] ?? FileCode2;
          const next = model.rows[index + 1]?.blocks[0];
          const links = model.arrows.filter((a) => a.from === block.id);
          const down = links.find((a) => a.to === next?.id);
          const other = links.filter((a) => a !== down);
          return (
            <div key={block.id}>
              <div
                className="flex flex-wrap items-center gap-3 rounded-2xl border p-3"
                style={{ background: color + "15", borderColor: color + "80" }}
              >
                <button
                  onClick={() => onBlock(block)}
                  style={{ background: color, ...shape(block.role) }}
                  className="flex min-h-16 w-44 shrink-0 items-center justify-center gap-2 px-4 text-white hover:brightness-110"
                >
                  <Icon size={20} />
                  <span>
                    <strong>{block.title}</strong>
                    <span className="block text-xs">{block.subtitle}</span>
                  </span>
                </button>
                <div className="min-w-36 flex-1">
                  <p className="font-medium">{title}</p>
                  <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-600 dark:text-slate-300">
                    {block.paths.slice(0, 2).map((file) => (
                      <button
                        key={file}
                        title={file}
                        className="max-w-44 truncate hover:underline"
                        onClick={() => onBlock({ ...block, title: file, paths: [file] })}
                      >
                        {file.split("/").slice(-2).join("/")}
                      </button>
                    ))}
                    {block.paths.length > 2 && (
                      <button className="underline" onClick={() => onBlock(block)}>
                        +{block.paths.length - 2} more
                      </button>
                    )}
                  </div>
                </div>
                {other.length > 0 && (
                  <div className="flex max-w-64 flex-wrap gap-1">
                    {other.map((a) => (
                      <button
                        key={a.to}
                        className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs hover:underline dark:border-white/15 dark:bg-slate-900"
                        onClick={() => onArrow(a)}
                      >
                        <ArrowRight size={14} />
                        {a.to === a.from ? "Within layer" : (roleNames[a.to] ?? a.to)} · {a.links.length}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {down ? (
                <button
                  className="mx-auto flex items-center gap-2 py-2 text-xs font-semibold hover:underline"
                  onClick={() => onArrow(down)}
                >
                  <ArrowDown size={18} />
                  {down.inferred ? "Possible API requests" : down.label} · {roleNames[down.to] ?? down.to}
                </button>
              ) : (
                <div className="h-3" />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
type WireData = { arrow: Arrow; show: boolean };
function Wire(p: EdgeProps<WireData>) {
  const { arrow, show } = p.data!;
  const [path, lx, ly] = getBezierPath(p);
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
      labelStyle={{ fill: "#e0e7ff", fontSize: 12, fontWeight: 600 }}
      labelBgStyle={{ fill: "#283451", fillOpacity: 1 }}
      labelBgPadding={[6, 4]}
      labelBgBorderRadius={5}
    />
  );
}
const nodeTypes = { tile: Tile };
const edgeTypes = { wire: Wire };

function layout(model: Diagram) {
  const nodes: Node[] = [];
  const places = new Map<string, { id: string; row: number }>();
  model.rows.forEach(({ blocks }, row) => {
    const y = row * 172;
    blocks.forEach((block, col) => {
      const id = "tile-" + row + "-" + col;
      places.set(block.id, { id, row });
      const color =
        block.role === "Feature"
          ? palette[(block.tint ?? col) % palette.length]
          : (colors[block.role] ?? "#64748b");
      nodes.push({
        id,
        type: "tile",
        position: { x: (col - (blocks.length - 1) / 2) * 264 - width / 2, y },
        data: { block, color },
        ariaLabel: block.title + " · " + block.subtitle,
        draggable: true,
        zIndex: 2,
      });
    });
  });
  const edges: Edge<WireData>[] = model.arrows.map((arrow, i) => {
    const a = places.get(arrow.from)!,
      b = places.get(arrow.to)!;
    const color = arrow.inferred ? "#e69c38" : arrow.active ? "#818cf8" : "#8494b0";
    return {
      id: "wire-" + i,
      source: a.id,
      target: b.id,
      type: "wire",
      data: { arrow, show: model.arrows.filter((e) => e.label).length <= 7 },
      sourceHandle: Position.Bottom,
      targetHandle: Position.Top,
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
export default memo(function DiagramCanvas(props: Actions) {
  if (props.model.rows[0]?.title) return <Layers {...props} />;
  return <Network {...props} />;
});
function Network({ model, onBlock, onArrow }: Actions) {
  const { nodes, edges } = useMemo(() => layout(model), [model]);
  return (
    <ReactFlow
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
}
