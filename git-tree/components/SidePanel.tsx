"use client";

import { useEffect, useState, useRef } from "react";
import { chatTransport } from "@/lib/chatTransport";
import { useChat } from "@ai-sdk/react";
import { isToolUIPart, type UIMessage } from "ai";
import { signIn, useSession } from "next-auth/react";
import FadeContent from "@/components/FadeContent";
import { MessageSquare, FileText, Send, X, Bot, User, Sparkles } from "lucide-react";

type Evidence = {
  version?: string | null;
  status: "empty" | "unmatched" | "matched";
  sources: Array<{ id: string; path: string; line: number }>;
};

function Sources({ evidence }: { evidence?: Evidence }) {
  if (!evidence) return null;
  return <div className="mt-3 border-t border-slate-200 pt-2 text-xs leading-5 text-slate-600 dark:border-white/10 dark:text-slate-300">
    {evidence.status === "empty" ? "No saved context yet. Save documents or notes in Project context."
      : evidence.status === "unmatched" ? "No matching excerpts found. This response used repository information only."
      : <details>
        <summary className="cursor-pointer font-medium text-indigo-700 dark:text-indigo-300">Excerpts provided ({evidence.sources.length})</summary>
        <ul>{evidence.sources.map(source => <li key={source.id} className="break-all">[{source.id}] {source.path} · Line {source.line}</li>)}</ul>
      </details>}
  </div>;
}

interface SidePanelProps {
  filePath: string | null;
  owner: string;
  repo: string;
  revision?: string;
  contextGeneration?: number;
  onClose: () => void;
  isOpen: boolean;
}

