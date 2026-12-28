"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactFlow, {
  Background,
  MarkerType,
  MiniMap,
  type Node,
  type Edge,
  type ReactFlowInstance,
} from "reactflow";
import "reactflow/dist/style.css";
import { Maximize2, Move, RotateCcw, SlidersHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import FileNode from "./FileNode";
import type { FileNodeData } from "@/types";
import { layoutGraph, layoutTree } from "@/lib/layoutGraph";
import { ConnectionDetails, relationshipLabel } from "./ConnectionDetails";
import { dependencyFeatureLabels } from "@/lib/dependencyFeatures";
import type { Connection } from "@/lib/featureMap";
import type { BusinessFocus } from "./BusinessLens";

interface GraphCanvasProps {
  nodes: Node<FileNodeData>[];
  edges: Edge[];
  mode: "tree" | "dependency";
  onNodeClick: (path: string) => void;
  activeFeature?: string;
  onFeatureChange?: (feature: string) => void;
  businessFocus?: BusinessFocus | null;
}

const nodeTypes = { fileNode: FileNode };

export default memo(function GraphCanvas({ nodes, edges, mode, onNodeClick, activeFeature = "all", onFeatureChange, businessFocus }: GraphCanvasProps) {
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [hiddenExtensions, setHiddenExtensions] = useState<Set<string>>(new Set());
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [kind, setKind] = useState("all");
  const flowRef = useRef<ReactFlowInstance | null>(null);
  const isTreeView = mode === "tree";

  const fileExtensions = useMemo(
    () => Array.from(new Set(nodes.filter((node) => node.data.fileType === "blob").map((node) => node.data.extension || "[no extension]"))).sort(),
    [nodes]
  );

  const focusedIds = useMemo(() => {
    if (isTreeView || businessFocus || activeFeature === "all") return null;
    const matches = new Set(nodes.filter(({data:{profile,feature}}) => {
      if (!profile) return false;
      if (activeFeature === "shared") return profile.supports.length > 1;
      if (activeFeature.startsWith("role:")) return profile.role === activeFeature.slice(5);
      if (activeFeature.startsWith("signal:")) return feature === activeFeature.slice(7);
      return profile.direct.includes(activeFeature) || profile.supports.includes(activeFeature);
    }).map(node=>node.id));
    return matches;
  }, [nodes, activeFeature, businessFocus, isTreeView]);

  const filteredNodes = useMemo(() => {
    if (!isTreeView) {
      if (businessFocus) return nodes.filter(node => businessFocus.visible.has(node.id));
      if (!focusedIds) return nodes;
      const visible = new Set(focusedIds);
      for (const {source,target} of edges) {
        if (focusedIds.has(source)) visible.add(target);
        if (focusedIds.has(target)) visible.add(source);
      }
      return nodes.filter(node => visible.has(node.id));
    }
    if (hiddenExtensions.size === 0) return nodes;

    const visibleFileIds = nodes
      .filter((node) => node.data.fileType === "blob" && !hiddenExtensions.has(node.data.extension || "[no extension]"))
      .map((node) => node.id);
    const visibleFolderIds = new Set<string>();

    visibleFileIds.forEach((path) => {
      const segments = path.split("/");
      for (let index = 1; index < segments.length; index += 1) {
        visibleFolderIds.add(segments.slice(0, index).join("/"));
      }
    });

    return nodes.filter(
      (node) =>
        node.data.fileType === "blob"
          ? !hiddenExtensions.has(node.data.extension || "[no extension]")
          : visibleFolderIds.has(node.id)
    );
  }, [focusedIds, edges, businessFocus, hiddenExtensions, isTreeView, nodes]);

  const folderIds = useMemo(
    () => nodes.filter((node) => node.data.fileType === "tree").map((node) => node.id),
    [nodes]
  );

  const [page, setPage] = useState(0);
  const children = useMemo(() => {
    const map = new Map<string, typeof nodes>();
    if (isTreeView) for (const node of filteredNodes) {
      const parent = node.id.substring(0,node.id.lastIndexOf("/"));
      if (!map.has(parent)) map.set(parent,[]);
      map.get(parent)!.push(node);
    }
    return map;
  }, [filteredNodes,isTreeView]);
  const pageSize = 350;
  const { visibleTreeNodes, more, current } = useMemo(() => {
    if (!isTreeView) return {visibleTreeNodes:filteredNodes, more:false, current:0};
    const stack = [...(children.get("") ?? [])].reverse();
    const visible: typeof nodes = [];
    while (stack.length && visible.length <= (page+1)*pageSize) {
      const node = stack.pop()!;
      visible.push(node);
      if (!expandedFolders.has(node.id)) continue;
      const items = children.get(node.id) ?? [];
      for (let i=items.length-1; i>=0; i--) stack.push(items[i]);
    }
    const current = Math.min(page, Math.max(0,Math.ceil(visible.length/pageSize)-1));
    return {visibleTreeNodes:visible.slice(current*pageSize,(current+1)*pageSize), current, more:visible.length>(current+1)*pageSize};
  }, [children,expandedFolders,filteredNodes,isTreeView,page]);

  const visibleTreeNodeIds = useMemo(() => new Set(visibleTreeNodes.map((node) => node.id)), [visibleTreeNodes]);

  const laidOutGraph = useMemo(() => {
    const visibleEdges = edges.filter((edge) => {
      if (!visibleTreeNodeIds.has(edge.source) || !visibleTreeNodeIds.has(edge.target)) return false;
      if (isTreeView) return true;
      if (focusedIds && !focusedIds.has(edge.source) && !focusedIds.has(edge.target)) return false;
      const link: Connection = edge.data.connection;
      if (businessFocus) return link.imported;
      if (kind === "requests") return link.http.length > 0;
      if (kind === "calls") return link.calls.length > 0;
      return kind !== "imports" || link.imported;
    });
    return isTreeView ? layoutTree(visibleTreeNodes, visibleEdges) : layoutGraph(visibleTreeNodes, visibleEdges, "TB");
  }, [edges, visibleTreeNodeIds, visibleTreeNodes, isTreeView, businessFocus, kind, focusedIds]);

  const displayedNodes = useMemo(
    () => laidOutGraph.nodes.map((node) => ({
      ...node,
      style: focusedIds && !focusedIds.has(node.id) ? {opacity:0.55} : undefined,
      data: {
        ...node.data,
        expanded: isTreeView && expandedFolders.has(node.id),
        ...(businessFocus?.direct.has(node.id) ? { businessMatch: true } : {}),
      },
    })),
    [expandedFolders, isTreeView, laidOutGraph.nodes, businessFocus, focusedIds]
  );

  // React Flow owns live positions. Replace them only when the layout changes.
  useEffect(() => {
    flowRef.current?.setNodes(displayedNodes);
  }, [displayedNodes]);

  useEffect(() => {
    if (isTreeView) return;
    const frame = requestAnimationFrame(() => flowRef.current?.fitView({ padding: 0.3, duration: 200 }));
    return () => cancelAnimationFrame(frame);
  }, [businessFocus, activeFeature, kind, isTreeView]);

  const displayedEdges = useMemo(
    () => laidOutGraph.edges.map((edge) => ({
      ...edge,
      animated: false,
      className: laidOutGraph.edges.length <= 100 ? "animate-edge-in" : undefined,
      ...(isTreeView ? {} : {
        ariaLabel: `${edge.source} → ${edge.target} · ${relationshipLabel(edge.data.connection)}`,
        label: laidOutGraph.edges.length <= 18 || selectedEdgeId === edge.id ? relationshipLabel(edge.data.connection) : undefined,
        labelStyle: { fontSize: 10, fill: "#312e81" },
        labelBgStyle: { fill: "#eef2ff" },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#94a3b8" },
        style: {
          ...(edge.data.connection.http.length && !edge.data.connection.imported ? { strokeDasharray:"6 5", stroke:"#d97706" } : {}),
          ...(edge.id === selectedEdgeId ? { stroke:"#818cf8", strokeWidth:2.5 } : {}),
        },
      }),
    })),
    [isTreeView, laidOutGraph.edges, selectedEdgeId]
  );
  const selectedEdge = laidOutGraph.edges.find((edge) => edge.id === selectedEdgeId);

  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node<FileNodeData>) => {
      if (isTreeView && node.data.fileType === "tree") {
        setExpandedFolders((current) => {
          const next = new Set(current);
          if (next.has(node.id)) next.delete(node.id);
          else next.add(node.id);
          return next;
        });
        return;
      }
      onNodeClick(node.data.fullPath);
    },
    [isTreeView, onNodeClick]
  );

  const expandAll = useCallback(() => setExpandedFolders(new Set(folderIds)), [folderIds]);
  const collapseAll = useCallback(() => { setPage(0); setExpandedFolders(new Set()); }, []);
  const toggleExtension = useCallback((extension: string) => {
    setPage(0);
    setHiddenExtensions((current) => {
      const next = new Set(current);
      if (next.has(extension)) next.delete(extension);
      else next.add(extension);
      return next;
    });
  }, []);
  const resetLayout = useCallback(() => {
    flowRef.current?.setNodes(displayedNodes);
    setSelectedEdgeId(null);
    requestAnimationFrame(() => flowRef.current?.fitView({ padding: 0.25, duration: 300 }));
  }, [displayedNodes]);
  const handleEdgeClick = useCallback((_event: React.MouseEvent, edge: Edge) => {
    if (!isTreeView) setSelectedEdgeId(edge.id);
  }, [isTreeView]);

  const visibleExtensionCount = fileExtensions.filter((extension) => !hiddenExtensions.has(extension)).length;
  const filterKey = Array.from(hiddenExtensions).sort().join(",");
  const {features,roles} = useMemo(() => ({
    features: [...new Set(nodes.flatMap(node => node.data.profile?.direct ?? []))].sort(),
    roles: [...new Set(nodes.flatMap(node => node.data.profile?.role ?? []))].sort(),
  }), [nodes]);

  return (
    <div className="graph-surface h-full w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-950/5 dark:border-white/10 dark:bg-[#11172a] dark:shadow-black/30 [&_.react-flow__node.selected]:outline-2 [&_.react-flow__node.selected]:outline-indigo-600">
      <div className="absolute left-4 top-4 z-10 max-sm:max-h-[45%] max-sm:overflow-y-auto max-w-[calc(100%-2rem)] rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur dark:border-white/10 dark:bg-slate-900/95">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div>
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">{isTreeView ? "Folder-first view" : "Dependency view"}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isTreeView
                ? `Click a folder to show or hide its contents · ${visibleTreeNodes.length} of ${filteredNodes.length} filtered items visible`
                : `${filteredNodes.length} files · ${displayedEdges.length} connections`}
            </p>
            {(current>0 || more) && <div className="flex gap-3 text-xs">
              <button disabled={!current} onClick={()=>setPage(current-1)}>Previous</button>
              <span role="status">Partial tree · Page {current+1}</span>
              <button disabled={!more} onClick={()=>setPage(current+1)}>Next</button>
            </div>}
            {!isTreeView && <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Solid arrows show imports. Dashed arrows suggest API requests. Select a connection to see why.
            </p>}
          </div>
          {isTreeView && (
            <div className="flex gap-1.5">
              <button type="button" onClick={expandAll} className="rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500">Expand all</button>
              <button type="button" onClick={collapseAll} className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-white/15 dark:text-slate-300 dark:hover:bg-white/10">Collapse all</button>
            </div>
          )}
        </div>
        {isTreeView && fileExtensions.length > 0 && (
          <details className="relative mt-2 border-t border-slate-200 pt-2 dark:border-white/10">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[11px] font-semibold text-indigo-700 marker:hidden dark:text-indigo-300">
              <SlidersHorizontal size={13} /> File types ({visibleExtensionCount}/{fileExtensions.length})
            </summary>
            <div className="mt-2 max-h-44 space-y-1 overflow-y-auto pr-1">
              <div className="mb-2 flex gap-1.5">
                <button type="button" onClick={() => setHiddenExtensions(new Set())} className="rounded-md bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15">Show all</button>
                <button type="button" onClick={() => setHiddenExtensions(new Set(fileExtensions))} className="rounded-md bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15">Hide all</button>
              </div>
              {fileExtensions.map((extension) => (
                <label key={extension} className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-white/5">
                  <input
                    type="checkbox"
                    checked={!hiddenExtensions.has(extension)}
                    onChange={() => toggleExtension(extension)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-white/20"
                  />
                  <span>{extension === "[no extension]" ? extension : `.${extension}`}</span>
                </label>
              ))}
            </div>
          </details>
        )}
        {!isTreeView && businessFocus && <p className="mt-2 border-t border-slate-200 pt-2 text-[11px] font-medium text-emerald-700 dark:border-white/10 dark:text-emerald-300">Green outline: candidate file · other files: direct import neighbors</p>}
        {!isTreeView && !businessFocus && onFeatureChange && (
          <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-200 pt-2 text-xs text-slate-800 dark:border-white/10 dark:text-slate-100 [&_select]:max-w-full [&_select]:rounded-lg [&_select]:bg-slate-100 [&_select]:p-2 dark:[&_select]:bg-slate-800">
            <select aria-label="Filter by suggested feature or role" value={activeFeature} onChange={e=>{ onFeatureChange(e.target.value); setSelectedEdgeId(null); }}>
              <option value="all">All files</option>
              <optgroup label="Suggested features">{features.map(f=><option key={f}>{f}</option>)}</optgroup>
              <optgroup label="Technical roles">{roles.map(r=><option key={r} value={"role:"+r}>{r}</option>)}</optgroup>
              <optgroup label="Original keyword filters">{Object.entries(dependencyFeatureLabels).filter(([id])=>nodes.some(n=>n.data.feature===id)).map(([id,label])=><option key={id} value={"signal:"+id}>{label}</option>)}</optgroup>
              <option value="shared">Shared helpers</option>
            </select>
            <select aria-label="Connection type" value={kind} onChange={e=>{setKind(e.target.value); setSelectedEdgeId(null);}}>
              <option value="all">All connections</option>
              <option value="imports">Imports</option>
              <option value="calls">Function calls</option>
              <option value="requests">API requests</option>
            </select>
            <select aria-label="Explore a connection" value={selectedEdge?.id ?? ""} onChange={e=>setSelectedEdgeId(e.target.value || null)} className="w-52">
              <option value="">Explore a connection</option>
              {displayedEdges.map(e=><option key={e.id} value={e.id}>{e.ariaLabel}</option>)}
            </select>
            {focusedIds && <p className="basis-full text-[11px]" role="status">{focusedIds.size} matching files · Faded files are direct neighbors.</p>}
          </div>
        )}
        <div className="mt-2 flex gap-1 border-t border-slate-200 pt-2 dark:border-white/10">
          <button type="button" onClick={() => flowRef.current?.zoomIn({ duration: 200 })} aria-label="Zoom in" title="Zoom in" className="rounded-md bg-slate-100 p-1.5 text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-slate-200"><ZoomIn size={14} /></button>
          <button type="button" onClick={() => flowRef.current?.zoomOut({ duration: 200 })} aria-label="Zoom out" title="Zoom out" className="rounded-md bg-slate-100 p-1.5 text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-slate-200"><ZoomOut size={14} /></button>
          <button type="button" onClick={() => flowRef.current?.fitView({ padding: 0.25, duration: 300 })} aria-label="Fit graph to view" title="Fit graph to view" className="rounded-md bg-slate-100 p-1.5 text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-slate-200"><Maximize2 size={14} /></button>
          <button type="button" onClick={resetLayout} aria-label="Reset node layout" title="Reset node layout" className="rounded-md bg-slate-100 p-1.5 text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-slate-200"><RotateCcw size={14} /></button>
          {displayedNodes.length > 500 && <span className="self-center text-[10px] text-slate-500" title="Minimap is disabled for large graphs to reduce rendering work">Large graph · minimap off</span>}
          <span className="ml-1 inline-flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400"><Move size={12} /> Drag nodes to arrange them</span>
        </div>
      </div>
      {!isTreeView && displayedEdges.length === 0 && (
        <p role="status" className="pointer-events-none absolute bottom-4 left-4 z-10 max-w-[calc(100%-2rem)] rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700 dark:bg-slate-900 dark:text-slate-300">
          {filteredNodes.length === 0
            ? businessFocus ? "No candidate files for this requirement in the analyzed graph." : "No matching files in this sample. Try All files."
            : "No matching connections here. Try all files or another connection type."}
        </p>
      )}
      {!isTreeView && selectedEdge && <ConnectionDetails edge={selectedEdge.data.connection}
        source={nodes.find(n=>n.id===selectedEdge.source)?.data.profile}
        target={nodes.find(n=>n.id===selectedEdge.target)?.data.profile}
        close={()=>setSelectedEdgeId(null)} />}
      <ReactFlow
        key={`${mode}:${filterKey}:${current}`}
        nodesFocusable={false}
        defaultNodes={displayedNodes}
        onlyRenderVisibleElements={displayedNodes.length > 100}
        edges={displayedEdges}
        deleteKeyCode={null}
        nodeTypes={nodeTypes}
        onNodeClick={handleNodeClick}
        onEdgeClick={handleEdgeClick}
        onPaneClick={() => setSelectedEdgeId(null)}
        onInit={(instance) => { flowRef.current = instance; }}
        fitView
        fitViewOptions={{ padding: 0.25 }}
        minZoom={0.1}
      >
        <Background color="var(--graph-grid)" gap={20} size={1} />
        {displayedNodes.length <= 500 && <MiniMap maskColor="var(--graph-minimap-mask)" />}
      </ReactFlow>
    </div>
  );
});
