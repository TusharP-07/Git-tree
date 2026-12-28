"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowRight, Boxes, FileCode2, Layers3, Route, RotateCcw } from "lucide-react";
import type { Node, Edge } from "reactflow";
import type { FileNodeData } from "@/types";
import type { Connection } from "@/lib/featureMap";
import type { BusinessFocus } from "./BusinessLens";
import { dependencyFeatureLabels } from "@/lib/dependencyFeatures";
import { featureExamples, featureGroups, nextLinks, scopeGraph, type Scope } from "@/lib/explorer";
import GraphCanvas from "./GraphCanvas";

const views = [
  ["Features", Boxes],
  ["Flow", Route],
  ["Architecture", Layers3],
  ["Files", FileCode2],
] as const;
type View = (typeof views)[number][0];
const muted = "text-xs leading-5 text-slate-600 dark:text-slate-400";
const card = "rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-[#151e33]";
const control =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium hover:border-indigo-400 dark:border-white/15 dark:bg-[#18223a]";
const accent =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500";
const colors: Record<string, string> = {
  Interface: "bg-sky-500",
  API: "bg-violet-500",
  Service: "bg-amber-500",
  Logic: "bg-indigo-500",
  Middleware: "bg-rose-500",
  Storage: "bg-emerald-500",
  Tests: "bg-cyan-600",
};
const descriptions: Record<string, string> = {
  Interface: "Screens and controls people use",
  API: "Routes that receive requests",
  Service: "Helpers and external integrations",
  Logic: "Functions that process information",
  Middleware: "Checks along the request path",
  Storage: "Files associated with stored data",
  Tests: "Examples and automated checks",
  Unread: "Files that could not be read",
};
function Role({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs font-semibold">
      <span aria-hidden className={`h-2 w-2 rounded-full ${colors[name] ?? "bg-slate-400"}`} />
      {name}
    </span>
  );
}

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

function Flow({
  scope,
  path,
  setPath,
  open,
}: {
  scope: Scope;
  path: string[];
  setPath: (p: string[]) => void;
  open: (path: string) => void;
}) {
  const current = path[path.length - 1];
  if (!current) return <p>No starting file found in this sample.</p>;
  const options = nextLinks(scope, path);
  const backLinks = (scope.outgoing.get(current)?.length ?? 0) - options.length;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h3 className="text-lg font-semibold">Follow a connection</h3>
      <p className={muted}>
        Choose a starting file and follow one branch at a time. Steps trace code references. Actual execution
        order is unknown.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs font-medium" htmlFor="flow-start">
          Start at
        </label>
        <select
          id="flow-start"
          className={control + " min-w-0 flex-1"}
          value={path[0]}
          onChange={(e) => setPath([e.target.value])}
        >
          {scope.starts.map((file) => (
            <option key={file}>{file}</option>
          ))}
        </select>
        <button className={control + " inline-flex items-center gap-1"} onClick={() => setPath([path[0]])}>
          <RotateCcw size={13} /> Restart
        </button>
      </div>
      <ol aria-label="Selected path">
        {path.map((file, i) => {
          const link = i ? scope.outgoing.get(path[i - 1])?.find((e) => e.target === file) : undefined;
          return (
            <li key={file}>
              {link && (
                <div className="flex items-center gap-3 py-2 pl-5">
                  <ArrowDown size={18} className="shrink-0 text-indigo-500" />
                  <Evidence link={link} />
                </div>
              )}
              <div
                className={
                  card + " flex items-center gap-3 p-3 " + (current === file ? "ring-2 ring-indigo-500" : "")
                }
              >
                <span className="rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-bold text-indigo-800">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <Role name={scope.roles.get(file)!} />
                  <p className="break-all font-mono text-xs">{file}</p>
                </div>
                {file === current ? (
                  <button className={control} onClick={() => open(file)}>
                    Open file
                  </button>
                ) : (
                  <button className={control} onClick={() => setPath(path.slice(0, i + 1))}>
                    Back here
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <div role="status" className={muted}>
        {options.length
          ? "Choose the next file to explore."
          : "No further connections found in this selection."}{" "}
        {backLinks > 0 && "Links back to previous steps are hidden to avoid loops."}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((link) => (
          <button
            className={card + " min-w-0 p-3 text-left hover:border-indigo-400"}
            key={link.target}
            onClick={() => setPath([...path, link.target])}
          >
            <Evidence link={link} />
            <span className="mt-1 flex items-center gap-2 break-all font-mono text-xs">
              <ArrowRight className="shrink-0" size={14} />
              {link.target}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Architecture({ scope, trace }: { scope: Scope; trace: (path: string[]) => void }) {
  return (
    <div className="mx-auto max-w-5xl space-y-3">
      <h3 className="text-lg font-semibold">How the layers connect</h3>
      <p className={muted}>
        Arrows go from a file to the module it uses or the API it may contact. Expand a destination to see the
        file pairs. Roles are estimates.
      </p>
      {scope.layers.map((layer) => (
        <div
          key={layer.role}
          className={card + " grid items-start gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"}
        >
          <div>
            <Role name={layer.role} />
            <p className={muted}>{descriptions[layer.role]}</p>
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer font-semibold">
                {layer.files.length} {layer.files.length === 1 ? "file" : "files"}
              </summary>
              {layer.files.map((file) => (
                <button
                  key={file}
                  className="mt-2 block break-all text-left hover:underline"
                  onClick={() => trace([file])}
                >
                  {file}
                </button>
              ))}
            </details>
          </div>
          <div className="space-y-2 border-l-2 border-indigo-200 pl-3 dark:border-indigo-400/40">
            {!layer.pairs.length && <p className={muted}>No outgoing links detected here.</p>}
            {layer.pairs.map((pair) => (
              <details key={pair.to} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-black/20">
                <summary className="cursor-pointer text-xs">
                  <span className="ml-1 inline-flex flex-wrap items-center gap-2">
                    <ArrowRight size={16} />
                    <Role name={pair.to} /> · {pair.links.length} {pair.links.length === 1 ? "link" : "links"}
                  </span>
                </summary>
                {pair.links.map((link) => (
                  <button
                    key={JSON.stringify([link.source, link.target])}
                    className="mt-2 block w-full border-t border-slate-200 pt-2 text-left hover:underline dark:border-white/10"
                    onClick={() => trace([link.source, link.target])}
                  >
                    <span className="block break-all font-mono text-xs">
                      {link.source} → {link.target}
                    </span>
                    <Evidence link={link} /> <span className="text-xs font-semibold">Follow flow →</span>
                  </button>
                ))}
              </details>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

type Props = {
  nodes: Node<FileNodeData>[];
  edges: Edge[];
  businessOpen: boolean;
  businessFocus: BusinessFocus | null;
  onNodeClick: (file: string) => void;
};
export default function DependencyExplorer({
  nodes,
  edges,
  businessOpen,
  businessFocus,
  onNodeClick,
}: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("Features");
  const [group, setGroup] = useState("all");
  const [trail, setTrail] = useState<string[]>([]);
  const examples = useMemo(
    () =>
      featureExamples(
        nodes,
        edges.map((e) => e.data.connection),
      ),
    [nodes, edges],
  );
  const groups = useMemo(() => featureGroups(nodes), [nodes]);
  const roles = useMemo(() => [...new Set(nodes.flatMap((n) => n.data.profile?.role ?? []))].sort(), [nodes]);
  const scope = useMemo(
    () =>
      scopeGraph(
        nodes,
        edges.map((e) => e.data.connection),
        group,
      ),
    [nodes, edges, group],
  );
  const select = (name: string) => {
    setGroup(name);
    const example = examples.get(name);
    setTrail(example ? [example.source] : []);
  };
  const trace = (path: string[]) => {
    setTrail(path);
    setView("Flow");
  };
  const path = trail.length ? trail : scope.starts.slice(0, 1);
  const visible = businessOpen ? "Files" : view;
  const example = examples.get(group);
  const selected = groups.find((g) => g.name === group);
  return (
    <section
      aria-label="Dependency explorer"
      className="flex h-full min-h-0 flex-col gap-2 text-sm text-slate-800 dark:text-slate-100"
    >
      {!businessOpen && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Explore dependencies"
            className={card + " flex max-w-full gap-1 overflow-x-auto p-1"}
          >
            {views.map(([name, Icon]) => (
              <button
                type="button"
                key={name}
                aria-pressed={view === name}
                onClick={() => setView(name)}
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
          <select
            className={control + " max-w-full"}
            aria-label="Filter every view by feature or role"
            value={group}
            onChange={(e) => select(e.target.value)}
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
          </select>
        </div>
      )}
      {visible === "Files" ? (
        <div className="relative min-h-0 flex-1">
          <GraphCanvas
            nodes={nodes}
            edges={edges}
            mode="dependency"
            activeFeature={businessOpen ? "all" : group}
            businessFocus={businessFocus}
            onNodeClick={onNodeClick}
          />
        </div>
      ) : (
        <div
          ref={scroll}
          key={visible}
          className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-100/60 p-4 dark:border-white/10 dark:bg-[#0f1627] sm:p-6"
        >
          {!nodes.length ? (
            <p>No supported files in the current scan.</p>
          ) : (
            <>
              {group !== "all" && (
                <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-indigo-100 px-4 py-3 text-xs text-indigo-900 dark:bg-indigo-500/15 dark:text-indigo-100">
                  <strong>{scope.matched.size} matching files</strong>
                  <span>{scope.starts.length - scope.matched.size} direct neighbors</span>
                  <button className="ml-auto underline" onClick={() => select("all")}>
                    Clear filter
                  </button>
                </div>
              )}
              {visible === "Features" && (
                <>
                  <h3 className="text-lg font-semibold">What does this project do?</h3>
                  <p className={muted}>
                    Suggestions come from file names, folders and API paths. Helpers are files imported
                    directly by a feature. A file can support several features.
                  </p>
                  {group !== "all" && (
                    <div className={card + " my-4 p-4"}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-semibold">{selected?.name ?? "Selected files"}</h4>
                        <div className="flex gap-2">
                          <button className={accent} disabled={!path.length} onClick={() => setView("Flow")}>
                            Follow flow <ArrowRight size={14} />
                          </button>
                          <button className={control} onClick={() => setView("Files")}>
                            See graph
                          </button>
                        </div>
                      </div>
                      {example && (
                        <button
                          type="button"
                          className="mt-3 block w-full rounded-lg bg-slate-50 p-3 text-left hover:underline dark:bg-black/20"
                          onClick={() => {
                            trace([example.source, example.target]);
                          }}
                        >
                          <span className="block break-all font-mono text-xs">
                            {example.source} → {example.target}
                          </span>
                          <Evidence link={example} /> · Explore this link
                        </button>
                      )}
                      <div className="mt-3 flex flex-wrap gap-4">
                        {scope.layers.map((layer) => {
                          const count = layer.files.filter((file) => scope.matched.has(file)).length;
                          return count ? (
                            <span key={layer.role}>
                              <Role name={layer.role} /> · {count}
                            </span>
                          ) : null;
                        })}
                      </div>
                      <details className="mt-3 text-xs">
                        <summary className="cursor-pointer">Explore matching files</summary>
                        {[...scope.matched].map((file) => (
                          <button
                            key={file}
                            className="mt-2 block break-all text-left hover:underline"
                            onClick={() => trace([file])}
                          >
                            {file} →
                          </button>
                        ))}
                      </details>
                    </div>
                  )}
                  {!groups.length && (
                    <div className="mt-5 space-y-2">
                      <p>No clear feature names found. Explore the technical layers instead.</p>
                      <button className={accent} onClick={() => setView("Architecture")}>
                        See architecture
                      </button>
                    </div>
                  )}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {groups.map((g) => (
                      <button
                        key={g.name}
                        aria-pressed={group === g.name}
                        onClick={() => {
                          select(g.name);
                          scroll.current?.scrollTo({ top: 0 });
                        }}
                        className={
                          card +
                          " min-w-0 p-4 text-left hover:border-indigo-400 aria-pressed:ring-2 aria-pressed:ring-indigo-500"
                        }
                      >
                        <span className="flex items-center justify-between gap-2 font-semibold">
                          <span className="break-words">{g.name}</span>
                          <ArrowRight size={16} />
                        </span>
                        <span className={muted}>
                          {g.direct} directly matched · {g.helpers} {g.helpers === 1 ? "helper" : "helpers"}
                        </span>
                        <span className="mt-3 block truncate font-mono text-[11px] text-slate-500 dark:text-slate-300">
                          {examples.has(g.name) ? (
                            <>
                              {examples.get(g.name)?.source.split("/").pop()} →{" "}
                              {examples.get(g.name)?.target.split("/").pop()}
                            </>
                          ) : (
                            "No internal link confirmed"
                          )}
                        </span>
                        <span className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                          <span
                            className="bg-indigo-500"
                            style={{ width: (100 * g.direct) / (g.direct + g.helpers) + "%" }}
                          />
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {visible === "Flow" && <Flow scope={scope} path={path} setPath={setTrail} open={onNodeClick} />}
              {visible === "Architecture" &&
                (scope.starts.length ? (
                  <Architecture scope={scope} trace={trace} />
                ) : (
                  <p>No files match this filter.</p>
                ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}
