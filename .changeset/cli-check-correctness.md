---
"@typedintl/cli": minor
"@typedintl/core": minor
---

`typedintl check` correctness fixes.

- **Breaking: missing catalogs fail the check.** A default locale without a catalog, and a `catalogs` pattern that matches no file, are `invalid-catalog` errors, so a path typo or a missing config no longer passes with `0 locale(s)`. Migration: fix the `catalogs` pattern or add the default locale's catalog. Without a default-locale catalog, the other locales are still compared with each other (`missing-key`).
- **Breaking: `icu-parity` compares argument types**: `{d, date, short}` in one locale and `{d, number}` in another is a mismatch. A plain `{d}` matches any type. Migration: give the argument the same type in every locale.
- **Renamed translator imports are followed**: `import { t as translate }` makes `translate("key")` a checked call.
- **`--workspace`**: an unindented `packages:` list (`- apps/*`) is read; a package nested in another is scanned only by itself; a catalog several packages load has its findings reported once, and its keys reported unused only when no package that loads it uses them.
- `.vue` and `.svelte` files matched by `include` get one clear error per extension instead of a parse error per file.
- The JSON report starts with `"schemaVersion": 1`.
- The SARIF location of a finding without a file names the config file the check actually read.
- Breaking: `duplicateSeverity` and `hardcodedSeverity` are removed (from the CLI config and the `@typedintl/core/config` types). Migration: use `rules: { "duplicate-value": "…", "hardcoded-text": "…", "hardcoded-zod-message": "…" }`.
