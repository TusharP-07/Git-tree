# RepoGraph

RepoGraph visualizes the file tree and internal dependencies of a GitHub repository. Signed-in users can also request AI summaries of individual files.

## Setup

1. Copy `.env.example` to `.env.local`.
2. Create a GitHub OAuth application and set its callback URL to `http://localhost:3000/api/auth/callback/github` for local development.
3. Fill in the GitHub OAuth credentials, an `AUTH_SECRET`, and an OpenAI API key.
4. Install dependencies with `npm install`.
5. Start the app with `npm run dev`.

## Security behavior

- Tree and dependency views may be used for public repositories without signing in.
- GitHub requests never fall back to a server-wide GitHub token. A private repository can only be accessed with the signed-in user's GitHub OAuth token.
- AI file summaries require sign-in. Chat, summary, tree, and dependency endpoints are limited to 20 requests per minute per user or client address.
- Repository owners, names, and file paths are validated before GitHub API requests are made.

For a multi-instance production deployment, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Without them, rate limiting falls back to per-instance memory and is not sufficient for a distributed deployment.
- Apply `supabase/schema.sql` with a service-role Supabase key before enabling chat-history persistence. Row-level security is enabled and the browser must not receive that key.

## Limits

- GitHub can truncate very large repository trees. RepoGraph displays a warning when that happens.
- Dependency analysis examines up to 40 source files for anonymous users (to leave GitHub API rate-limit headroom) and 60 for authenticated users. The graph reports actual successful reads and incomplete coverage.
- Dependency parsing supports JavaScript, TypeScript, JSX, TSX, and common Python import styles. Complex build aliases and language-specific edge cases may not be represented.

## Verification

Run these before deployment:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

`npm run build` uses webpack because the current Turbopack build path can fail while processing React Flow's stylesheet. This does not change the runtime deployment model.

## Phase 0: revision-aware analysis

- The tree and dependency APIs accept an optional `ref` (branch, tag or commit SHA). Both return a resolved `commitSha`.
- A workspace pins the first loaded commit, including subsequent modes, summaries and chat. Reload the workspace to pick up a newer default-branch snapshot.
- Public tree cache entries are keyed by tree SHA; file content by commit and path; parsed imports by blob SHA and path. Import targets are resolved again against each snapshot's file paths.
- Authenticated GitHub responses bypass shared caches. The summary panel only caches within the current mounted user/repository/commit workspace, not in localStorage.
- Automated tests mock GitHub and Redis; they require no credentials or network access.

## Phase 1: repository history and snapshot inventory

- Use the revision picker in the graph toolbar to browse paginated default-branch commits, branches, tags and published releases, or enter a revision manually. Selecting a revision resets the graph and AI conversation to the new pinned commit.
- Open **Tech stack** to inspect file counts, recognized source extensions, declared dependencies and configuration evidence at that commit. Versions are declarations, not resolved installations. The panel is loaded on demand.
- `GET /api/history?owner=...&repo=...&kind=commits&page=1` supports `commits`, `branches`, `tags` and `releases`.
- `GET /api/snapshot?owner=...&repo=...&ref=...` returns snapshot metadata and the manifest inventory, including explicit coverage.
- npm `package.json` and Python `requirements*.txt` declarations are supported. Other recognized build files (including `pyproject.toml`, Dockerfiles and Maven/Gradle/Go/Cargo manifests) are configuration evidence only. Requirements includes, generated files and complex requirements syntax are not recursively resolved.
- At most six manifests are read for anonymous requests and twelve for authenticated requests, with a 128 KiB per-manifest bound and 300-declaration limit. Public manifest parsing is cached by blob SHA; authenticated requests avoid shared caches and reuse identical manifest blobs within the request. Downloaded source code is not executed.
- Full two-stage comparison, requirements mapping and architecture playback are reserved for later phases.
