---
"@typedintl/cli": minor
---

`typedintl check --workspace` checks every package of a monorepo in one run.

- Packages come from `pnpm-workspace.yaml` or the root `package.json` `workspaces`; each package with a typedintl config is checked with its own config, as `typedintl check --cwd <package>` would.
- One combined report: paths relative to the workspace root (so `github` and `sarif` annotations resolve), and a `packages` summary in `--format json`. The run fails when any package fails.
- Packages run one at a time on one shared scanner thread pool: the run costs about what checking each package in turn does, and peaks at about one package's memory.
- New exports: `checkWorkspace`, `findWorkspacePackages`, `parseWorkspaceYaml`, `createScanPool`, and the `pool` option of `scanSourceFiles` and `checkProject`.
