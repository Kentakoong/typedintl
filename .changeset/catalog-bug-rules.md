---
"@typedintl/cli": patch
---

`duplicate-key` also reports a key written twice in one object literal of a TypeScript or JavaScript catalog module (the later one wins).

Behaviour change: a project that was clean can newly fail `typedintl check` with `duplicate-key`, an error. Delete the key that loses.
