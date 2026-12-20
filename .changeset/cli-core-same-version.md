---
"@typedintl/core": patch
"@typedintl/cli": patch
---

- `@typedintl/core` and `@typedintl/cli` now always release together at the same version, and the CLI's peer dependency on core is that exact version. The CLI uses core's internal entry, which may change in any release, so a CLI paired with an older or newer core could fail at run time; your package manager now reports the mismatch at install. Upgrade both together: `pnpm add -D @typedintl/cli@<version> && pnpm add @typedintl/core@<version>`.
- `typedintl --help` shows `export --in` as optional and lists `import --locale`.
