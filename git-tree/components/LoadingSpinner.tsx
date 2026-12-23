export default function LoadingSpinner({ text = "Loading..." }: { text?: string }) {
  return (
    <div className="flex h-full min-h-64 flex-col items-center justify-center gap-4 rounded-2xl border border-slate-200 bg-white/70 py-12 shadow-xl shadow-slate-950/5 backdrop-blur-xl dark:border-white/10 dark:bg-[#11172a]/80 dark:shadow-black/30">
      <svg aria-hidden="true" width="52" height="36" viewBox="0 0 52 36" className="text-indigo-600 dark:text-indigo-400">
        <path d="M7 18H19C27 18 25 7 33 7H45M19 18C27 18 25 29 33 29H45" fill="none" stroke="currentColor" strokeWidth="2" opacity=".35"/>
        {[[7,18],[21,18],[45,7],[45,29]].map(([x,y], i) =>
          <circle key={i} className="graph-pulse" cx={x} cy={y} r="4.5" fill="currentColor" style={{ animationDelay: i * 120 + "ms" }}/>
        )}
      </svg>
      <p role="status" className="text-sm font-medium text-slate-500 dark:text-slate-400">{text}</p>
    </div>
  );
}
