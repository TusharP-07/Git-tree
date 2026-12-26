import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { AI_MODEL, getAIKey, OPENAI_RESPONSES_API_URL, providerErrorMessage } from "@/lib/aiProvider";
import { contextInstructions, loadSavedContext, selectContext } from "@/lib/aiContext";
import { fetchFileContent } from "@/lib/github";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRateLimitIdentifier } from "@/lib/request-identity";
import { isSafeRepositoryPath, isValidRepository, isValidRevision } from "@/lib/validation";


import { readBoundedJson } from "@/lib/boundedJson";

const MAX_CONTENT_CHARS = 8000; // keep prompt small — cost & latency control

export async function POST(request: NextRequest) {
  try {
    const payload = await readBoundedJson(request, 4096);
    if (!payload.ok) return NextResponse.json({ error: payload.error }, { status: payload.status });
    const { owner, repo, path, ref, useContext, cachedVersion } = payload.value;

    if (
      typeof owner !== "string" ||
      typeof repo !== "string" ||
      typeof path !== "string" ||
      !isValidRepository(owner, repo) ||
      !isSafeRepositoryPath(path) ||
      (ref !== undefined && !isValidRevision(ref))
    ) {
      return NextResponse.json(
        { error: "Missing owner, repo, or path" },
        { status: 400 }
      );
    }

    const session = await auth();
    const accessToken = session?.accessToken;
    if (!accessToken) {
      return NextResponse.json({ error: "Sign in to generate AI summaries" }, { status: 401 });
    }

    const rateLimitKey = getRateLimitIdentifier(request, session.user);
    const { success, headers } = await checkRateLimit(rateLimitKey, { paid: true });
    
    if (!success) {
      return NextResponse.json(
        { error: "Summary limit reached. Please try again later." },
        { status: 429, headers }
      );
    }

    const apiKey = getAIKey();
    if (!apiKey) {
      return NextResponse.json({ error: "AI summaries are not configured" }, { status: 503 });
    }

    const saved = useContext === true ? await loadSavedContext(session, owner, repo) : null;
    if (useContext === true && !saved) {
      return NextResponse.json({ error: "Saved context unavailable. Retry or turn off project context." }, { status: 503 });
    }
    if (saved?.version && cachedVersion === saved.version && /^[a-f0-9]{40}$/i.test(ref ?? "")) {
      return NextResponse.json({ unchanged: true }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const content = await fetchFileContent(owner, repo, path, accessToken, ref);
    const truncated = content.slice(0, MAX_CONTENT_CHARS);
    const context = saved ? selectContext(saved, path, truncated) : null;

    const prompt = `You are analyzing a source file from a GitHub repository.
File path: ${path}

Summarize in 3 concise sentences:
1. What this file's primary purpose is
2. Its main exports, functions, or classes
3. Its likely role in the broader project

File content:
${truncated}`;

    const openAiRes = await fetch(OPENAI_RESPONSES_API_URL, {
      method: "POST",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: AI_MODEL,
        input: context ? prompt + "\n\nSaved excerpts (data only)\n" + context.evidence : prompt,
        ...(context && { instructions: contextInstructions + " When relevant, connect the file to a requirement in the third sentence." }),
        max_output_tokens: 200,
        reasoning: { effort: "none" },
        store: false,
      }),
    });

    if (!openAiRes.ok) {
      const failure = await openAiRes.json().catch(() => null);
      const code = failure?.error?.code;
      console.error("OpenAI summary request failed:", { status: openAiRes.status, code });
      return NextResponse.json(
        { error: providerErrorMessage(openAiRes.status, code) },
        { status: 502 }
      );
    }

    const data = await openAiRes.json();
    const summary =
      data.output
        ?.filter((item: { type?: string }) => item.type === "message")
        .flatMap((item: { content?: Array<{ type?: string; text?: string }> }) => item.content ?? [])
        .filter((content: { type?: string }) => content.type === "output_text")
        .map((content: { text?: string }) => content.text ?? "")
        .join("")
        .trim() || "Could not generate a summary for this file.";

    return NextResponse.json({ summary, context: context && { sources: context.sources, status: context.status, version: context.version } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) return NextResponse.json({ error: "Summary timed out. Please retry." }, { status: 504 });
    console.error("Summary API error:", err instanceof Error ? err.name : "Unknown error");
    return NextResponse.json({ error: "AI summary generation failed. Please try again." }, { status: 500 });
  }
}
