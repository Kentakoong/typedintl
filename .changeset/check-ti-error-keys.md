---
"@typedintl/cli": minor
---

`typedintl check` reads `tiError("key")` and `typedIntlError("key")` codes (a literal or a `const` string) as full catalog keys, the same as `msg("key")`: a missing key is reported and the key counts as used. A registry call (`tiError(registry, code)`) and a code that is not static are left alone.
