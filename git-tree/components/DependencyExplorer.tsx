"use client";

import { useEffect, useMemo, useState } from "react";
import { FlaskConical, Boxes, FileCode2, Layers3, Route } from "lucide-react";
import type { Node, Edge } from "reactflow";
import type { FileNodeData } from "@/types";
import type { Connection } from "@/lib/featureMap";
import type { BusinessFocus } from "./BusinessLens";
import { dependencyFeatureLabels } from "@/lib/dependencyFeatures";
import { featureExamples, featureGroups, scopeGraph } from "@/lib/explorer";
import {
  PAGE,
  previewPath,
  flowSummary,
  roleNames,
  featureDiagram,
  flowDiagram,
  architectureDiagram,
  type Arrow,
  type Block,
} from "@/lib/diagrams";
import { DecisionMap, Impact } from "./BehaviorPanel";
import dynamic from "next/dynamic";
import { indexScan } from "@/lib/simulation";
import { featureSummary } from "@/lib/projectTour";
import DiagramCanvas from "./DiagramCanvas";
import GraphCanvas from "./GraphCanvas";

const loading = () => <p className="p-3 text-sm" role="status">Loading view…</p>;
const ArchitectureInsights = dynamic(() => import("./ArchitectureInsights"), { loading });
const Simulator = dynamic(() => import("./Simulator"), { loading });
const ProjectTour = dynamic(() => import("./ProjectTour"), { loading });

