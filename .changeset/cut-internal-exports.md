---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Removals from this version's new exports, before they ship:

- `@typedintl/core/intl` no longer exports `countWords`.
- `@typedintl/core/config` no longer exports `mergeConfigs` and `missingRequiredLocales`, and `@typedintl/core/namespace` no longer exports `routeReads`, `withReads`, `readsLoaded` and `workerWordsFile`. The CLI and the build plugins use them, from the new `@typedintl/core/internal`, which is not public API and is exempt from semver. Apps do not import it.
- `@typedintl/cli` no longer exports the `KeyReference` type, and `CheckOptions` has no `onReferences`.

The locale cookie's setup check in `defineI18n({ persist: { storage: "cookie" } })` runs in development only, so production client bundles are about 220 B (gzip) smaller. The server's cookie presets still check in every build. A Vite dev server's browser now shows the check's full message too.

`typedintl check --print-inputs` also lists the `customRules` module, the tsconfig files and the declaration files that key types read, so a task cache keyed on it no longer replays a stale result when one changes.
