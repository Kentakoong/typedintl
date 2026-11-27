# Contributing

## Setup

The pnpm version is pinned by the `packageManager` field in `package.json`, and the Node.js version by `engines.node` (also in `package.json`; CI reads both from there). Install the pnpm version named in `packageManager`, either through Corepack or directly with npm:

```bash
corepack enable          # Node.js versions that still bundle Corepack
# or, where Corepack is not available (it is no longer bundled from Node.js 25):
npm install -g pnpm@<version from packageManager>
pnpm install
```

## Everyday commands

| Command                             | What it does                                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm verify`                       | Format check, build, lint, typecheck, tests, type tests and bundle-size budgets (what CI runs) |
| `pnpm test` / `pnpm test:types`     | Runtime tests / type-level tests                                                               |
| `pnpm test:coverage`                | Tests with coverage thresholds                                                                 |
| `pnpm check:sizes`                  | Gzip size budgets per subpath                                                                  |
| `pnpm pack:smoke`                   | Packs the packages and installs them into a throwaway consumer                                 |
| `pnpm format:fix` / `pnpm lint:fix` | Auto-fix formatting and lint issues                                                            |

## Pull requests

- Add a changeset for any user-facing change: `pnpm changeset`.
- Keep public API changes documented in JSDoc and `docs/`.
- Code samples (` ```ts ` and ` ```tsx ` blocks) in `docs/` and the READMEs should compile against the current source. This is not checked automatically, so when you change a public API, update the samples that use it and try them in a scratch file or one of the `examples/` apps. Multi-file samples use `title="path"` on the fence.
- Internal links in Markdown files are relative inside the repository root and `docs/`, and absolute `https://github.com/Kentakoong/typedintl/blob/main/...` URLs inside `packages/*/README.md`, because npm cannot resolve relative links.
- Documentation layout: `docs/getting-started.md`, `docs/guides/` (concepts), `docs/integrations/` (frameworks and libraries), `docs/tooling/` (CLI and CI). Add new pages to `docs/README.md`.

## Releases

Publishing is on hold until it is switched on. The release workflow (`.github/workflows/release.yml`) only runs when the repository variable `RELEASE_ENABLED` is `"true"` (Settings → Secrets and variables → Actions → Variables); until then, merges to `main` neither open a version pull request nor publish.

Once enabled, every push to `main` runs `pnpm verify` and `pnpm pack:smoke`, then Changesets opens or updates a "version packages" pull request. Merging that pull request publishes both packages to npm with provenance. Publishing needs the `NPM_TOKEN` repository secret (an npm automation token with publish rights to `typedintl` and `@typedintl/cli`), or npm trusted publishing configured for both packages on npmjs.com.
