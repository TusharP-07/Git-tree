"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import type { Edge, Node } from "reactflow";
import GraphCanvas from "@/components/GraphCanvas";
import LoadingSpinner from "@/components/LoadingSpinner";
import ModeToggle from "@/components/ModeToggle";
import Navbar from "@/components/Navbar";
import SidePanel from "@/components/SidePanel";
import RevisionPicker from "@/components/RevisionPicker";
import SnapshotPanel from "@/components/SnapshotPanel";
import ProjectContext from "@/components/ProjectContext";
import BusinessLens, { type BusinessFocus } from "@/components/BusinessLens";
import RevisionComparison from "@/components/RevisionComparison";
import { ListChecks } from "lucide-react";
import { buildTreeGraph } from "@/lib/buildTree";
import type { DataFlow, FileNodeData, GitTreeItem } from "@/types";
import type { DependencyFeature } from "@/lib/dependencyFeatures";

interface TreeResponse {
  tree: GitTreeItem[];
  truncated: boolean;
  commitSha: string;
}

interface DependencyResponse {
  commitSha: string;
  nodes: string[];
  edges: { source: string; target: string; flow?: DataFlow }[];
  treeTruncated: boolean;
  totalSourceFiles: number;
  analyzedFiles: number;
  failedFiles: number;
  features: Record<string, DependencyFeature>;
}

export default function GraphPage() {
  const { owner, repo } = useParams<{ owner: string; repo: string }>();
  const { data: session, status } = useSession();
  if (status === "loading") return <LoadingSpinner text="Loading repository..." />;
  const scope = session?.user?.id || session?.user?.email || status;
  return <RepositoryScope key={JSON.stringify([owner, repo, scope])} owner={owner} repo={repo} />;
}

function RepositoryScope({ owner, repo }: { owner: string; repo: string }) {
  const [selection, setSelection] = useState<{ ref?: string; label: string; generation: number }>({ label: "Default branch", generation: 0 });
  return <RepositoryWorkspace
    key={selection.generation}
    owner={owner}
    repo={repo}
    initialRef={selection.ref}
    selectionLabel={selection.label}
    onSelectRevision={(ref, label) => setSelection(current => ({ ref, label: label ?? "Default branch", generation: current.generation + 1 }))}
  />;
}

