"use client";
import { memo, useMemo } from "react";
import ReactFlow, {
  Controls,
  Handle,
  Position,
  MarkerType,
  BaseEdge,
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
  Project: "#252642",
  Interface: "#1e2a43",
  API: "#302240",
  Middleware: "#412323",
  Service: "#1e3139",
  Logic: "#42291f",
  Storage: "#1f312a",
};
const palette = ["#1e2a43", "#402d20", "#1f312a", "#302240", "#412323"];
const topics: [RegExp, typeof Boxes, string, number][] = [
  [/auth|sign in|login/i, KeyRound, "#93c5fd", 0],
  [/payment|donat/i, CreditCard, "#fbc47c", 1],
  [/user|volunteer/i, Users, "#87e4b5", 2],
  [/events?|calendar/i, CalendarDays, "#c9b2ff", 3],
  [/chat/i, MessageSquare, "#93c5fd", 0],
  [/summar/i, FileText, "#87e4b5", 2],
];
function shape(role: string) {
  if (role === "API" || role === "Middleware")
    return { clipPath: "polygon(8% 0,92% 0,100% 50%,92% 100%,8% 100%,0 50%)" };
  if (role === "Storage") return { borderRadius: "50% / 16%" };
  return { borderRadius: role === "Interface" || role === "Service" ? 60 : 21 };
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
const width = 220;
function caption(block: Block) {
  const { title, role } = block;
  if (role === "API" && !/\bapi\b/i.test(title)) return title + " API";
  if (role === "Interface" && !/\b(page|form|screen|panel|button|modal|view)\b/i.test(title))
    return title + " screen";
  if (role === "Service" && !/\b(service|client|provider|gateway)\b/i.test(title)) return title + " service";
  return title;
}

function Tile({ data, selected }: NodeProps<{ block: Block; overview: boolean; height: number }>) {
  const { block: b, overview, height } = data;
  const topic = b.feature ? topics.find(([pattern]) => pattern.test(b.title)) : undefined;
  const Icon = b.feature ? (topic?.[1] ?? Boxes) : FolderGit2;
  const neutral = overview && !b.feature && b.role !== "Project";
  const color = neutral
    ? "#1e2126"
    : b.feature
      ? palette[topic?.[3] ?? (b.tint ?? 0) % palette.length]
      : (colors[b.role] ?? "#272a31");
  const role = neutral && b.role !== "Storage" ? "Module" : b.role;
  const storage = role === "Storage";
  const label = caption(b);
  return (
    <div
      title={[b.title, b.subtitle, ...(b.paths.length === 1 ? b.paths : [])].join(" · ")}
      style={{ width, height }}
      className="relative cursor-pointer text-white hover:brightness-125"
    >
      <div
        className="absolute inset-0"
        style={{ ...shape(role), background: selected ? "#93c5fd" : "#ffffff30" }}
      />
      <div
        className="absolute inset-[1.5px] flex items-center justify-center gap-2 px-5 text-center font-semibold"
        style={{
          background: color,
          ...shape(role),
          paddingTop: storage ? 12 : 0,
          fontSize: label.length > 19 ? 16 : 18,
        }}
      >
        {storage && (
          <div className="absolute inset-x-0 top-0 h-[32%] rounded-[50%] border-b border-white/15" />
        )}
        {(b.feature || b.role === "Project") && (
          <Icon size={20} className="shrink-0" color={topic?.[2] ?? "#b9baff"} />
        )}
        <span className="line-clamp-2 break-words leading-tight [overflow-wrap:anywhere]">{label}</span>
      </div>
      {[Position.Top, Position.Bottom].map((pos) => (
        <Handle
          key={pos}
          type={pos === Position.Top ? "target" : "source"}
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
type WireData = { arrow: Arrow; show: boolean; start: number; end: number; lane: number };
function Wire(p: EdgeProps<WireData>) {
  const { arrow, show, start, end, lane } = p.data!;
  const x = p.sourceX + start,
    y = p.sourceY - 3,
    u = p.targetX + end,
    v = p.targetY - 5;
  const mid = y + (v - y) * lane;
  const r = Math.min(10, Math.abs(u - x) / 2, Math.abs(mid - y) / 2, Math.abs(v - mid) / 2);
  const d = Math.sign(u - x);
  const path =
    Math.abs(u - x) < 1
      ? `M${x},${y} L${u},${v}`
      : `M${x},${y} V${mid - r} Q${x},${mid} ${x + d * r},${mid} H${u - d * r} Q${u},${mid} ${u},${mid + r} V${v}`;
  const label = arrow.label.length > 23 ? arrow.label.slice(0, 21) + "…" : arrow.label;
  return (
    <BaseEdge
      id={p.id}
      path={path}
      style={p.style}
      markerEnd={p.markerEnd}
      interactionWidth={18}
      label={show || p.selected ? label : undefined}
      labelX={u}
      labelY={y + (v - y) * (Math.abs(u - x) < 1 ? 0.5 : 0.68)}
      labelStyle={{ fill: "#9ccffc", fontSize: 16, fontWeight: 600 }}
      labelBgStyle={{ fill: "#03111c", stroke: "#214566", strokeWidth: 1.2, fillOpacity: 1 }}
      labelBgPadding={[14, 7]}
      labelBgBorderRadius={20}
    />
  );
}
const nodeTypes = { tile: Tile };
const edgeTypes = { wire: Wire };

function layout(model: Diagram) {
  const nodes: Node[] = [];
  const places = new Map<string, { id: string; x: number; row: number }>();
  const overview = model.rows[0]?.blocks[0]?.role === "Project";
  const leaves = model.rows.at(-1)?.blocks.length ?? 0;
  const step = overview ? 260 : 280;
  let y = 0;
  model.rows.forEach(({ blocks }, row) => {
    const height = overview ? 84 : blocks.some((b) => b.role === "Storage") ? 88 : 60;
    blocks.forEach((block, col) => {
      const id = "tile-" + row + "-" + col;
      // Keep the main path over the leftmost branch on wide forks.
      const x =
        !overview && leaves >= 3 && blocks.length === 1
          ? (-(leaves - 1) * step) / 2 + width / 4
          : (col - (blocks.length - 1) / 2) * step;
      places.set(block.id, { id, x, row });
      nodes.push({
        id,
        type: "tile",
        position: { x: x - width / 2, y },
        data: { block, overview, height },
        ariaLabel: caption(block) + " · " + block.subtitle,
        draggable: true,
        zIndex: 2,
      });
    });
    y += height + (overview ? 108 : row === model.rows.length - 2 && leaves > 1 ? 166 : 134);
  });
  const center = (id: string) => places.get(id)!.x;
  // Reuse a horizontal track only when the two spans are disjoint.
  const tracks = new Map<number, [number, number][][]>();
  const edges: Edge<WireData>[] = model.arrows.map((arrow, i) => {
    const a = places.get(arrow.from)!,
      b = places.get(arrow.to)!;
    const outgoing = model.arrows
      .filter((e) => e.from === arrow.from)
      .sort((l, r) => center(l.to) - center(r.to));
    const incoming = model.arrows
      .filter((e) => e.to === arrow.to)
      .sort((l, r) => center(l.from) - center(r.from));
    const port = (list: Arrow[]) => width * 0.8 * ((list.indexOf(arrow) + 1) / (list.length + 1) - 0.5);
    const start = port(outgoing),
      end = port(incoming);
    const right = b.x + end > a.x + start;
    const order = right ? outgoing.length - 1 - outgoing.indexOf(arrow) : outgoing.indexOf(arrow);
    let lane = 0.15 + (0.28 * order) / Math.max(1, outgoing.length - 1);
    if (overview) {
      const row = a.row;
      const lanes = tracks.get(row) ?? [];
      const left = Math.min(a.x + start, b.x + end),
        high = Math.max(a.x + start, b.x + end);
      let track = lanes.findIndex((spans) => spans.every(([l, h]) => high + 16 < l || left > h + 16));
      if (track < 0) {
        track = lanes.length;
        lanes.push([]);
      }
      lanes[track].push([left, high]);
      tracks.set(row, lanes);
      lane = 0.19 + (0.62 * track) / Math.max(4, track + 1);
    }
    const color = "#98999d";
    return {
      id: "wire-" + i,
      source: a.id,
      target: b.id,
      type: "wire",
      data: { arrow, show: !overview, start, end, lane },
      sourceHandle: Position.Bottom,
      targetHandle: Position.Top,
      ariaLabel: arrow.label || "Suggested feature",
      focusable: !!arrow.links.length,
      selectable: !!arrow.links.length,
      style: { stroke: color, strokeWidth: 1.6, strokeDasharray: arrow.inferred ? "6 4" : undefined },
      markerEnd: { type: MarkerType.Arrow, color, width: 13, height: 13 },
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
      className="bg-white dark:bg-[#11172a]"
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
      fitViewOptions={{ padding: 0.11, maxZoom: 1.25 }}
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
      <Controls showInteractive={false} className="max-sm:!m-1 max-sm:!flex max-sm:!flex-row" />
    </ReactFlow>
  );
}
