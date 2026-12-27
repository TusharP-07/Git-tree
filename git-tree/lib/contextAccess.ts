import { boundedFetch } from "./github";

// Private context follows the immutable GitHub repository ID, even after a rename.
export async function contextScope(owner: string, repo: string, userId: string, token: string, signal?: AbortSignal) {
  const response = await boundedFetch("https://api.github.com/repos/" + owner + "/" + repo, {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
    cache: "no-store", redirect: "error", signal,
  });
  if (!response.ok) return null;
  const { id } = await response.json();
  if (!Number.isSafeInteger(id)) throw new Error("Invalid repository ID");
  return { user_id: userId, repository_id: String(id) };
}
