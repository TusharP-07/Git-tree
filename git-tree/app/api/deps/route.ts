import { withGitHubDeadline } from "@/lib/github";
import { githubLimitResponse } from "@/lib/github";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { fetchRepoTree } from "@/lib/github";
import { analyzeDependencies } from "@/lib/analyzeDependencies";
import { isValidRepository, isValidRevision } from "@/lib/validation";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRateLimitIdentifier } from "@/lib/request-identity";

async function handle(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const owner = searchParams.get("owner");
  const repo = searchParams.get("repo");
  const ref = searchParams.get("ref") ?? undefined;
  if (!owner || !repo || !isValidRepository(owner, repo) || (ref !== undefined && !isValidRevision(ref))) {
    return NextResponse.json({ error: "Invalid repository or revision" }, { status: 400 });
  }
  try {
    const session = await auth();
    const { success, headers } = await checkRateLimit(getRateLimitIdentifier(request, session?.user));
    if (!success) return NextResponse.json({ error: "Dependency analysis limit reached. Please try again later." }, { status: 429, headers });
    const snapshot = await fetchRepoTree(owner, repo, session?.accessToken, ref);
    const result = await analyzeDependencies(owner, repo, snapshot, session?.accessToken);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const limited = githubLimitResponse(error);
    if (limited) return limited;
    const message = error instanceof Error ? error.message : "Failed to analyze dependencies";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export const GET = withGitHubDeadline(handle);
