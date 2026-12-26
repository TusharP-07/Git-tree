import { githubLimitResponse } from "@/lib/github";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { fetchComparePayload, fetchRepoTree } from "@/lib/github";
import { analyzeSnapshot } from "@/lib/snapshot";
import { analyzeDependencies } from "@/lib/analyzeDependencies";
import { compareTrees, summarizeComparePayload } from "@/lib/compareRevisions";
import { isValidRepository } from "@/lib/validation";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRateLimitIdentifier } from "@/lib/request-identity";

const SHA = /^[a-f0-9]{40}$/i;
const source = /\.(js|jsx|ts|tsx|py)$/i;
const responseHeaders = { "Cache-Control": "private, no-store" };
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const owner = q.get("owner"), repo = q.get("repo"), before = q.get("before"), after = q.get("after"), kind = q.get("kind");
  if (!owner || !repo || !isValidRepository(owner, repo) || !before || !after || !SHA.test(before) || !SHA.test(after) || !["changes", "stack", "connections"].includes(kind ?? "")) return NextResponse.json({ error: "Invalid comparison request." }, { status: 400 });
  try {
    const session = await auth();
    const token = session?.accessToken;
    const { success, headers } = await checkRateLimit(getRateLimitIdentifier(request, session?.user));
    if (!success) return NextResponse.json({ error: "Request limit reached. Try again in a minute." }, { status: 429, headers });
    if (kind === "changes") {
      if (before === after) return NextResponse.json({ available: true, limited: false, files: [], commits: [] }, { headers: responseHeaders });
      const payload = await fetchComparePayload(owner, repo, before, after, token);
      return NextResponse.json(summarizeComparePayload(payload, before), { headers: responseHeaders });
    }
    const left = await fetchRepoTree(owner, repo, token, before);
    const right = before === after ? left : await fetchRepoTree(owner, repo, token, after);
    if (left.commitSha !== before || right.commitSha !== after) throw new Error("Comparison returned a different version.");
    if (kind === "stack") {
      const a = await analyzeSnapshot(owner, repo, left, token);
      const b = before === after ? a : await analyzeSnapshot(owner, repo, right, token);
      return NextResponse.json({ left: a, right: b }, { headers: responseHeaders });
    }
    // Use identical source candidates across versions, prioritizing changed files. Guests get a small preview.
    const limit = token ? 60 : 12;
    const paths = compareTrees(left, right).rows.filter(row => source.test(row.key))
      .sort((a, b) => Number(a.status === "unchanged") - Number(b.status === "unchanged") || a.key.localeCompare(b.key)).slice(0, limit).map(row => row.key);
    const options = { paths, limit, allTargets: true };
    const a = await analyzeDependencies(owner, repo, left, token, options);
    const b = before === after ? a : await analyzeDependencies(owner, repo, right, token, options);
    return NextResponse.json({ left: a, right: b }, { headers: responseHeaders });
  } catch (error) {
    const limited = githubLimitResponse(error);
    if (limited) return limited;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not complete comparison." }, { status: 502, headers: responseHeaders });
  }
}
