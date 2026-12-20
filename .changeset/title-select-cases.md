---
"@typedintl/cli": patch
"@typedintl/core": patch
---

A code's `title` and `action`, and the `support` text, may use context params, and now the `errorMessages` types and `typedintl check` check how: a `select` case a boolean or enum context param cannot take (`{unsavedWork, select, ture {…} other {…}}`) is an error there too, as in messages and generic copy. `errorMessages(registry, syntax, { part: true })` also checks the generic copy a part holds. A number or date format (`plural`, `selectordinal`, `number`, `date`) on a boolean or enum context param is a type error in every one of those slots and in generic copy, as `typedintl check` reports it, and an enum given one in a code's message is told to print its label or select over its values.
