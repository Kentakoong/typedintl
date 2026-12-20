---
"@typedintl/core": minor
---

Developer tooling. New public exports, so this is a minor:

- `@typedintl/core/testing`: `createMissRecorder`, `expectNoMisses`, `expectMiss`, `preloadAll` and `MissError` replace regexes on warning text. `createTestIntl` takes `strict`, and the recorders have `verify()`.
- `@typedintl/core/intl`: `formatNumberRange`, `formatDateRange`, `formatDuration` and `countWords`, as standalone exports so apps that never use them do not ship them.
- `@typedintl/core/config`: `extendConfig`, `mergeConfigs`, `missingRequiredLocales` and the `requiredLocales` / `extends` config keys. `defineConfig` is unchanged.
- The `dependency-locale-missing` rule id is added to the `CheckRuleId` type (the CLI reports it).
