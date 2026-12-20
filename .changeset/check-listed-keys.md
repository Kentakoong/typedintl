---
"@typedintl/cli": patch
---

`typedintl check` reads a key whose type is a union the code lists even when it holds every key of its translator, its namespace or its prefix: the items of a const array (`(typeof SCRIPT_KEYS)[number]`), a union of literals, or a key built from unions that `t.has(key)` narrows to the keys that exist. Before, such a key was a `dynamic-key`, and each key it named an `unused-key`. A key typed by what a generic derives from the words (`LeafPaths<Catalog>`, a helper's `key: MessageKey`, also as a prop), or a runtime string `t.has` narrows, still reads no key in particular.
