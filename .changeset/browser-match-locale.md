---
"@typedintl/core": minor
---

`matchLocale` and `canonicalizeLocale` are exported from `@typedintl/core` as well as `@typedintl/core/server`, so browser code can match a stored locale (`matchLocale([stored], locales, defaultLocale, { strict: true })`) without importing a server entry. A strict tag that is exactly one of `locales` always matches it. They are the same functions with the same results, and the entry pulls in no server code: an app that does not import them ships none of it (about 1.3 KB gzip when it does). `MatchLocaleOptions` is exported from `@typedintl/core` too.
