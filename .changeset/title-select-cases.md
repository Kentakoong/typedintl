---
"@typedintl/cli": patch
"@typedintl/core": patch
---

A code's `title` and `action`, and the `support` text, may use context params, and now the `errorMessages` types and `typedintl check` check how: a `select` case a boolean or enum context param cannot take (`{unsavedWork, select, ture {…} other {…}}`) is an error there too, as in messages and generic copy. `errorMessages(registry, syntax, { part: true })` also checks the generic copy a part holds.
