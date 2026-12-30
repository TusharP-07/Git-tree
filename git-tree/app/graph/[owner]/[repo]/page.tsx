"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useSession } from "next-auth/react";
import type { Edge, Node } from "reactflow";
import GraphCanvas from "@/components/GraphCanvas";
import LoadingSpinner from "@/components/LoadingSpinner";
import ModeToggle from "@/components/ModeToggle";
import Navbar from "@/components/Navbar";
import RevisionPicker from "@/components/RevisionPicker";
import SnapshotPanel from "@/components/SnapshotPanel";
import ProjectContext from "@/components/ProjectContext";
import type { BusinessFocus } from "@/components/BusinessLens";
import RevisionComparison from "@/components/RevisionComparison";
import ProjectOverview from "@/components/ProjectOverview";
import { focusPaths, type Feature } from "@/lib/projectOverview";
import { BookOpen, ListChecks, Maximize, Minimize, SlidersHorizontal } from "lucide-react";
import { buildTreeGraph } from "@/lib/buildTree";
import type { FileNodeData, GitTreeItem } from "@/types";
import type { Connection, Profile } from "@/lib/featureMap";
import type { DependencyFeature } from "@/lib/dependencyFeatures";
import { fetchGraphStage } from "@/lib/graphRequests";

const DependencyExplorer = dynamic(() => import("@/components/DependencyExplorer"), {
  loading: () => <LoadingSpinner text="Opening dependency views…" />,
});
const SidePanel = dynamic(() => import("@/components/SidePanel"), { loading: () => <div role="status" className="absolute right-5 top-5 z-30 rounded-xl bg-slate-900 p-4 text-sm text-white">Opening assistant…</div> });
const BusinessLens = dynamic(() => import("@/components/BusinessLens"), { loading: () => <p role="status" className="p-3 text-sm">Opening business view…</p> });

interface TreeResponse {
  tree: GitTreeItem[];
  truncated: boolean;
  commitSha: string;
}

interface DependencyResponse {
  commitSha: string;
  nodes: string[];
  connections: Connection[];
  profiles: Record<string, Profile>;
  unmatched: number;
  limitedFiles: number;
  treeTruncated: boolean;
  totalSourceFiles: number;
  analyzedFiles: number;
  failedFiles: number;
  unresolved: number;
  external: number;
  configsSkipped: number;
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
  const params = useSearchParams();
  const ref = params.get("ref") ?? "";
  const after = params.get("after") ?? "";
  const pinned = /^[a-f0-9]{40}$/i.test(ref);
  const [selection, setSelection] = useState<{ ref?: string; label: string; generation: number }>({ ref: pinned ? ref : undefined, label: pinned ? ref.slice(0,7) : "Default branch", generation: 0 });
  return <RepositoryWorkspace
    key={selection.generation}
    owner={owner}
    repo={repo}
    initialRef={selection.ref}
    after={pinned && selection.generation===0 && /^[a-f0-9]{40}$/i.test(after) ? after : undefined}
    selectionLabel={selection.label}
    onSelectRevision={(ref, label) => setSelection(current => ({ ref, label: label ?? "Default branch", generation: current.generation + 1 }))}
  />;
}

