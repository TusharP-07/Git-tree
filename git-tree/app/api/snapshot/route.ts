import { withGitHubDeadline } from "@/lib/github";
import { githubLimitResponse } from "@/lib/github";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { loadSnapshotOverview } from "@/lib/snapshot";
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
    if (!success) return NextResponse.json({ error: "Snapshot request limit reached." }, { status: 429, headers });
    const result = await loadSnapshotOverview(owner, repo, session?.accessToken, ref);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const limited = githubLimitResponse(error);
    if (limited) return limited;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not analyze snapshot" }, { status: 502 });
  }
}

export const GET = withGitHubDeadline(handle);
