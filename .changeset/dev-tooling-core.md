---
"@typedintl/core": minor
---

Developer tooling: new public exports.

- `@typedintl/core/testing`: `createMissRecorder`, `expectNoMisses`, `expectMiss`, `preloadAll` and `MissError` replace regexes on warning text. `createTestIntl` takes `strict`, and the recorders have `verify()`.
- `@typedintl/core/intl`: `formatNumberRange`, `formatDateRange` and `formatDuration`, as standalone exports so apps that never use them do not ship them.
- `@typedintl/core/config`: `extendConfig` and the `requiredLocales` / `extends` config keys. `defineConfig({ extends })` typechecks when the bases provide `locales`, or any other field: a config with `extends` (a path, or a list of them) may leave them out (the new `ExtendingConfig` type). Its `defaultLocale` is checked against its own `locales` when it has some. Such a config is the CLI's: `defineI18n({ config })` still needs one with its own `locales`, and a config without `extends` still needs `locales`. `extendConfig` drops keys named `__proto__`, `constructor` and `prototype`.
- The `dependency-locale-missing` rule id is added to the `CheckRuleId` type (the CLI reports it).

Behaviour change: `defineConfig` refuses a field a config does not have, such as a misspelt `catalog` or `local`, as a type error. Before, the field was kept, and the CLI's config check reported it only when it ran.