function RepositoryWorkspace({ owner, repo, initialRef, selectionLabel, onSelectRevision }: {
  owner: string;
  repo: string;
  initialRef?: string;
  selectionLabel: string;
  onSelectRevision: (ref?: string, label?: string) => void;
}) {
  const [revision, setRevision] = useState<string>();
  const [mode, setMode] = useState<"tree" | "dependency">("tree");
  const [graphs, setGraphs] = useState<Partial<Record<"tree" | "dependency", { nodes: Node<FileNodeData>[]; edges: Edge[]; notice: string }>>>({});
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [contextGeneration, setContextGeneration] = useState(0);
  const [error, setError] = useState("");
  const [activeFeature, setActiveFeature] = useState<DependencyFeature | "all">("all");
  const [businessOpen, setBusinessOpen] = useState(false);
  const [businessFocus, setBusinessFocus] = useState<BusinessFocus | null>(null);
  const dependencyPaths = useMemo(() => graphs.dependency?.nodes.map(node => node.id) ?? [], [graphs.dependency]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadGraph() {
      if (graphs[mode]) return;

      try {
        const query = new URLSearchParams({ owner, repo });
        const ref = revision ?? initialRef;
        if (ref) query.set("ref", ref);
        const response = await fetch(mode === "tree" ? `/api/tree?${query}` : `/api/deps?${query}`, {
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load this repository");
        if (controller.signal.aborted) return;
        setRevision(data.commitSha);

        if (mode === "tree") {
          const { tree, truncated } = data as TreeResponse;
          const graph = buildTreeGraph(tree);
          const treeNotice = truncated ? "GitHub returned a partial file tree because this repository is very large." : "";
          setGraphs((current) => ({ ...current, tree: { ...graph, notice: treeNotice } }));
          return;
        }

        const dependencyData = data as DependencyResponse;
        const dependencyNodes: Node<FileNodeData>[] = dependencyData.nodes.map((path) => {
          const label = path.split("/").pop() || path;
          const extension = label.includes(".") ? label.split(".").pop()! : "";
          return { id: path, type: "fileNode", position: { x: 0, y: 0 }, data: { label, fullPath: path, fileType: "blob", extension, feature: dependencyData.features[path] } };
        });
        const dependencyEdges: Edge[] = dependencyData.edges.map((edge) => ({
          id: `${edge.source}->${edge.target}`,
          source: edge.source,
          target: edge.target,
          data: { flow: edge.flow },
          type: "smoothstep",
          animated: true,
        }));
        // GraphCanvas already lays out visible nodes; avoid laying out twice.
        const graph = { nodes: dependencyNodes, edges: dependencyEdges };
        const dependencyNotice = dependencyData.treeTruncated || dependencyData.analyzedFiles < dependencyData.totalSourceFiles
          ? `Analyzed ${dependencyData.analyzedFiles} of ${dependencyData.totalSourceFiles} source files. ${dependencyData.failedFiles ? `${dependencyData.failedFiles} could not be read. ` : ""}This view may be incomplete.`
          : "";
        setGraphs((current) => ({ ...current, dependency: { ...graph, notice: dependencyNotice } }));
      } catch (loadError) {
        if (controller.signal.aborted) return;
        if (loadError instanceof DOMException && loadError.name === "AbortError") return;
        setError(loadError instanceof Error ? loadError.message : "Could not load this repository");
      }
    }

    void loadGraph();
    return () => controller.abort();
  }, [owner, repo, mode, graphs, revision, initialRef]);

  const graph = graphs[mode];
  const handleNodeClick = useCallback((path: string) => {
    setSelectedFile(path);
    setIsPanelOpen(true);
  }, []);

  return (
    <div className="flex h-screen flex-col bg-slate-50 dark:bg-[#090b14]">
      <Navbar />
      <div className="flex flex-col gap-3 border-b border-slate-200/80 bg-white/60 px-4 py-4 backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between sm:px-6 dark:border-white/10 dark:bg-[#0c1120]/70">
        <div className="min-w-0">
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600 dark:text-indigo-300">Repository graph</p>
          <h2 className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{owner}/{repo}</h2>
          {revision && <span className="font-mono text-xs text-slate-500 dark:text-slate-400" title={revision}>Commit {revision.slice(0, 7)}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <RevisionPicker owner={owner} repo={repo} label={selectionLabel} onSelect={onSelectRevision} />
          <ModeToggle mode={mode} onChange={(nextMode) => { if (nextMode === mode) return; setError(""); setMode(nextMode); if (nextMode === "tree") { setBusinessOpen(false); setBusinessFocus(null); } }} />
          <SnapshotPanel key={revision ?? "loading"} owner={owner} repo={repo} revision={revision} />
          <RevisionComparison owner={owner} repo={repo} revision={revision} />
          <ProjectContext owner={owner} repo={repo} onSaved={() => { setContextGeneration(value => value + 1); setBusinessFocus(null); }} />
          <button type="button" disabled={!revision} aria-pressed={businessOpen} onClick={() => { setError(""); setMode("dependency"); setBusinessOpen(v => !v); setBusinessFocus(null); }} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 ${businessOpen ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300" : "border-slate-200 bg-white text-slate-700 dark:border-white/10 dark:bg-[#121a2e] dark:text-slate-200"}`}><ListChecks size={16} />Business view</button>
          <button 
            disabled={!revision}
            onClick={() => {
              setSelectedFile(null);
              setIsPanelOpen(true);
            }}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow hover:bg-indigo-700 disabled:opacity-50 dark:bg-indigo-500 dark:hover:bg-indigo-600"
          >
            Chat with AI
          </button>
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col p-3 sm:p-5">
        {!graph && !error && <LoadingSpinner text={mode === "tree" ? "Building file tree…" : "Mapping dependencies…"} />}
        {error && <p className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700 dark:border-rose-400/20 dark:bg-rose-500/10 dark:text-rose-200">{error}</p>}
        {graph?.notice && <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-300/20 dark:bg-amber-400/10 dark:text-amber-100">{graph.notice}</p>}
        <div className="relative flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        {businessOpen && graphs.dependency && <BusinessLens key={contextGeneration} owner={owner} repo={repo} paths={dependencyPaths} edges={graphs.dependency.edges} onFocus={setBusinessFocus} onClose={() => { setBusinessOpen(false); setBusinessFocus(null); }} onFile={handleNodeClick} />}
        <div className="relative min-h-0 min-w-0 flex-1">
        {(["tree", "dependency"] as const).map(view => {
          const loaded = graphs[view];
          if (!loaded) return null;
          // Keep each initialized viewport, selection and layout for this revision.
          return <div key={view} inert={view !== mode}
            className={view === mode ? "relative h-full motion-safe:animate-in motion-safe:fade-in duration-200" : "invisible pointer-events-none absolute inset-0 opacity-0"}>
            <GraphCanvas nodes={loaded.nodes} edges={loaded.edges} mode={view}
              activeFeature={view === "dependency" ? activeFeature : "all"}
              businessFocus={view === "dependency" ? businessFocus : null}
              onFeatureChange={setActiveFeature} onNodeClick={handleNodeClick} />
          </div>;
        })}
        </div>
        </div>
        
        <SidePanel 
          key={revision ?? "loading"}
          revision={revision}
          filePath={selectedFile} 
          contextGeneration={contextGeneration}
          owner={owner} 
          repo={repo} 
          isOpen={isPanelOpen}
          onClose={() => {
            setSelectedFile(null);
            setIsPanelOpen(false);
          }}
        />
      </div>
    </div>
  );
}
