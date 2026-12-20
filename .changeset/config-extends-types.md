---
"@typedintl/core": patch
---

`defineConfig({ extends })` typechecks when the bases provide `locales`, or any other field: a config with `extends` may leave them out (the new `ExtendingConfig` type). Its `defaultLocale` is checked against its own `locales` when it has some. Such a config is the CLI's: `defineI18n({ config })` still needs one with its own `locales`, and a config without `extends` still needs `locales`.
