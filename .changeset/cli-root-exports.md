---
"@typedintl/cli": minor
---

The package root exports only the functions behind the commands (`checkProject`, `checkWorkspace`, `scanSourceFiles`, `compileProject`, `migrateCatalogs`, `exportCatalog`, `importCatalog`, `generateErrors`, `pullContract`, `checkContract`, `diffRegistries`, `importRegistry`), `formatDiagnostics`, `loadCliConfig`, `parseCliConfig`, `runCli`, the source providers, `CHECK_RULE_IDS` and their types.

Breaking: internals are no longer exported from `@typedintl/cli` (the scanner, catalog transforms, single formatters, `loadCatalogs`, workspace parsing, `createScanPool`, `CliConfigSchema`, glob helpers and similar). Migration: use the `typedintl` binary, the build plugins or the command functions above.