export default function SidePanel({ filePath, owner, repo, revision, contextGeneration, onClose, isOpen }: SidePanelProps) {
  const { data: session } = useSession();
  const [saveHistory,setSaveHistory] = useState(false);
  const [historyStatus,setHistoryStatus] = useState("");
  async function deleteHistory() {
    if (!window.confirm("Delete all your saved chat history across repositories?")) return;
    const response = await fetch("/api/chat/history",{method:"DELETE",headers:{"x-delete-history":"1"}}).catch(()=>null);
    setHistoryStatus(response?.ok ? "Saved history deleted." : "Could not delete saved history.");
    if (response?.ok) setSaveHistory(false);
  }
  const [consent, setConsent] = useState(false);
  const [useContext, setUseContext] = useState(false);
  const [evidence, setEvidence] = useState<Evidence>();
  const [summary, setSummary] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [summaryAttempt, setSummaryAttempt] = useState(0);
  const [needsGitHubLogin, setNeedsGitHubLogin] = useState(false);
  const [tabOverride, setTabOverride] = useState<{ path: string | null; tab: "summary" | "chat" } | null>(null);
  const activeTab = tabOverride?.path === filePath ? tabOverride.tab : filePath ? "summary" : "chat";
  const setActiveTab = (tab: "summary" | "chat") => setTabOverride({ path: filePath, tab });
  const summaryCache = useRef(new Map<string, { summary: string; context?: Evidence }>());
  const [input, setInput] = useState("");
  const [isClosing, setIsClosing] = useState(false);

  // Keep context-derived replies out of ordinary chat history when switched off.
  const chatId = JSON.stringify([owner, repo, revision]);
  type Message = UIMessage<{ context?: Evidence }>;
  const ordinary = useChat<Message>({ transport: chatTransport<Message>(), id: chatId });
  const contextual = useChat<Message>({ transport: chatTransport<Message>(), id: chatId + "/context/" + contextGeneration });
  const { messages, sendMessage, regenerate, setMessages, clearError, status, error: chatError } = useContext ? contextual : ordinary;
  
  const chatLoading = status === "streaming" || status === "submitted";

  const closePanel = () => {
    setIsClosing(true);
    window.setTimeout(() => {
      setIsClosing(false);
      setTabOverride(null);
      onClose();
    }, 180);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (chatLoading || !input.trim()) return;
    void sendMessage({ text: input.trim() }, { body: { owner, repo, ref: revision, useContext, saveHistory } });
    setInput("");
  };

  const retryChat = () => {
    if (!chatLoading) void regenerate({ body: { owner, repo, ref: revision, useContext, saveHistory } });
  };
  const lastMessage = messages.at(-1);
  const incomplete = !chatLoading && lastMessage && (lastMessage.role === "user" || (lastMessage.role === "assistant" && !lastMessage.parts.some(part => part.type === "text" && part.text.trim())));

  const chatScrollRef = useRef<HTMLDivElement>(null);

  // Auto scroll chat
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, chatLoading]);

  // Load summary logic
  useEffect(() => {
    if (!consent || !session?.user?.id || !isOpen || !filePath || activeTab !== "summary") return;
    const controller = new AbortController();
    const cacheKey = JSON.stringify([owner, repo, revision, filePath, useContext]);
    async function loadSummary() {
      // The workspace remounts on user, repository or revision changes.
      setEvidence(undefined);
      const cached = summaryCache.current.get(cacheKey);
      if (cached && !useContext) {
        setSummary(cached.summary);
        setLoading(false);
        setError("");
        setNeedsGitHubLogin(false);
        return;
      }
      setLoading(true);
      setError("");
      setNeedsGitHubLogin(false);
      setSummary("");
      try {
        const response = await fetch("/api/summary", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ consent, owner, repo, path: filePath, ref: revision, useContext, cachedVersion: cached?.context?.version }),
          signal: controller.signal,
        });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (response.status === 401) setNeedsGitHubLogin(true);
        if (!response.ok) throw new Error(data.error || "Could not generate a summary");
        
        const result = data.unchanged && cached ? cached : data;
        setEvidence(result.context);
        setSummary(result.summary);
        if (revision && !data.unchanged) {
          if (summaryCache.current.size >= 50) {
            const oldest = summaryCache.current.keys().next().value;
            if (oldest !== undefined) summaryCache.current.delete(oldest);
          }
          summaryCache.current.set(cacheKey, { summary: result.summary, context: result.context });
        }
      } catch (requestError) {
        if (controller.signal.aborted) return;
        setError(requestError instanceof Error ? requestError.message : "Could not generate a summary");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadSummary();
    return () => controller.abort();
  }, [consent, session?.user?.id, filePath, owner, repo, activeTab, revision, isOpen, useContext, contextGeneration, summaryAttempt]);

  if (!isOpen) return null;

  return (
    <FadeContent
      trigger="mount"
      effect="focus"
      blur={6}
      duration={0.42}
      ease="power3.out"
      className={`fixed bottom-3 right-3 top-3 z-30 w-[min(24rem,calc(100vw-1.5rem))] transition-all duration-200 ${isClosing ? "translate-x-5 scale-[0.98] opacity-0" : "translate-x-0 scale-100 opacity-100"}`}
    >
      <aside className="relative flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-2xl shadow-slate-950/15 backdrop-blur-xl dark:border-white/10 dark:bg-[#121a2e]/95 dark:shadow-black/40">
      <div className="pointer-events-none absolute -right-20 -top-20 h-44 w-44 rounded-full bg-indigo-400/15 blur-3xl dark:bg-indigo-500/15" />
      <div className="flex items-center justify-between border-b border-slate-200 p-4 dark:border-white/10">
        <div className="flex gap-2">
          <button
            onClick={() => setActiveTab("summary")}
            disabled={!filePath}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200 hover:-translate-y-0.5 ${activeTab === "summary" ? "bg-indigo-100 text-indigo-700 shadow-sm dark:bg-indigo-500/20 dark:text-indigo-300" : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/5"} disabled:opacity-50`}
          >
            <FileText size={16} /> Summary
          </button>
          <button
            onClick={() => setActiveTab("chat")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200 hover:-translate-y-0.5 ${activeTab === "chat" ? "bg-indigo-100 text-indigo-700 shadow-sm dark:bg-indigo-500/20 dark:text-indigo-300" : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/5"}`}
          >
            <MessageSquare size={16} /> Chat
          </button>
        </div>
        <button type="button" onClick={closePanel} aria-label="Close panel" className="rounded-lg p-1.5 text-slate-400 transition-all duration-200 hover:rotate-90 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-100">
          <X size={18} />
        </button>
      </div>

      {session?.user?.id && <div className="border-b border-slate-200 px-4 py-3 dark:border-white/10">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" className="accent-indigo-600" checked={useContext} disabled={chatLoading}
            onChange={event => setUseContext(event.target.checked)} />
          Use saved project context
        </label>
        <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">Shares matching saved excerpts with OpenAI for summaries and a separate chat. Drafts stay local.</p>
        <details className="mt-2 text-xs"><summary className="cursor-pointer">Chat privacy</summary>
          <label className="block py-2"><input type="checkbox" checked={saveHistory} disabled={chatLoading || useContext} onChange={e=>setSaveHistory(e.target.checked)}/> Save new chat turns for 30 days (without project context)</label>
          <button type="button" disabled={chatLoading} className="underline" onClick={deleteHistory}>Delete all my saved chats</button>
          <p role="status">{historyStatus}</p>
        </details>
      </div>}
      {!session?.user?.id ? <button className="p-5 underline" onClick={() => signIn("github")}>Sign in with GitHub to use AI</button> : !consent ? <div className="space-y-3 p-5 text-sm">
        <p>OpenAI will receive your questions and selected repository content, including private code. Saved excerpts are optional. Sensitive values may escape filtering. Check AI answers against the source.</p>
        <button className="rounded-lg bg-indigo-600 p-3 text-white" onClick={() => setConsent(true)}>Allow AI for this revision</button>
      </div> : activeTab === "summary" ? (
        <div className="flex-1 overflow-y-auto p-5">
          <h3 className="mb-4 break-all text-sm font-semibold text-slate-800 dark:text-slate-100">{filePath}</h3>
          {loading && <div className="space-y-3"><div className="h-3 w-full animate-pulse rounded bg-slate-200 dark:bg-white/10" /><div className="h-3 w-5/6 animate-pulse rounded bg-slate-200 dark:bg-white/10" /><div className="h-3 w-4/6 animate-pulse rounded bg-slate-200 dark:bg-white/10" /></div>}
          {error && (
            <div className="space-y-3">
              <p className="text-sm text-rose-600 dark:text-rose-300">{error}</p>
              {!needsGitHubLogin && <button type="button" onClick={() => setSummaryAttempt(n => n + 1)} className="rounded-lg border border-current px-3 py-2 text-sm font-semibold">Retry summary</button>}
              {needsGitHubLogin && (
                <button
                  type="button"
                  onClick={() => signIn("github")}
                  className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-indigo-500"
                >
                  Sign in with GitHub
                </button>
              )}
            </div>
          )}
          {!loading && summary && <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">{summary}</p>}
          {!loading && useContext && <Sources evidence={evidence}/>}
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          {messages.length > 0 && <div className="flex justify-end border-b border-slate-200 px-4 py-2 dark:border-white/10"><button type="button" disabled={chatLoading} onClick={() => { setMessages([]); clearError(); setInput(""); }} title="Start a fresh conversation in this view" className="text-xs font-semibold text-indigo-600 disabled:opacity-50 dark:text-indigo-300">New chat</button></div>}
          <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
            {chatError && (
              <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-200">
                {chatError.message.includes("Request body is too large") || chatError.message.includes("Invalid messages format") ? "This conversation may be too long. Start a new chat to continue." : chatError.message || "Chat could not complete. Please try again."}
              </p>
            )}
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-slate-500 dark:text-slate-400">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-600 shadow-sm ring-1 ring-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-400/20">
                  <Sparkles size={22} />
                </div>
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">Ask anything about {repo}</p>
                <p className="mt-2 max-w-56 text-xs leading-relaxed opacity-70">I can inspect files, trace code paths, and explain how the project fits together.</p>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={`animate-in fade-in slide-in-from-bottom-2 flex gap-3 duration-300 ${m.role === 'user' ? 'flex-row-reverse' : ''}`}>
                  <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${m.role === 'user' ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
                    {m.role === 'user' ? <User size={16} /> : <Bot size={16} />}
                  </div>
                  <div className={`flex min-w-0 flex-col text-sm ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                    <div className={`rounded-2xl px-4 py-2 leading-relaxed shadow-sm ${m.role === 'user' ? 'bg-indigo-600 text-white shadow-indigo-500/15' : 'bg-slate-100 text-slate-800 dark:bg-white/5 dark:text-slate-200'}`}>
                      {m.parts.filter((part) => part.type === "text").map((part) => part.text).join("").trim() || (
                        <span className="italic opacity-60">
                          {chatLoading && m.id === lastMessage?.id ? (m.parts.some(isToolUIPart) ? "Exploring repository..." : "Thinking...") : "No answer was generated."}
                        </span>
                      )}
                    </div>
                    {useContext && m.role === "assistant" && <Sources evidence={m.metadata?.context}/>}
                  </div>
                </div>
              ))
            )}
            {!chatLoading && (incomplete || chatError) && messages.length > 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100"><p>The assistant could not finish this response.</p><button type="button" onClick={retryChat} className="mt-2 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500">Retry last question</button></div>}
            {chatLoading && (
              <div className="flex gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <Bot size={16} />
                </div>
                <div className="flex items-center rounded-2xl bg-slate-100 px-4 py-3 shadow-sm dark:bg-white/5">
                  <div className="flex gap-1">
                    <div className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: '0ms' }} />
                    <div className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: '150ms' }} />
                    <div className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: '300ms' }} />
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="border-t border-slate-200 bg-white/60 p-3 backdrop-blur-sm dark:border-white/10 dark:bg-[#121a2e]/60">
            <form onSubmit={handleFormSubmit} className="relative flex items-center">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about the codebase..."
                className="w-full rounded-full border border-slate-300 bg-white py-2.5 pl-4 pr-11 text-sm shadow-sm transition-all duration-200 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 dark:border-white/20 dark:bg-white/5 dark:text-white dark:focus:border-indigo-400"
              />
              <button
                type="submit"
                disabled={chatLoading || !(input || '').trim()}
                className="absolute right-1.5 rounded-full p-2 text-indigo-600 transition-all duration-200 hover:-translate-y-0.5 hover:bg-indigo-50 hover:shadow-sm active:scale-90 disabled:opacity-50 dark:text-indigo-400 dark:hover:bg-white/10"
              >
                <Send size={16} />
              </button>
            </form>
          </div>
        </div>
      )}
      </aside>
    </FadeContent>
  );
}
