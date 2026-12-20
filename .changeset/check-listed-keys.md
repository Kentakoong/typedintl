---
"@typedintl/cli": patch
---

`typedintl check` reads a key whose type is a union the code lists even when it holds every key of its translator, its namespace or its prefix: the items of a const array (`(typeof SCRIPT_KEYS)[number]`), a union of literals, or a key built from unions that `t.has(key)` narrows to the keys that exist. Before, such a key was a `dynamic-key`, and each key it named an `unused-key`. A key typed by the words still reads no key in particular, however the code reaches it: a type a generic derives (`LeafPaths<Catalog>`, a helper's `key: MessageKey`, also as a prop), `keyof typeof` a catalog's words, the return type of a function or method, the items of an array or record of such keys (also through `.map`), an untyped destructured binding, or such a key narrowed by a truthiness check. So does a runtime string `t.has` narrows.
