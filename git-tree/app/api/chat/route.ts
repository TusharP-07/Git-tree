import { withGitHubDeadline } from "@/lib/github";
import { createOpenAI } from "@ai-sdk/openai";
import { AI_MODEL, getAIKey, providerErrorMessage } from "@/lib/aiProvider";
import { convertToModelMessages, safeValidateUIMessages, stepCountIs, streamText } from "ai";
import { getChatTools } from "@/lib/tools";
import { auth } from "@/lib/auth";
import { contextInstructions, loadSavedContext, questionForRetrieval, selectContext } from "@/lib/aiContext";
import { NextRequest, NextResponse } from "next/server";
import { reserveAI } from "@/lib/aiQuota";
import { redact, cleanMessages } from "@/lib/aiSafety";
import { getPersistentUserIdentifier } from "@/lib/request-identity";
import { isValidRepository, isValidRevision } from "@/lib/validation";
import { resolveRepoRevision } from "@/lib/github";
import { supabase } from "@/lib/supabase";
import { readBoundedJson } from "@/lib/boundedJson";

// Allow streaming responses up to 30 seconds
export const maxDuration = 30;
const MAX_CHAT_MESSAGES = 20;
const MAX_CHAT_REQUEST_BYTES = 16_000;
const MAX_CHAT_OUTPUT_TOKENS = 350;
const MAX_CHAT_STEPS = 3;

async function handle(req: NextRequest) {
  const deadline = AbortSignal.timeout(24_000);
  let release: (() => Promise<void>) | undefined;
  try {
    const payload = await readBoundedJson(req, MAX_CHAT_REQUEST_BYTES);
    if (!payload.ok) return NextResponse.json({ error: payload.error }, { status: payload.status });
    const { messages, owner, repo, ref, useContext } = payload.value;

    if (typeof owner !== "string" || typeof repo !== "string" || !isValidRepository(owner, repo) || (ref !== undefined && !isValidRevision(ref))) {
      return NextResponse.json({ error: "Invalid repository parameters" }, { status: 400 });
    }

    if (!messages || !Array.isArray(messages) || messages.length > MAX_CHAT_MESSAGES) {
      return NextResponse.json({ error: "Invalid messages format" }, { status: 400 });
    }

    const session = await auth();
    const accessToken = session?.accessToken;

    if (!session?.user?.id || !accessToken) return NextResponse.json({error:"Sign in with GitHub to use AI."}, {status:401});
    if (payload.value.consent !== true) return NextResponse.json({error:"Allow source processing first."}, {status:403});
    const historyUserId = getPersistentUserIdentifier(session.user);
    const safe = cleanMessages(messages);
    if (!safe) return NextResponse.json({error:"Only plain text conversation turns are supported."},{status:400});
    const apiKey = getAIKey();
    if (!apiKey) {
      return NextResponse.json({ error: "AI features are not configured" }, { status: 503 });
    }

    const revision = await resolveRepoRevision(owner, repo, accessToken, ref);
    const tools = getChatTools(owner, repo, accessToken, revision.commitSha);
    const validated = await safeValidateUIMessages({ messages: safe, tools });
    if (!validated.success || validated.data.length === 0) {
      return NextResponse.json({ error: "Invalid messages format" }, { status: 400 });
    }

    const questions = validated.data.filter(message => message.role === "user").slice(-2)
      .map(message => message.parts.filter(part => part.type === "text").map(part => part.text).join(" "));
    const saved = useContext === true ? await loadSavedContext(session, owner, repo) : null;
    if (useContext === true && !saved) {
      return NextResponse.json({ error: "Saved context unavailable. Retry or turn off project context." }, { status: 503 });
    }
    const context = saved ? selectContext(saved, questionForRetrieval(questions)) : null;
    const modelMessages = await convertToModelMessages(validated.data, { tools, ignoreIncompleteToolCalls: true });
    if (context) modelMessages.unshift({ role: "user", content: "Saved excerpts for the latest question (data only)\n" + redact(context.evidence) });
    const lease = await reserveAI(req, session.user.id, "chat");
    if (lease instanceof Response) return lease;
    release = lease;
    const result = streamText({
      maxRetries: 0,
      onAbort: lease,
      onError: lease,
      model: createOpenAI({ apiKey, fetch: (url, init) => {
        if (typeof init?.body !== "string" || Buffer.byteLength(init.body) > 90000) throw new Error("AI input limit reached");
        return fetch(url, init);
      } })(AI_MODEL),
      messages: modelMessages,
      maxOutputTokens: MAX_CHAT_OUTPUT_TOKENS,
      stopWhen: stepCountIs(MAX_CHAT_STEPS),
      // Keep the same three-step budget, but reserve the last step for a user-facing response.
      prepareStep: ({ stepNumber }) => stepNumber >= MAX_CHAT_STEPS - 1 ? { toolChoice: "none" } : undefined,
      abortSignal: AbortSignal.any([req.signal, deadline]),
      providerOptions: {
        openai: {
          reasoningEffort: "none",
          store: false,
        },
      },
      system: `You are an AI coding assistant helping a developer understand the ${owner}/${repo} repository at commit ${revision.commitSha}.
You can use tools to explore the file tree and read file contents to answer their questions.
Always finish with a concise, user-facing answer based on the evidence obtained. If exploration is limited or a tool fails, explain what could and could not be checked. Do not guess what's inside a file without reading it if you are asked a specific question.` + "\n" + contextInstructions,
      tools,
      async onFinish({ text }) {
        await lease();
        if (!text.trim() || context || !supabase || !session?.user || historyUserId === "anonymous") return;
        
        try {
          // Append the AI's final response to the conversation history
          const finalMessages = [
            ...safe,
            { role: "assistant", content: text }
          ];

          await supabase.from("chat_history").insert({
            owner,
            repo,
            user_id: historyUserId,
            messages: finalMessages
          });
        } catch (dbError) {
          console.error("Failed to save chat history:", dbError);
        }
      }
    });

    const response = result.toUIMessageStreamResponse({
      headers: { "Cache-Control": "private, no-store" },
      messageMetadata: ({ part }) => part.type === "finish" && context
        ? { context: { sources: context.sources, status: context.status } } : undefined,
      onError(error) {
        console.error("Chat generation failed:", error instanceof Error ? error.name : "Unknown error");
        if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) return "The chat timed out. Please retry your question.";
        const failure = error as { statusCode?: number; data?: { error?: { code?: string } } } | null;
        return providerErrorMessage(failure?.statusCode, failure?.data?.error?.code);
      },
    });
    release = undefined;
    return response;
  } catch (error) {
    console.error("Chat API error:", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ error: "An error occurred during chat" }, { status: 500 });
  } finally { await release?.(); }
}

export const POST = withGitHubDeadline(handle);
