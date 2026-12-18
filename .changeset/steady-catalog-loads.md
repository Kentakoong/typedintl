---
"@typedintl/core": patch
"@typedintl/cli": patch
---

The CLI now checks every package matched by quoted pnpm workspace globs, including brace patterns in inline lists.

Split catalogs now retry failed base loads and keep fallback translations for literal keys such as `step_one` during hydration. Large catalogs index nested namespaces to speed up the first request. A throwing TanStack Start `onUnpreloaded` callback is reported on the server (`reportError`, else `console.error`) instead of becoming an unhandled rejection, and the browser still receives the rendered namespaces.

Formatter caches respect eviction even with reused options. The cached Intl getters no longer share a formatter between options that differ only in inherited, non-enumerable or object-valued fields, and reading a cached `undefined` refreshes its recency.
