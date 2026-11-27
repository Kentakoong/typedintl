# Contributing

## Setup

The pnpm version is pinned by the `packageManager` field in `package.json`, and the Node.js version by `engines.node`. Enable Corepack so the pinned pnpm is used automatically:

```bash
corepack enable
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
- Code samples in `docs/` must compile against the current source.
- Terminology follows [GLOSSARY.md](GLOSSARY.md); design decisions live in [docs/adr](docs/adr).

## Releases

Merging to `main` opens or updates a "version packages" pull request through Changesets. Merging that pull request publishes to npm.
