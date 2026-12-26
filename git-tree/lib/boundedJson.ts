type Result = { ok: true; value: Record<string, unknown> } | { ok: false; status: 400 | 403 | 413 | 415; error: string };

/** Enforce actual UTF-8 bytes, not just an optional Content-Length header. */
export async function readBoundedJson(request: Request, maxBytes: number): Promise<Result> {
  if (request.headers.get("sec-fetch-site") === "cross-site") return { ok: false, status: 403, error: "Cross-site requests are not allowed." };
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) return { ok: false, status: 415, error: "Expected application/json." };
  const tooLarge = { ok: false, status: 413, error: "Request body is too large." } as const;
  const invalid = { ok: false, status: 400, error: "Invalid JSON request." } as const;
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) return tooLarge;
  const reader = request.body?.getReader();
  if (!reader) return invalid;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0, raw = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) { void reader.cancel().catch(() => {}); return tooLarge; }
      raw += decoder.decode(value, { stream: true });
    }
    const value: unknown = JSON.parse(raw + decoder.decode());
    if (!value || typeof value !== "object" || Array.isArray(value)) return invalid;
    return { ok: true, value: value as Record<string, unknown> };
  } catch {
    void reader.cancel().catch(() => {});
    return invalid;
  } finally {
    reader.releaseLock();
  }
}
