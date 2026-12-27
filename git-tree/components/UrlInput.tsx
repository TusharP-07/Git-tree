"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { parseGitHubUrl } from "@/lib/repositoryUrl";
import ProjectContext from "./ProjectContext";

export default function UrlInput() {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const router = useRouter();
  const [pending, startNavigation] = useTransition();
  const repository = parseGitHubUrl(url);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseGitHubUrl(url);

    if (!parsed) {
      setError("Please enter a valid GitHub repository URL");
      return;
    }

    setError("");
    startNavigation(() => router.push(`/graph/${parsed.owner}/${parsed.repo}`));
  }

  return (
    <div className="mx-auto w-full max-w-xl text-left">
    <form onSubmit={handleSubmit}>
      <label htmlFor="repository-url" className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200">GitHub repository URL</label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          id="repository-url"
          type="text"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://github.com/facebook/react"
          className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-950 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-slate-950/60 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-indigo-400 dark:focus:ring-indigo-400/20"
        />
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending}
          className="rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:-translate-y-0.5 hover:from-indigo-500 hover:to-violet-500 hover:shadow-indigo-500/35 focus:outline-none focus:ring-4 focus:ring-indigo-500/30"
        >
          <span className="relative block">
            <span className={pending ? "invisible" : ""}>Visualize</span>
            {pending && <span role="status" className="absolute inset-0 flex items-center justify-center gap-1">
              <span className="sr-only">Opening repository</span>
              {[0, 1, 2].map(i => <span key={i} className="graph-pulse size-1.5 rounded-full bg-current" style={{ animationDelay: i * 120 + "ms" }}/>)}
            </span>}
          </span>
        </button>
      </div>
      {error && <p className="mt-3 text-sm text-rose-600 dark:text-rose-300">{error}</p>}
    </form>
    {repository && <div className="mt-3"><ProjectContext {...repository} /></div>}
    </div>
  );
}
