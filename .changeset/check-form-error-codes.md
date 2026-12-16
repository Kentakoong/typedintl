---
"@typedintl/cli": minor
---

`typedintl check` counts the codes passed to a `formErrors<…>()` encoder (`error("required")`, `error.rendered(code, shape)`, `error.raw(code, values)`) as uses of their full keys, so they are no longer reported as unused and need no `ignoreUnused` entry. The key prefix comes from the encoder's type argument: `LookupPath<Catalog, "error.form">`, `Catalog["error"]["form"]`, `typeof en.signup`, or a type alias of one of them in the same file. An encoder exported from one file and imported in another is followed through relative imports, path aliases and barrel re-exports. An encoder whose prefix cannot be read is reported as `dynamic-key` (info), with the new `"encoder"` reason. `scanSourceFile` results gain `formEncoders`, `formEncoderReExports` and `importedEncoderCalls`.
