import { auth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { checkRateLimit } from "@/lib/rate-limit";
import { isValidRepository } from "@/lib/validation";
import { validateDocuments } from "@/lib/projectContext";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function readPayload(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0, raw = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 1_000_000) { await reader.cancel(); throw new Error(); }
    raw += decoder.decode(value, { stream: true });
  }
  const body = JSON.parse(raw + decoder.decode());
  if (body.version !== null && (typeof body.version !== "string" || !/^[0-9a-f-]{36}$/i.test(body.version))) throw new Error();
  return { documents: validateDocuments(body.documents), version: body.version as string | null };
}

async function handle(request: Request) {
  const url = new URL(request.url);
  const owner = url.searchParams.get("owner") ?? "";
  const repo = url.searchParams.get("repo") ?? "";
  if (!isValidRepository(owner, repo)) return reply({ error: "Invalid repository." }, 400);
  if (request.method === "PUT" && (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("x-git-tree-context") !== "1" || request.headers.get("sec-fetch-site") === "cross-site")) {
    return reply({ error: "Invalid context request." }, 403);
  }
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !session?.accessToken) return reply({ error: "Sign in again to access private context." }, 401);
  if (!supabase) return reply({ error: "Private storage is unavailable." }, 503);
  if (!(await checkRateLimit("context:" + userId)).success) return reply({ error: "Too many requests. Try again shortly." }, 429);
  try {
    const github = await fetch("https://api.github.com/repos/" + owner + "/" + repo, {
      headers: { Authorization: "Bearer " + session.accessToken, Accept: "application/vnd.github+json" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!github.ok) return reply({ error: "Could not verify GitHub repository access." }, 403);
    const metadata = await github.json();
    if (!Number.isSafeInteger(metadata.id)) return reply({ error: "Invalid GitHub response." }, 502);
    const scope = { user_id: userId, repository_id: String(metadata.id) };
    const table = supabase.from("project_context");
    if (request.method === "GET") {
      const { data, error } = await table.select("documents,version").match(scope).maybeSingle();
      if (error) return reply({ error: "Private storage unavailable. Check the project_context schema." }, 503);
      return reply(data ?? { documents: [], version: null });
    }
    const payload = await readPayload(request).catch(() => null);
    if (!payload) return reply({ error: "Invalid or oversized context." }, 400);
    const { documents, version } = payload;
    if (!version && !documents.length) return reply({ error: "Nothing to save." }, 400);
    const values = { documents, version: crypto.randomUUID(), updated_at: new Date().toISOString() };
    const query = !version ? table.insert({ ...scope, ...values })
      : documents.length ? table.update(values).match(scope).eq("version", version)
      : table.delete().match(scope).eq("version", version);
    const { data, error } = await query.select("version").maybeSingle();
    if (error && error.code !== "23505") return reply({ error: "Private context could not be saved." }, 503);
    if (!data || error) return reply({ error: "Context changed in another tab. Reload before saving." }, 409);
    return reply({ version: documents.length ? data.version : null });
  } catch {
    return reply({ error: "Unable to reach GitHub or private storage." }, 502);
  }
}

export { handle as GET, handle as PUT };
