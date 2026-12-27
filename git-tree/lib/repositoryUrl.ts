import { isValidRepository } from "./validation";
export function parseGitHubUrl(url: string): { owner: string; repo: string } | null {
  try {
    const trimmed = url.trim();
    const sshMatch = trimmed.match(/^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?\/?$/);
    const parsed = sshMatch
      ? { owner: sshMatch[1], repo: sshMatch[2] }
      : (() => {
          const parsedUrl = new URL(trimmed);
          if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "github.com") return null;
          const segments = parsedUrl.pathname.replace(/\.git$/, "").split("/").filter(Boolean);
          return segments.length === 2 ? { owner: segments[0], repo: segments[1] } : null;
        })();

    return parsed && isValidRepository(parsed.owner, parsed.repo) ? parsed : null;
  } catch {
    return null;
  }
}

