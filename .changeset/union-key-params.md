---
"@typedintl/core": minor
---

Union keys and `t.has`.

- A key typed as a union, or narrowed by `t.has`, takes the params of every message it may name: `t(key)` is an error when one of them takes params, and `t(key, { name })` compiles. It used to be the other way round, so the message rendered a literal `{name}`. A plain `string` narrowed over a whole translator is not checked (that would parse every message): narrow by a prefix (`` `reasons.${code}` as const ``) or scope the translator to check it.

  Breaking: `t(key)` with a union key whose messages take params no longer compiles. Migration: pass the params of every message the key may name.

- A mistyped key no longer types every message of the catalog: on 25,000 keys the error took 5.9M instantiations and ended in "excessively deep"; it now costs what a correct call costs, and names the key.
- `t.has` knows a syntax's plural base keys (i18next `item`), and a `false` answer narrows nothing: a key of the catalog can still be missing from the active locale.
- `t.match` on an untyped translator (`useTranslations()` without `Register`) takes any map and value.
- `AssertLocales` and `LocaleParity` report keys as deep as `t()` types them (`Register["maxDepth"]`, and 8-segment keys at the default depth).
