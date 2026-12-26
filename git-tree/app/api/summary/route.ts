import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { contextInstructions, loadSavedContext, selectContext } from "@/lib/aiContext";
import { fetchFileContent } from "@/lib/github";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRateLimitIdentifier } from "@/lib/request-identity";
import { isSafeRepositoryPath, isValidRepository, isValidRevision } from "@/lib/validation";

const OPENAI_RESPONSES_API_URL = "https://api.openai.com/v1/responses";
const OPENAI_SUMMARY_MODEL = "gpt-6-luna";

const MAX_CONTENT_CHARS = 8000; // keep prompt small — cost & latency control

export async function POST(request: NextRequest) {
  try {
    const { owner, repo, path, ref, useContext, cachedVersion } = await request.json();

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
    const { success, headers } = await checkRateLimit(rateLimitKey);
    
    if (!success) {
      return NextResponse.json(
        { error: "Summary limit reached. Please try again later." },
        { status: 429, headers }
      );
    }

    if (!process.env.OPENAI_API_KEY) {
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
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: OPENAI_SUMMARY_MODEL,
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
        { error: code === "expired_secret_key"
          ? "The server’s OpenAI key has expired. Ask the project administrator to replace it."
          : openAiRes.status === 401
          ? "AI summaries are unavailable because the server's OpenAI credentials were rejected."
          : "AI summary generation failed" },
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
    const message = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
