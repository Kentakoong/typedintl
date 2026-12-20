---
"@typedintl/core": minor
---

`defineConfig({ extends })` typechecks when the bases provide `locales`, or any other field: a config with `extends` (a path, or a list of them) may leave them out (the new `ExtendingConfig` type). Its `defaultLocale` is checked against its own `locales` when it has some. Such a config is the CLI's: `defineI18n({ config })` still needs one with its own `locales`, and a config without `extends` still needs `locales`.

Behaviour change: `defineConfig` refuses a field a config does not have, such as a misspelt `catalog` or `local`, as a type error. Before, the field was kept, and the CLI's config check reported it only when it ran.
