---
"@typedintl/core": patch
---

Subscribe `useTranslations(namespace)` and `useErrorClient()` only to their own namespace (plus locale and base catalog changes) instead of the global instance snapshot, so loading translations for one section no longer re-renders unrelated sections, rotates their `t` identity, or triggers React hydration bailouts.