function RepositoryWorkspace({ owner, repo, initialRef, after, selectionLabel, onSelectRevision }: {
  owner: string;
  repo: string;
  initialRef?: string;
  after?: string;
  selectionLabel: string;
  onSelectRevision: (ref?: string, label?: string) => void;
}) {
  const [revision, setRevision] = useState<string>();
  const [mode, setMode] = useState<"tree" | "dependency">("tree");
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [fullscreenControls, setFullscreenControls] = useState(false);
  const compact = expanded ? !fullscreenControls : collapsed;

  useEffect(() => {
    if (!expanded) return;
    const sync = () => {
      if (!document.fullscreenElement) setExpanded(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement) setExpanded(false);
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded]);

  function toggleFullscreen() {
    if (expanded) {
      if (document.fullscreenElement) void document.exitFullscreen();
      setExpanded(false);
      return;
    }
    setFullscreenControls(false);
    setExpanded(true);
    // Keep the viewport layout even when native fullscreen is unavailable.
    document.documentElement.requestFullscreen?.().catch(() => {});
  }
  const [graphs, setGraphs] = useState<Partial<Record<"tree" | "dependency", { nodes: Node<FileNodeData>[]; edges: Edge[]; notice: string }>>>({});
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [contextGeneration, setContextGeneration] = useState(0);
  const [errors, setErrors] = useState({ tree: "", dependency: "" });
  const [treeAttempt, setTreeAttempt] = useState(0);
  const [dependencyAttempt, setDependencyAttempt] = useState(0);
  const [dependencyRequested, setDependencyRequested] = useState(false);
  const [panelActivated, setPanelActivated] = useState(false);
  const [businessFeature, setBusinessFeature] = useState<{ name: string; paths: string[] }>();
  const [overviewOpen, setOverviewOpen] = useState(true);
  const [focus, setFocus] = useState<Feature | null>(null);
  const treePaths = useMemo(() => graphs.tree?.nodes.filter(n => n.data.fileType === "blob").map(n => n.id) ?? [], [graphs.tree]);
  const focusedTree = useMemo(() => {
    if (!focus || !graphs.tree) return null;
    const { direct, visible } = focusPaths(focus.paths);
    const nodes = graphs.tree.nodes.filter(n => visible.has(n.id)).map(n =>
      direct.has(n.id) ? { ...n, data: { ...n.data, businessMatch: true } } : n);
    return { nodes, edges: graphs.tree.edges.filter(e => visible.has(e.source) && visible.has(e.target)) };
  }, [focus, graphs.tree]);
  function toggleOverview() {
    if (mode === "tree" && overviewOpen) {
      setOverviewOpen(false);
      setFocus(null);
    } else {
      setBusinessOpen(false);
      setBusinessFocus(null);
      setMode("tree");

      setOverviewOpen(true);
    }
  }
  const [businessOpen, setBusinessOpen] = useState(false);
  const [businessFocus, setBusinessFocus] = useState<BusinessFocus | null>(null);
  const dependencyPaths = useMemo(() => graphs.dependency?.nodes.map(node => node.id) ?? [], [graphs.dependency]);

  // Resolve the revision once. View changes do not abort or restart this request.
  useEffect(() => {
    const controller = new AbortController();
    void fetchGraphStage<TreeResponse>("tree", owner, repo, initialRef, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      const graph = buildTreeGraph(data.tree);
      const notice = data.truncated ? "GitHub returned a partial file tree because this repository is very large." : "";
      setRevision(data.commitSha);
      setGraphs(current => ({ ...current, tree: { ...graph, notice } }));
    }).catch(error => {
      if (!controller.signal.aborted) setErrors(current => ({ ...current, tree: error instanceof Error ? error.message : "Could not load this repository" }));
    });
    return () => controller.abort();
  }, [owner, repo, initialRef, treeAttempt]);

  // Load dependencies on demand, always at the exact tree revision. Retain the
  // in-flight request and its result when the user switches back to Tree View.
  useEffect(() => {
    if (!dependencyRequested || !revision) return;
    const controller = new AbortController();
    void fetchGraphStage<DependencyResponse>("deps", owner, repo, revision, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      const nodes: Node<FileNodeData>[] = data.nodes.map(path => {
        const label = path.split("/").pop() || path;
        const extension = label.includes(".") ? label.split(".").pop()! : "";
        return { id: path, type: "fileNode", position: { x: 0, y: 0 }, data: { label, fullPath: path, fileType: "blob", extension, feature: data.features[path], profile: data.profiles[path] } };
      });
      const edges: Edge[] = data.connections.map(edge => ({
        id: JSON.stringify([edge.source,edge.target]), source: edge.source, target: edge.target,
        data: { connection: edge }, type: "smoothstep", animated: false,
      }));
      const coverage = data.treeTruncated || data.configsSkipped || data.unresolved || data.analyzedFiles < data.totalSourceFiles
        ? `Analyzed ${data.analyzedFiles} of ${data.totalSourceFiles} source files. ${data.failedFiles ? `${data.failedFiles} could not be read. ` : ""}This view may be incomplete. ${data.unresolved} unresolved imports and ${data.configsSkipped} skipped configurations.`
        : `${data.external} likely external imports omitted. Dynamic imports and custom aliases may be missed.`;
      const notice = [coverage, data.unmatched ? `${data.unmatched} requests without a unique handler.` : "",
        data.limitedFiles ? `${data.limitedFiles} files reached analysis limits.` : ""].filter(Boolean).join(" ");
      setGraphs(current => ({ ...current, dependency: { nodes, edges, notice } }));
    }).catch(error => {
      if (!controller.signal.aborted) setErrors(current => ({ ...current, dependency: error instanceof Error ? error.message : "Could not map dependencies" }));
    });
    return () => controller.abort();
  }, [owner, repo, revision, dependencyRequested, dependencyAttempt]);

  const error = errors.tree || errors[mode];
  const retryGraph = () => {
    const target = errors.tree ? "tree" : mode;
    setErrors(current => ({ ...current, [target]: "" }));
    if (target === "tree") setTreeAttempt(current => current + 1);
    else setDependencyAttempt(current => current + 1);
  };
  const selectMode = (nextMode: "tree" | "dependency") => {
    if (nextMode === "dependency") setDependencyRequested(true);
    else { setBusinessOpen(false); setBusinessFocus(null); }
    setMode(nextMode);
  };
  const graph = graphs[mode];
  const handleNodeClick = useCallback((path: string) => {
    setSelectedFile(path);
    setPanelActivated(true);
    setIsPanelOpen(true);
  }, []);

  return (
    <div data-compact={compact} className={`group/workspace flex h-dvh flex-col bg-slate-50 dark:bg-[#090b14] ${expanded ? "fixed inset-0 z-40" : compact ? "" : "min-h-[42rem]"}`}>
      <div hidden={compact || expanded} className="shrink-0">
      <Navbar />
      <div className="shrink-0 flex flex-col gap-3 border-b border-slate-200/80 bg-white/60 px-4 py-4 backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between sm:px-6 dark:border-white/10 dark:bg-[#0c1120]/70">
        <div className="min-w-0">
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600 dark:text-indigo-300">Repository graph</p>
          <h2 className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{owner}/{repo}</h2>
          {revision && <span className="font-mono text-xs text-slate-500 dark:text-slate-400" title={revision}>Commit {revision.slice(0, 7)}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <RevisionPicker owner={owner} repo={repo} label={selectionLabel} onSelect={onSelectRevision} />
          <ModeToggle mode={mode} onChange={selectMode} />
          <SnapshotPanel key={`snapshot:${revision ?? "loading"}`} owner={owner} repo={repo} revision={revision} />
          {revision && <a className="text-xs underline" href={"?ref="+revision} target="_blank" rel="noreferrer">Revision link</a>}
          <RevisionComparison key={`comparison:${revision ?? "loading"}`} after={after} owner={owner} repo={repo} revision={revision} />
          <ProjectContext owner={owner} repo={repo} onSaved={() => { setContextGeneration(value => value + 1); setBusinessFocus(null); }} />
          <button type="button" disabled={!revision} aria-pressed={businessOpen} onClick={() => { selectMode("dependency"); setBusinessFeature(undefined); setBusinessOpen(v => !v); setBusinessFocus(null); }} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 ${businessOpen ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300" : "border-slate-200 bg-white text-slate-700 dark:border-white/10 dark:bg-[#121a2e] dark:text-slate-200"}`}><ListChecks size={16} />Business view</button>
          <button 
            disabled={!revision}
            onClick={() => {
              setSelectedFile(null);
              setPanelActivated(true);
              setIsPanelOpen(true);
            }}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow hover:bg-indigo-700 disabled:opacity-50 dark:bg-indigo-500 dark:hover:bg-indigo-600"
          >
            Chat with AI
          </button>
        </div>
      </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 sm:px-5 [&_button]:flex [&_button]:min-h-10 [&_button]:items-center [&_button]:gap-2 [&_button]:rounded-lg [&_button]:px-3">
        <span className="mr-auto truncate">{repo} / {mode === "tree" ? "File tree" : "Dependencies"}</span>
        <button type="button" aria-label="Project overview" aria-pressed={mode === "tree" && overviewOpen} onClick={toggleOverview} className="aria-pressed:bg-indigo-500/15 aria-pressed:text-indigo-600 dark:aria-pressed:text-indigo-300"><BookOpen size={16}/><span className="hidden sm:inline">Overview</span></button>
        <button type="button" aria-expanded={!compact} className="shrink-0 hover:bg-indigo-500/10"
          onClick={() => expanded ? setFullscreenControls(!fullscreenControls) : setCollapsed(!collapsed)}>
          <SlidersHorizontal size={16} />{compact ? "Show controls" : "Hide controls"}
        </button>
        <button type="button" onClick={toggleFullscreen} aria-label={expanded ? "Exit fullscreen" : "Fullscreen"}
          className="shrink-0 bg-indigo-600 text-white hover:bg-indigo-500">
          {expanded ? <Minimize size={16} /> : <Maximize size={16} />}
          <span className="hidden sm:inline">{expanded ? "Exit fullscreen" : "Fullscreen"}</span>
        </button>
      </div>
      <div className={`relative flex min-h-0 flex-1 flex-col ${expanded ? "p-1" : "px-3 pb-3 sm:px-5 sm:pb-5"}`}>
        {!graph && !error && <LoadingSpinner text={mode === "tree" ? "Building file tree…" : "Mapping dependencies…"} />}
        {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-400/20 dark:bg-rose-500/10 dark:text-rose-200"><p>{error}</p><button type="button" onClick={retryGraph} className="rounded-lg border border-current px-3 py-1.5 font-semibold">Retry</button></div>}
        {graph?.notice && <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-300/20 dark:bg-amber-400/10 dark:text-amber-100">{graph.notice}</p>}
        <div className="relative flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        {businessOpen && graphs.dependency && <BusinessLens feature={businessFeature} key={contextGeneration} owner={owner} repo={repo} paths={dependencyPaths} edges={graphs.dependency.edges.filter(edge => edge.data.connection.imported)} onFocus={setBusinessFocus} onClose={() => { setBusinessOpen(false); setBusinessFocus(null); }} onFile={handleNodeClick} />}
        <div className={`relative min-w-0 flex-1 ${compact || expanded || (overviewOpen && mode === "tree") ? "min-h-0" : "min-h-[32rem] lg:min-h-0"}`}>
        {mode === "tree" && focusedTree && focus && <div className="flex h-full flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-sm text-emerald-700 dark:text-emerald-300">
            <span className="truncate">{focus.name} · {focus.paths.length} {focus.paths.length === 1 ? "file" : "files"}</span>
            <button className="shrink-0 underline" onClick={() => setFocus(null)}>Show full tree</button>
          </div>
          <div className="relative min-h-0 flex-1">
            <GraphCanvas project={owner + "/" + repo} key={JSON.stringify(focus.paths)} mode="tree" initiallyExpanded nodes={focusedTree.nodes} edges={focusedTree.edges} onNodeClick={handleNodeClick}/>
          </div>
        </div>}
        {(["tree", "dependency"] as const).map(view => {
          const loaded = graphs[view];
          if (!loaded) return null;
          // Preserve the tree viewport and explorer selection for this revision.
          const shown = view === mode && !(view === "tree" && focusedTree);
          return <div key={view} inert={!shown}
            className={shown ? "relative h-full motion-safe:animate-in motion-safe:fade-in duration-200" : "invisible pointer-events-none absolute inset-0 opacity-0"}>
            {view === "tree" ?
              <GraphCanvas project={owner + "/" + repo + (revision ? "@" + revision.slice(0, 12) : "")} nodes={loaded.nodes} edges={loaded.edges} mode="tree" onNodeClick={handleNodeClick} /> :
              <DependencyExplorer project={owner + "/" + repo + (revision ? "@" + revision.slice(0, 12) : "")} onRequirements={(name, paths) => { setBusinessFocus(null); setBusinessFeature({ name, paths }); setBusinessOpen(true); }} repo={repo} nodes={loaded.nodes} edges={loaded.edges} businessOpen={businessOpen}
                businessFocus={businessFocus} onNodeClick={handleNodeClick} />}
          </div>;
        })}
        </div>
        {graphs.tree && revision && <ProjectOverview owner={owner} repo={repo} revision={revision}
          paths={treePaths} open={overviewOpen && mode === "tree"} active={focus} onFocus={setFocus}
          onClose={toggleOverview} onFile={handleNodeClick}/>}
        </div>
        
        {panelActivated && <SidePanel 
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
        />}
      </div>
    </div>
  );
}
