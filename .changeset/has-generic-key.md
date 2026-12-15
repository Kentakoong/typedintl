---
"@typedintl/core": patch
---

`t.has` is generic in the key it is given (`has<TKey extends string>(key: TKey): key is TKey & Keys`), so a translator over a wider catalog stays assignable to one over a narrower catalog: an app's instance can be passed where a shared package's catalog type is expected again.
