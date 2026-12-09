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

| Command                             | What it does                                                                                                                                                 |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm verify`                       | Format check, build, lint, typecheck, tests, type tests, bundle-size budgets and README checks (CI runs `verify:ci`, the same with the tests under coverage) |
| `pnpm test` / `pnpm test:types`     | Runtime tests / type-level tests                                                                                                                             |
| `pnpm test:coverage`                | Tests with coverage thresholds                                                                                                                               |
| `pnpm check:sizes`                  | Gzip size budgets per subpath, and checks the README size tables match (`--write` updates them)                                                              |
| `pnpm check:docs`                   | Type-checks the README code samples and checks the generated CLI rule list (`--write` updates it)                                                            |
| `pnpm pack:smoke`                   | Packs the packages and installs them into throwaway consumers: imports, bundles, the CLI, `require()` and the published types                                |
| `pnpm bench:compare`                | Compares typedintl with other i18n libraries ([benchmarks/](benchmarks/README.md), ~10 min)                                                                  |
| `pnpm format:fix` / `pnpm lint:fix` | Auto-fix formatting and lint issues                                                                                                                          |

## Pull requests

- Add a changeset for any user-facing change: `pnpm changeset`.
- Keep public API changes documented in JSDoc and in the [wiki](https://github.com/Kentakoong/typedintl/wiki). The wiki is a separate git repository (`https://github.com/Kentakoong/typedintl.wiki.git`); update the matching page when you change behavior.
- Code samples (` ```ts ` and ` ```tsx ` blocks) in the wiki and the READMEs should compile against the current source. `pnpm check:docs` type-checks the README samples against the workspace sources (wiki samples are not checked: try them in a scratch file or one of the `examples/` apps). A sample is split into files at `// name.ts` header lines, or named with `title="path"` on the fence; mark a sample that is not meant to compile with ` ```ts nocheck ` or a `<!-- skip-check -->` line above it.
- Internal links in repository Markdown files are relative, except in `packages/*/README.md`, which use absolute `https://github.com/Kentakoong/typedintl/blob/main/...` URLs because npm cannot resolve relative links. Links to documentation point at wiki pages, `https://github.com/Kentakoong/typedintl/wiki/<Page>`.
- Documentation layout (wiki pages): `Getting-Started`, guides (concepts), `Integrating-with-*` (frameworks and libraries), `*-Reference` (one page per entry point), `CI`. Add new pages to `Home` and `_Sidebar`.

## Releases

Publishing is on hold until it is switched on. The release workflow (`.github/workflows/release.yml`) only runs when the repository variable `RELEASE_ENABLED` is `"true"` (Settings → Secrets and variables → Actions → Variables); until then, merges to `main` neither open a version pull request nor publish.

Once enabled, every push to `main` runs `pnpm verify` and `pnpm pack:smoke`, then Changesets opens or updates a "version packages" pull request. Merging that pull request publishes both packages to npm with provenance. Publishing needs the `NPM_TOKEN` repository secret (an npm automation token with publish rights to `typedintl` and `@typedintl/cli`), or npm trusted publishing configured for both packages on npmjs.com.
