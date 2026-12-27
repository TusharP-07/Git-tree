# RepoGraph

RepoGraph visualizes the file tree and internal dependencies of a GitHub repository. Signed-in users can also request AI summaries of individual files.

See the [root setup and security guide](../README.md) for credentials, migrations, privacy, quotas and rollout steps.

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
npm audit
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
