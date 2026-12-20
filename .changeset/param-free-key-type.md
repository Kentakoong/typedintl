---
"@typedintl/core": minor
---

`@typedintl/core` exports `ParamFreeKeyOf<typeof checkout>`: the keys of a namespace (or of a catalog's words) whose message needs no params, the ones `t(key)` takes with no second argument. Use it to type a prop that names a message, such as `labelKey`, instead of writing the type by hand. A message with a placeholder or a tag is left out. Params are read by the registered syntax; a second argument names another one.
