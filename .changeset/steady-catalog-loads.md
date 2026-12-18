---
"@typedintl/core": patch
"@typedintl/cli": patch
---

The CLI now checks every package matched by quoted pnpm workspace globs, including brace patterns in inline lists.

Split catalogs now retry failed base loads and keep fallback translations for literal keys such as `step_one` during hydration. Large catalogs index nested namespaces to speed up the first request. A throwing TanStack Start `onUnpreloaded` callback rejects the returned `rendered` promise.

Formatter caches respect eviction even with reused options. The cached Intl getters handle inherited and non-enumerable options, and reading a cached `undefined` refreshes its recency.
