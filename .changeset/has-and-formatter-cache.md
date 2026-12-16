---
"@typedintl/core": patch
---

- `has()` and `t.has()` never call `onMissing`, also when the syntax's `resolveKey` throws for a locale (an `Intl.PluralRules` that rejects the locale key). `t()` still reports that as a `format-error`.
- `cache.clear()` on a cache passed to the `get*Format` getters also drops the formatters they recognize by options identity, so the next call builds a fresh one.
- In development (`NODE_ENV` is not `"production"`), a formatter options object changed after it was passed to a `get*Format` getter is detected: it gets a formatter built from its new contents, with a one-time `console.warn`. Production builds skip the check; pass a new object instead of mutating one.
