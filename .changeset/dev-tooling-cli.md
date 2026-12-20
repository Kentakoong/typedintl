---
"@typedintl/cli": minor
---

Checker tooling. New flags, a command and a config key, so this is a minor:

- `check --files`, `--catalogs-only`, `--report-file` and `--print-inputs[=turbo|nx]` (inputs for task-runner caches).
- `explain` prints every key's params and tags as JSON.
- Configs take `extends` and `requiredLocales`, in the CLI and in the Vite, Next and Node plugins. The Vite dev server restarts, and Next reloads, when a base changes.
- New rule `dependency-locale-missing` reports an imported package namespace that misses an app locale. It is `info` by default, so existing checks show a new informational diagnostic and no exit code changes.
