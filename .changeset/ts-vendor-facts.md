---
"@typedintl/core": patch
---

`errorFacts(registry, code).extensions` now holds the code's own `x-*` vendor fields under their names (`extensions["x-acme"]`), as Go's and Python's `Meta` do. Before, it read only the code-list fields, so it was `{}` for a registry with other vendor fields. The values are typed from the registry: exact for a code it lists, and what any code may hold there for a `string`. The code-list fields are still given by their own names, and a code with an `x-code-list` field now has it under that name too. A legacy number kept in a vendor field is found in one line, `Object.keys(apiErrors.codes).find((code) => errorFacts(apiErrors, code)?.extensions["x-acme"]?.legacyCode === legacy)`. Code that sends whole facts to a browser now sends the vendor fields with them; `--public` leaves them out of the registry.
