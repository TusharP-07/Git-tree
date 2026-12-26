type GraphKind = "tree" | "deps";
const SHA = /^[a-f0-9]{40}$/i;

export async function fetchGraphStage<T extends { commitSha: string }>(
  kind: GraphKind, owner: string, repo: string, ref: string | undefined,
  signal: AbortSignal, timeoutMs = kind === "tree" ? 25_000 : 65_000
): Promise<T> {
  const query = new URLSearchParams({ owner, repo });
  if (ref) query.set("ref", ref);
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = AbortSignal.any([signal, timeout]);
  try {
    const response = await fetch(`/api/${kind}?${query}`, { signal: combined, cache: "no-store" });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(typeof body?.error === "string" ? body.error : `Could not load ${kind} (${response.status}). Please retry.`);
    }
    const data = await response.json() as T;
    if (!data || typeof data.commitSha !== "string" || !SHA.test(data.commitSha)) throw new Error("Repository returned an invalid revision.");
    if (ref && SHA.test(ref) && data.commitSha.toLowerCase() !== ref.toLowerCase()) throw new Error("Repository revision changed unexpectedly. Please retry.");
    return data;
  } catch (error) {
    if (timeout.aborted && !signal.aborted) throw new Error("Repository request timed out. Please retry.");
    throw error;
  }
}
