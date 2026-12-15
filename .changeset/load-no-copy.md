---
"@typedintl/core": patch
---

Loading a locale or namespace into an empty slot no longer deep-copies the catalog when all its keys are safe; it is stored as it is, like the catalogs passed to `createIntl`. First load of an 8.2k-key locale drops from about 1 ms to well under that. Catalogs with `__proto__`, `constructor` or `prototype` keys are still copied without them.
