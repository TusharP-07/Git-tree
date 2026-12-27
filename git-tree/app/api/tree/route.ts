import { withGitHubDeadline } from "@/lib/github";
import { githubLimitResponse } from "@/lib/github";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { fetchRepoTree } from "@/lib/github";
import { isValidRepository, isValidRevision } from "@/lib/validation";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRateLimitIdentifier } from "@/lib/request-identity";

async function handle(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const owner = searchParams.get("owner");
  const repo = searchParams.get("repo");
  const ref = searchParams.get("ref") ?? undefined;

  if (!owner || !repo || !isValidRepository(owner, repo) || (ref !== undefined && !isValidRevision(ref))) {
    return NextResponse.json(
      { error: "Missing owner or repo parameter" },
      { status: 400 }
    );
  }

  try {
    const session = await auth();
    const accessToken = session?.accessToken;
    const { success, headers } = await checkRateLimit(
      getRateLimitIdentifier(request, session?.user)
    );

    if (!success) {
      return NextResponse.json(
        { error: "Repository request limit reached. Please try again later." },
        { status: 429, headers }
      );
    }

    const snapshot = await fetchRepoTree(owner, repo, accessToken, ref);
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    const limited = githubLimitResponse(err);
    if (limited) return limited;
    console.error("[tree] error:", err);
    const message = err instanceof Error ? err.message : "Failed to fetch repository";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export const GET = withGitHubDeadline(handle);
