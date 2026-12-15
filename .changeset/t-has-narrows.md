---
"@typedintl/core": minor
---

`t.has(key)` narrows: a `true` answer types `key` as one of the translator's keys, so a key that arrives at runtime (an error code, a server value) reaches `t(key)` without a cast: `t.has(key) ? t(key) : fallback`. Lookups read own properties only, so a runtime key cannot reach the prototype. An untyped catalog narrows to `string`.
