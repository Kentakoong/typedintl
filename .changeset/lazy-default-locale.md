---
"@typedintl/core": minor
---

`lazyMessages<typeof en>()` as the `messages` of `defineI18n` types `t()` with the default locale's catalog without bundling it: the default locale then loads through `load` (a glob or a locale map) like every other locale, so it stays out of the entry chunk. `await i18n.preload(defaultLocale)` before a server render, as for any lazy locale.
