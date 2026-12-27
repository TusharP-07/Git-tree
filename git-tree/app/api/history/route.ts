import { withGitHubDeadline } from "@/lib/github";
import { githubLimitResponse } from "@/lib/github";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { fetchRepoHistory, isHistoryKind } from "@/lib/github";
import { isValidRepository } from "@/lib/validation";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRateLimitIdentifier } from "@/lib/request-identity";

async function handle(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const owner = searchParams.get("owner");
  const repo = searchParams.get("repo");
  const kind = searchParams.get("kind") ?? "commits";
  const rawPage = searchParams.get("page") ?? "1";
  const page = Number(rawPage);
  if (!owner || !repo || !isValidRepository(owner, repo) || !isHistoryKind(kind) || !/^\d+$/.test(rawPage) || !Number.isInteger(page) || page < 1 || page > 1000) {
    return NextResponse.json({ error: "Invalid repository history request" }, { status: 400 });
  }
  try {
    const session = await auth();
    const { success, headers } = await checkRateLimit(getRateLimitIdentifier(request, session?.user));
    if (!success) return NextResponse.json({ error: "History request limit reached." }, { status: 429, headers });
    const result = await fetchRepoHistory(owner, repo, kind, page, session?.accessToken);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const limited = githubLimitResponse(error);
    if (limited) return limited;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load history" }, { status: 502 });
  }
}

export const GET = withGitHubDeadline(handle);
