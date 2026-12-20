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
| `pnpm check:benchmarks`             | Checks both comparison tables and all charts against the saved results                                                                                       |
| `pnpm bench:compare`                | Compares typedintl with other i18n libraries ([benchmarks/](benchmarks/README.md), ~10 min)                                                                  |
| `pnpm format:fix` / `pnpm lint:fix` | Auto-fix formatting and lint issues                                                                                                                          |

## Pull requests

- Add a changeset for any user-facing change: `pnpm changeset`.
- Keep public API changes documented in JSDoc and in the [wiki](https://github.com/Kentakoong/typedintl/wiki). The wiki is a separate git repository (`https://github.com/Kentakoong/typedintl.wiki.git`); update the matching page when you change behavior.
- Run `pnpm check:docs` for the READMEs. To check the wiki too, clone `https://github.com/Kentakoong/typedintl.wiki.git` next to this repo and run `pnpm check:docs --wiki ../typedintl.wiki`. The checker compiles TypeScript and TSX against the workspace sources.
- Split files with `// path/to/file.ts` headers or name a fence with `title="path"`. Use `group="guide"` to compile related fences on a page together. The framework walkthroughs share supporting files with their example apps. Mark fragments requiring user files or optional dependencies with ` ```ts nocheck `. Build the example app too when changing framework directives or routing.
- Internal links in repository Markdown files are relative, except in `packages/*/README.md`, which use absolute `https://github.com/Kentakoong/typedintl/blob/main/...` URLs because npm cannot resolve relative links. Links to documentation point at wiki pages, `https://github.com/Kentakoong/typedintl/wiki/<Page>`.
- Documentation layout (wiki pages): `Getting-Started`, guides (concepts), `Integrating-with-*` (frameworks and libraries), `*-Reference` (one page per entry point), `CI`. Add new pages to `Home` and `_Sidebar`.

## Releases

Releases are published only by `.github/workflows/release.yml`; there is no local publish script. Nothing runs until the repository variable `RELEASE_ENABLED` is `"true"` (Settings → Secrets and variables → Actions → Variables).

1. **Version.** Every push to `main` that leaves changesets pending runs `.github/workflows/version.yml`: it runs `pnpm version-packages` on the `changeset-release/main` branch, opens or updates the "chore(release): version packages" pull request (bumped versions and `CHANGELOG.md`), and runs CI on it. Review it like any other pull request.
2. **Merge.** Merging that pull request is the release. The Release workflow starts only after CI has passed on the merge commit, so every CI job gates the publish. A run that finds unversioned changesets does nothing.
3. **Plan and pack.** The `build` job (read-only token, no secrets) runs `scripts/release-plan.ts`, which picks every package whose version is not on npm yet or whose GitHub release is missing, and its npm dist-tag. It packs those packages and uploads the tarballs, release notes (the version's `CHANGELOG.md` section) and `plan.json`.
4. **Publish.** The `publish` job runs in the `npm` environment (a maintainer approves it), never installs or runs repository code, and in plan order (`@typedintl/core` first) publishes each tarball through npm trusted publishing (OIDC, no token, provenance generated by npm). It then creates the `<name>@<version>` tag on the released commit and its GitHub release.

A failed or half-finished run can be re-run from the Actions tab (`workflow_dispatch`): versions already on npm are skipped, and their missing tags and GitHub releases are created. A manual run still refuses a commit whose CI did not pass on `main`.

### Versions, dist-tags, tags and releases

| Version                         | npm dist-tag                           | GitHub release                           |
| ------------------------------- | -------------------------------------- | ---------------------------------------- |
| Stable, newer than `latest`     | `latest`                               | `@typedintl/core@x.y.z` is marked Latest |
| Stable, older line (a backport) | `release-<major>.<minor>`              | not Latest                               |
| Prerelease (`x.y.z-beta.0`)     | the pre-mode tag, else `beta`, `rc`, … | marked Pre-release                       |

- Prereleases never go to `latest`. Start a prerelease series with `pnpm changeset pre enter <tag>` (for example `next` or `beta`), version and merge as usual, and leave it with `pnpm changeset pre exit`.
- Tags are `@typedintl/core@<version>` and `@typedintl/cli@<version>`, created by the workflow only. The "Protect release tags" ruleset blocks deleting or moving them, and releases are immutable once published, so a bad release is fixed with a new version (and `npm deprecate` for the bad one), never by retagging.
- `@typedintl/core` and `@typedintl/cli` are a changesets `fixed` group: a changeset for either releases both at the same version. The CLI imports `@typedintl/core/internal`, which may change in any release, so its peer dependency on core is that exact version (`workspace:*`, which `pnpm pack` writes as the version). Keep both.
- `@typedintl/shared` is private and bundled into both packages; the benchmarks and examples are private and ignored by changesets.

### npm setup (once)

- Both packages publish from the `typedintl` npm organization's maintainers. Trusted publishing is configured per package on npmjs.com (package → Settings → Trusted publishing → GitHub Actions): owner `Kentakoong`, repository `typedintl`, workflow `release.yml`, environment `npm`, allowed action `npm publish`.
- npm creates a package only for a signed-in maintainer (with 2FA), never from CI, so each name is created once by hand with a placeholder: version `0.0.0`, a README pointing here (`npm publish --access public` in each `.scratch/npm-bootstrap/*` directory). The first CI release then becomes `latest`. A new trusted-publisher connection expires if no publish uses it within 48 hours, so add it right before that release.
- After the first CI release, set each package's Publishing access to "Require two-factor authentication and disallow tokens".
