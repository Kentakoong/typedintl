---
"@typedintl/cli": patch
---

- `@typedintl/core` and `@typedintl/cli` always release together at the same version, and the CLI's peer dependency on core is that exact version. The CLI uses core's internal entry, which may change in any release. Upgrade both together: `pnpm add -D @typedintl/cli@<version> && pnpm add @typedintl/core@<version>`.
- `typedintl --help` shows `export --in` as optional and lists `import --locale`.

Behaviour change: a CLI paired with a different version of core now fails at install, as your package manager reports the unmet peer dependency, where the CLI's range used to accept other core versions and could fail at run time.