const views = [
  ["Features", Boxes],
  ["Flow", Route],
  ["Architecture", Layers3],
  ["Files", FileCode2],
  ["Simulate", FlaskConical],
] as const;
type View = (typeof views)[number][0];
const muted = "text-xs leading-5 text-slate-600 dark:text-slate-400";
const card = "rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-[#151e33]";
const control =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium hover:border-indigo-400 dark:border-white/15 dark:bg-[#18223a]";
const accent =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500";
function Evidence({ link }: { link: Connection }) {
  const request = link.http[0],
    call = link.calls[0];
  if (request)
    return (
      <span className="break-all text-xs text-amber-800 dark:text-amber-300">
        Possible API match · {request.method} {request.path} · lines {request.line} → {request.handlerLine}
      </span>
    );
  if (call)
    return (
      <span className="break-all text-xs text-indigo-700 dark:text-indigo-300">
        Calls {call.name}() on line {call.line}
      </span>
    );
  return <span className={muted}>Imports or re-exports this module</span>;
}

function explain(link: Connection, role?: string) {
  if (link.http.length) return "The request may reach this handler. Its method and route match.";
  if (!link.calls.length)
    return "The source file imports this module or passes its exports on to other files.";
  if (role === "Storage") return "The source file calls a helper that appears to handle stored data.";
  if (role === "Middleware") return "This call may check or prepare a request before it continues.";
  if (role === "Service") return "The source file asks a service to handle part of the work.";
  return "The source file calls a function from this module.";
}

type Props = {
  onRequirements: (name: string, files: string[]) => void;
  project: string;
  repo: string;
  nodes: Node<FileNodeData>[];
  edges: Edge[];
  businessOpen: boolean;
  businessFocus: BusinessFocus | null;
  onNodeClick: (file: string) => void;
};
export default function DependencyExplorer({
  onRequirements,
  project,
  repo,
  nodes,
  edges,
  businessOpen,
  businessFocus,
  onNodeClick,
}: Props) {
  const [insights, setInsights] = useState(false);
  const [candidate, setCandidate] = useState("");
  const [tour, setTour] = useState(false);
  const [showChecks, setShowChecks] = useState(false);
  const [pageSize, setPageSize] = useState(PAGE);
  const [offset, setOffset] = useState(0);
  const [selection, setSelection] = useState<Block | Arrow>();
  useEffect(() => {
    const media = window.matchMedia("(max-width: 640px)");
    const resize = () => {
      setPageSize(media.matches ? 2 : PAGE);
      setOffset(0);
    };
    const frame = requestAnimationFrame(resize);
    media.addEventListener("change", resize);
    return () => {
      cancelAnimationFrame(frame);
      media.removeEventListener("change", resize);
    };
  }, []);
  function reset() {
    setInsights(false);
    setTour(false);
    setShowChecks(false);
    setSelection(undefined);
    setOffset(0);
  }
  function switchTo(next: View) {
    reset();
    setView(next);
  }
  const [view, setView] = useState<View>("Features");
  const [group, setGroup] = useState("all");
  const [expand, setExpand] = useState(true);
  const [trail, setTrail] = useState<string[]>([]);
  const links = useMemo(() => edges.map(edge => edge.data.connection as Connection), [edges]);
  const examples = useMemo(
    () =>
      featureExamples(
        nodes,
        links,
      ),
    [nodes, links],
  );
  const groups = useMemo(() => featureGroups(nodes), [nodes]);
  const roles = useMemo(() => [...new Set(nodes.flatMap((n) => n.data.profile?.role ?? []))].sort(), [nodes]);
  const scope = useMemo(
    () =>
      scopeGraph(
        nodes,
        links,
        group,
      ),
    [nodes, links, group],
  );
  const select = (name: string) => {
    reset();
    setExpand(true);
    setGroup(name);
    const example = examples.get(name);
    setTrail(example ? [example.source] : []);
  };
  const trace = (path: string[], expandPath = true) => {
    setExpand(expandPath);
    setTrail(path);
    switchTo("Flow");
  };
  const path = useMemo(
    () => (expand ? previewPath(scope, trail.length ? trail : scope.starts.slice(0, 1)) : trail),
    [trail, scope, expand],
  );
  const visible = businessOpen ? "Files" : view;
  const inspecting = visible === "Architecture" && insights;
  const selected = groups.find((g) => g.name === group);
  const model = useMemo(() => {
    if (inspecting || visible === "Files" || visible === "Simulate") return null;
    if (visible === "Architecture" || (visible === "Features" && group !== "all" && !selected))
      return architectureDiagram(scope);
    if (visible === "Flow") return flowDiagram(scope, path, offset, pageSize);
    if (!groups.length) return architectureDiagram(scope);
    return featureDiagram(
      repo,
      nodes,
      links,
      selected ? [selected] : groups,
      offset,
      pageSize,
      selected ? groups.indexOf(selected) : offset,
    );
  }, [visible, group, selected, scope, path, offset, pageSize, groups, repo, nodes, links, inspecting]);
  const diagramKey = JSON.stringify([visible, group, offset, pageSize, path, !!selection]);
  function visit(block: Block) {
    if (block.feature) {
      select(block.feature);
      setSelection(block);
      return;
    }
    if (block.role === "Project") {
      select("all");
      return;
    }
    if (block.next) {
      trace([...path, block.id], false);
      return;
    }

    setSelection(block);
  }
  const activeSelection = businessOpen ? undefined : selection;
  const fileList = activeSelection && "paths" in activeSelection ? activeSelection.paths : [];
  const evidence = activeSelection && "links" in activeSelection ? activeSelection.links : [];
  const scan = useMemo(() => indexScan(nodes, links), [nodes, links]);
  const simulateFile = (file: string) => {
    setCandidate(file);
    switchTo("Simulate");
  };
  const checks = useMemo(() => {
    if (visible !== "Flow") return [];
    const files = new Map(nodes.map(node => [node.id, node.data.profile]));
    return path.flatMap(file => (files.get(file)?.decisions ?? []).map(check => ({ ...check, file })));
  }, [nodes, path, visible]);
  const decisionsOpen = showChecks && checks.length > 0;
  const touring = tour && visible === "Features";
  const canPage = !touring && !decisionsOpen && model && model.total > pageSize;
  const overview = visible === "Features" && group === "all" && groups.length > 0;
  const architecture = visible === "Architecture" || (visible === "Features" && !overview && !selected);
  return (
    <section
      aria-label="Dependency explorer"
      className="flex h-full min-h-0 flex-col gap-2 text-sm text-slate-800 dark:text-slate-100"
    >
      {!businessOpen && (
        <div className="flex flex-wrap items-center justify-between gap-2 group-data-[compact=true]/workspace:hidden">
          <div
            role="group"
            aria-label="Explore dependencies"
            className={card + " flex max-w-full flex-wrap gap-1 p-1"}
          >
            {views.map(([name, Icon]) => (
              <button
                type="button"
                key={name}
                aria-pressed={view === name}
                onClick={() => switchTo(name)}
                className={
                  "flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold sm:px-3 " +
                  (view === name ? "bg-indigo-600 text-white" : "hover:bg-slate-100 dark:hover:bg-white/10")
                }
              >
                <Icon size={15} />
                {name}
              </button>
            ))}
          </div>
          {visible !== "Simulate" && !inspecting && <select
            className={control + " max-w-full"}
            aria-label="Filter every view by feature or role"
            value={group}
            onChange={(e) => { select(e.target.value); setTour(touring); }}
          >
            <option value="all">All files</option>
            <optgroup label="Suggested features">
              {groups.map((g) => (
                <option key={g.name}>{g.name}</option>
              ))}
            </optgroup>
            <optgroup label="Technical roles">
              {roles.map((r) => (
                <option key={r} value={"role:" + r}>
                  {r}
                </option>
              ))}
            </optgroup>
            <optgroup label="Original keyword filters">
              {Object.entries(dependencyFeatureLabels)
                .filter(([id]) => nodes.some((n) => n.data.feature === id))
                .map(([id, label]) => (
                  <option key={id} value={"signal:" + id}>
                    {label}
                  </option>
                ))}
            </optgroup>
            <option value="shared">Shared helpers</option>
          </select>}
        </div>
      )}
      {view === "Simulate" && (
        <div hidden={businessOpen} className="min-h-0 flex-1 overflow-auto">
        <Simulator scan={scan} file={candidate || scope.starts[0] || nodes[0]?.id || ""}
          onSelect={setCandidate} onFile={onNodeClick} onRequirements={onRequirements} />
        </div>
      )}
      {visible === "Simulate" ? null : inspecting ? (
        <div className={card + " flex min-h-0 flex-1 flex-col overflow-hidden"}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 dark:border-white/10">
            <div>
              <h3 className="font-semibold">Architecture insights</h3>
              <p className={muted}>Review dependencies across the full scan. Runtime speed is unknown.</p>
            </div>
            <button className={control} onClick={() => setInsights(false)}>Back to layers</button>
          </div>
          <div className="min-h-0 flex-1 bg-slate-50 dark:bg-[#0c1426]">
            <ArchitectureInsights scan={scan} onSimulate={simulateFile} onFile={onNodeClick} />
          </div>
        </div>
      ) : visible === "Files" ? (
        <div className="relative min-h-0 flex-1">
          <GraphCanvas project={project}
            nodes={nodes}
            edges={edges}
            mode="dependency"
            activeFeature={businessOpen ? "all" : group}
            businessFocus={businessFocus}
            onNodeClick={onNodeClick}
          />
        </div>
      ) : (
        <div className={card + (touring ? " min-h-0 flex-1 overflow-y-auto sm:flex sm:flex-col sm:overflow-hidden" : " flex min-h-0 flex-1 flex-col overflow-hidden")}>
          {!scope.starts.length ? (
            <div className="p-5">
              No files in this selection.{" "}
              <button className="underline" onClick={() => select("all")}>
                Clear filter
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 dark:border-white/10 group-data-[compact=true]/workspace:hidden">
                <div className="min-w-0">
                  <h3 className="font-semibold">
                    {touring ? "Project tour" : overview
                      ? "What does this project do?"
                      : architecture
                        ? "How the layers connect"
                        : visible === "Flow"
                          ? decisionsOpen ? "What happens at this check?" : "How does this work?"
                          : selected?.name}
                  </h3>
                  <p className={muted + " [overflow-wrap:anywhere]"}>
                    {selected && visible === "Features" ? featureSummary(selected.name, examples.get(selected.name)) : touring ? "Follow one example or choose a feature from the filter." : overview
                      ? "Select a suggested feature to explore its files. Lower nodes show example dependencies."
                      : architecture
                        ? "Select a layer for its files or a connection for evidence. Layer roles are estimates."
                        : visible === "Flow"
                          ? decisionsOpen ? "Inferred from simple conditions in the path files." : model && flowSummary(model)
                          : "Suggested from names and routes. Select a node to see its files."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {visible === "Features" && (
                    <button className={touring ? control : accent} aria-pressed={touring}
                      onClick={() => { setSelection(undefined); setTour(value => !value); }}>
                      {touring ? "Back to map" : "Project tour"}
                    </button>
                  )}
                  {visible === "Architecture" && (
                    <button className={accent} onClick={() => { setSelection(undefined); setInsights(true); }}>
                      Architecture insights
                    </button>
                  )}
                  {canPage && (
                    <>
                      <button
                        className={control}
                        disabled={!offset}
                        onClick={() => {
                          setSelection(undefined);
                          setOffset(offset - pageSize);
                        }}
                      >
                        Previous page
                      </button>
                      <span className={muted}>
                        {offset + 1}–{Math.min(offset + pageSize, model.total)} of {model.total}
                      </span>
                      <button
                        className={control}
                        disabled={offset + pageSize >= model.total}
                        onClick={() => {
                          setSelection(undefined);
                          setOffset(offset + pageSize);
                        }}
                      >
                        Next page
                      </button>
                    </>
                  )}
                  {selected && <button className={control} onClick={() => onRequirements(selected.name, [...scope.matched])}>
                    Related requirements
                  </button>}
                  {visible === "Flow" && checks.length > 0 && (
                    <button className={accent} aria-pressed={decisionsOpen} onClick={() => {
                      setSelection(undefined);
                      setShowChecks(!decisionsOpen);
                    }}>
                      {decisionsOpen ? "Back to flow" : "Decisions (" + checks.length + ")"}
                    </button>
                  )}
                  {group !== "all" && (
                    <button className={control} onClick={() => { select("all"); setTour(touring); }}>
                      Clear filter
                    </button>
                  )}
                  {visible === "Features" && !overview && !touring && (
                    <button className={accent} onClick={() => switchTo("Flow")}>
                      Explore flow
                    </button>
                  )}
                  {visible === "Flow" && (
                    <select
                      className={control + " max-w-56"}
                      aria-label="Starting file"
                      value={path[0]}
                      onChange={(e) => trace([e.target.value])}
                    >
                      {scope.starts.map((file) => (
                        <option key={file}>{file}</option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
              <div className={"relative flex min-h-0 flex-1 bg-slate-50 dark:bg-[#0c1426]" + (touring ? " max-sm:block" : "")}>
                <div className="relative min-w-0 flex-1">
                  {touring ? (
                    <ProjectTour scope={scope} name={selected?.name ?? repo} onFile={onNodeClick}
                      onFlow={files => trace(files, false)} />
                  ) : decisionsOpen ? <DecisionMap checks={checks} onFile={onNodeClick} /> : model && (
                    <DiagramCanvas
                      key={diagramKey}
                      model={model}
                      onBlock={visit}
                      onArrow={(a) => {
                        setSelection(a);
                      }}
                    />
                  )}
                </div>
                {activeSelection && (
                  <aside
                    aria-label="Graph details"
                    className="absolute inset-x-2 bottom-2 z-10 max-h-[65%] overflow-auto rounded-xl border border-slate-200 bg-white p-4 shadow-lg sm:static sm:max-h-none sm:w-72 sm:rounded-none dark:border-white/10 dark:bg-[#121c32]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="break-all">
                        {"title" in activeSelection ? activeSelection.title : "Connection details"}
                      </strong>
                      <button
                        className={control}
                        aria-label="Close details"
                        onClick={() => setSelection(undefined)}
                      >
                        ×
                      </button>
                    </div>
                    {fileList.length === 1 && <button className={accent + " mt-3"} onClick={() => simulateFile(fileList[0])}>Simulate change</button>}
                    {fileList.length === 1 && <Impact path={fileList[0]} files={nodes} links={links} onFile={onNodeClick} />}
                    {fileList.length > 0 && (
                      <p className={muted + " mt-2"}>
                        Choose a file to trace its connections or read its summary.
                      </p>
                    )}
                    {fileList.map((file) => (
                      <div key={file} className="mt-3 border-t border-slate-200 pt-2 dark:border-white/10">
                        <div className={muted}>{roleNames[scope.roles.get(file) ?? "Unknown"]}</div>
                        <div className="break-all font-mono text-xs">{file}</div>
                        <div className="mt-2 flex gap-3 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                          <button onClick={() => trace([file])}>Trace from here</button>
                          <button onClick={() => onNodeClick(file)}>Open file</button>
                        </div>
                      </div>
                    ))}
                    {evidence.map((link) => (
                      <div
                        key={JSON.stringify([link.source, link.target])}
                        className="mt-3 space-y-2 border-t border-slate-200 pt-3 dark:border-white/10"
                      >
                        <p className="break-all font-mono text-xs">
                          {link.source} → {link.target}
                        </p>
                        <p>{explain(link, scope.roles.get(link.target))}</p>
                        <Evidence link={link} />
                        {link.http.map((request, i) => (
                          <div className="rounded-lg bg-slate-100 p-2 text-xs dark:bg-white/5" key={i}>
                            <strong className="break-all">{request.method} {request.path}</strong>
                            <p>{request.transfer ? request.transfer.format + (request.transfer.fields === undefined ? " · field count unknown" : " · " + request.transfer.fields + " top-level fields") : "Body shape unknown"}</p>
                            <p>Response contents unknown. Values and headers are omitted.</p>
                          </div>
                        ))}
                        <button
                          className={control + " block"}
                          onClick={() => trace([link.source, link.target])}
                        >
                          Follow this link
                        </button>
                      </div>
                    ))}
                  </aside>
                )}
              </div>
              {visible === "Flow" && (
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-4 py-2 text-xs dark:border-white/10">
                  <strong>Path</strong>
                  <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto whitespace-nowrap">
                    {path.map((file, i) => (
                      <button
                        key={file}
                        className="shrink-0 text-indigo-700 hover:underline dark:text-indigo-300"
                        title={file}
                        onClick={() => trace(path.slice(0, i + 1), false)}
                      >
                        {i > 0 ? "→ " : ""}
                        {file.split("/").slice(-2).join("/")}
                      </button>
                    ))}
                  </div>
                  <span role="status">
                    {decisionsOpen ? "Choose a file to return to the flow" : model?.total
                      ? "Choose a destination to continue"
                      : "No further unvisited links in this scan"}
                  </span>
                </div>
              )}
              {!touring && !architecture && !decisionsOpen && (
                <div
                  className={
                    muted + " flex flex-wrap gap-x-5 border-t border-slate-200 px-4 py-1 dark:border-white/10"
                  }
                >
                  <span>
                    Solid · {overview || (selected && visible === "Features") ? "group or import" : "import"}
                  </span>
                  <span>Dashed · possible API match</span>
                  {visible === "Flow" && <span>Runtime order may vary{!checks.length && " · No supported decisions detected in this path"}</span>}
                  <span>Select arrows for evidence</span>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
