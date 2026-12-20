# Security policy

## Supported versions

Security fixes go into the latest published minor version of `@typedintl/core` and `@typedintl/cli`.

## Reporting a vulnerability

Report vulnerabilities privately through [GitHub security advisories](https://github.com/Kentakoong/typedintl/security/advisories/new). Don't open a public issue.

Include the affected package and version, a minimal reproduction, and the impact you expect. You'll get an acknowledgement within a few days, and a fix or mitigation plan once the report is confirmed.

## Threat model of the CLI

`@typedintl/cli` imports and runs project code: `typedintl.config.ts` (or `.mts`/`.js`) and the module named by `errors.registry`. Running `typedintl check` or `typedintl gen errors` on a checkout is as trusted as running its tests. Do not run the CLI on untrusted code (for example pull requests from forks) in an environment that holds secrets.

The CLI refuses a config or registry module that resolves, through symlinks, outside the workspace root (the nearest ancestor with `pnpm-workspace.yaml`, a `package.json` declaring `workspaces`, or `.git`; the project root outside a workspace), unless `--allow-outside-root` is passed. This keeps a checkout from pointing the CLI at files elsewhere on the machine; it does not sandbox the project's own modules or what they import.

`typedintl contract pull` without `--from` reads its source from the lock file (`errors.registry.lock.json`), and that source may be a `.ts`/`.js` registry module, which the CLI imports and runs. It may also be a local checkout (`<repo path>#<ref>:<path>`), in which the CLI runs read-only git commands (with `core.fsmonitor` off, and without the `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES` and `GIT_COMMON_DIR` of the environment). Like a registry module, a checkout outside the workspace root is refused unless `--allow-outside-root` is passed, whether it comes from `--from` or from the lock. Treat the lock file as trusted, like the config: review changes to it as you would review code. The runtime library (`@typedintl/core`) runs no project code of its own.
