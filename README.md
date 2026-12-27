# RepoGraph · Git-tree

[Live demo](https://git-tree-theta.vercel.app/) · [Application code](git-tree) · [Database migrations](git-tree/supabase/migrations)

Paste a public GitHub repository URL, choose **Visualize**, and open folders in Tree View. Switch to Dependency View to see which source files import each other. Select a revision from history to keep the workspace pinned to its commit. The hosted demo follows production and may differ from this branch.

![Tree View with six root items in a synthetic repository](docs/graph.svg)

## Compare stages

Open **Compare stages**, choose before and after revisions, then select **See what changed**. Share the link to reopen the same two commits. Anyone opening it still needs repository access. Links include repository names and commit IDs, so share private links only with authorized recipients.

![Before and after selectors for two synthetic commits](docs/compare.svg)

- **Files** compares paths, blobs and modes. GitHub-confirmed moves count as modified when the selected baseline is the merge base. Without evidence, a move can appear as a removal and an addition. The view compares up to 25,000 files per side.
- **Technologies** compares observed manifest declarations, versions, scopes and locations. A manifest move can change a declaration's source.
- **Connections** compares static imports in bounded samples of up to 12 files per revision for guests and 60 when signed in. It does not establish runtime data flow.
- **Impact** traces direct and second-level importers independently for each commit. These are possible effects. Missing edges or tests in partial scans remain unknown.
- **Project context** accepts text notes and selected documents. Review extracted text locally before saving. Saved context belongs to one account and GitHub repository across revisions. Business matches use language and path clues. Confirm suggested requirements and implementation against the originals.

## Local setup

Use Node.js 24 and npm. Run from the repository root.

~~~sh
cd git-tree
npm ci
npm run dev
~~~

Open http://localhost:3000. To configure integrations, copy .env.example to .env.local in git-tree. Use separate development resources and never commit credentials. Keep all of these variables server-side.

| Variable | Purpose |
| --- | --- |
| AUTH_SECRET | Long random secret for Auth.js cookies and vault encryption. Generate locally with openssl rand -base64 32. Rotation invalidates sessions. |
| GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET | GitHub OAuth application. Use a separate app per environment. |
| UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN | Server-side OAuth vault, public cache and atomic AI quotas. Required for login and AI. Use a dedicated durable Redis database without eviction and with Lua scripting enabled. |
| SUPABASE_URL, SUPABASE_SECRET_KEY | Server-only Supabase access for saved context and optional history. |
| GIT_TREE_OPENAI_API_KEY | Preferred OpenAI API key. OPENAI_API_KEY is a fallback. Omit both to disable generation. |
| AI_DAILY_TOKEN_BUDGET | Positive integer global reserved-token ceiling per UTC day. Default 24000000. |

Register the development callback as http://localhost:3000/api/auth/callback/github and set the homepage to http://localhost:3000. Use the exact HTTPS origin for a hosted environment. Do not reuse a localhost callback in production. Only trust requests through a proxy that validates the host and overwrites forwarding headers.

Enable pg_cron in a disposable Supabase project and apply the versioned SQL migrations in filename order. Check migration history first on an existing installation. The privacy migration revokes direct browser access and schedules hourly deletion of chat records older than 30 days, including legacy transcripts. Back up and review retention before applying. Never disable RLS. Saved context is separate and stays until removed by its owner.

## Architecture and limits

The Next.js App Router serves a React Flow workspace. Server routes validate repository coordinates, resolve GitHub commits, and fetch bounded trees and files. The browser lays out expanded folders in pages of 350 nodes. GitHub may truncate very large trees. Dependency View samples up to 40 guest or 60 authenticated source files. JavaScript and TypeScript use syntax trees with up to five applicable JSONC configs. Python support is heuristic. Inherited configs, workspace package exports and computed imports may be missed.

Public lookups recheck GitHub access before using shared Redis data. Tree SHA, blob and path, or commit and path identify cached data by repository. Shared entries expire after ten minutes. Authenticated requests bypass shared content caches. Bump the cache namespace when changing formats. Repository throttling can fall back locally. Paid AI cannot.

PDF and DOCX preflight runs in a browser worker. Inputs are limited to 5 MiB each, 20 documents including notes, 160,000 characters per file and a 15-second processing deadline. Unsupported PDF encodings can be rejected. DOCX page breaks are estimates. Use trusted documents only.

## Privacy and rollout

- The default GitHub request uses read:user. **Private repo login** explicitly requests the broad repo scope, including write permissions. GitHub can retain earlier grants. Revoke obsolete grants in GitHub. Encrypted grants expire in Redis after seven days. The browser holds an opaque session handle inside an encrypted cookie.
- Existing Auth.js sessions must sign in again. Legacy random account IDs cannot be safely linked to stable GitHub IDs without proof of ownership. Plan an authenticated export or verified backfill before rollout. Never link by display name or a guessed email.
- **GitHub App migration**. Register a separate app with read-only Contents and Metadata and selected repositories. Verify the user and installation can both access each repository. Issue short-lived, repository-scoped installation tokens on the server. Test organization restrictions, removal, revocation and private history in staging. Keep OAuth available during opt-in migration and retire the broad scope after parity.
- AI requires login and revision consent. Questions, selected source and optionally relevant saved excerpts go to OpenAI. The provider request disables storage. Filtering cannot detect every credential or prevent every misleading answer. Review outputs and avoid sensitive content. History is off by default. If enabled, ordinary chat saves only the latest turn. Delete saved chats from Chat privacy.
- Redis reserves up to 300,000 token units per chat and 80,000 per summary, without refunds. User, IP and global limits are respectively 6/15/60 requests a minute, 2/4/12 concurrent requests and 3M/6M/configured token units a day. Outside Vercel requests use one shared IP bucket. Reservations are conservative estimates, not a dollar guarantee. Configure provider-side billing alerts and project limits independently.
- Analytics is removed. Keep HSTS at the HTTPS edge. CSP is report-only. Inspect violations in staging during OAuth, worker loading, graph interactions and AI streaming. Add appropriate nonces for framework scripts and test styling before switching to enforcement.
- Before enabling the migration, test Redis outages, two isolated accounts and private repository revocation using disposable fixtures. Review GitHub secret scanning and push protection settings separately.

## Verification

From git-tree run npm test, npm run lint, npm run typecheck, npm run build and npm audit. Tests use synthetic fixtures. CI runs checks on pull requests and main pushes and scans checked-out files with Gitleaks. Dependabot checks npm and Actions weekly.
