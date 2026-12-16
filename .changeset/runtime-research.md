---
"@typedintl/core": minor
---

Faster lookups, leaner ICU memory, and an opt-in way for ICU apps to drop the simple syntax from the bundle.

- `t()` walks the fallback chain with an indexed loop and builds the fallback event only when `onMissing` is set; `has` runs without closures; `t.match` reuses its joined keys. `t()` is about 20% faster, `t.match` about 35%, and a fallback, `t.match` or `has` call allocates nothing.
- Precompiled ICU messages decode into exact-size part arrays and share their `#`, `{name}` and meta objects: 10k messages retain about 60% less after formatting.
- The runtime ICU parser stores flat text and exact-size arrays instead of character-by-character string trees: parsed templates retain about 70% less.
- The ICU formatter cache is a plain map that starts over when full (`cacheSize` still bounds it). The ICU entries no longer bundle the LRU cache: about 200 B gzip less.
- `useTranslations` consumers of one namespace share one `t` until the snapshot changes, so each consumer allocates less.
- New: `createIntl` and `defineI18n` from `@typedintl/core/syntax/icu` (and the precompiled build the plugins alias it to) default `syntax` to that entry's `icuSyntax`, so the built-in simple syntax is not bundled (about 0.6 KB gzip less). `syntax` there accepts an adapter, not `"simple"`.
- New: `createReactI18n(i18n)` in `@typedintl/core/providers/react` adds the bound hooks (and `useErrorClient` with an `errors` binding) to any `defineI18n` result, the same as `defineI18n` from that entry: `createReactI18n(defineI18n({ ... }))` with `defineI18n` from the ICU entry.
