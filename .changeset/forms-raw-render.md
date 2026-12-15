---
"@typedintl/core": minor
---

Forms: a `formErrors()` encoder gets `raw(code, params)`. The code is still checked against the catalog, but the params are values the display turns into the message's params, for example seconds that a page writes as a duration in the reader's words. `formatError` and `createFormErrorFormatter` take a `render` option: renderers by code, tried before the translator, that build such a message from the error's params. `FormErrorEncoder` and `FormErrorRenderer` types are exported.
