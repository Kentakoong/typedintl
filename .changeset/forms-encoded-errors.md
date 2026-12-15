---
"@typedintl/core": minor
---

Forms: `formErrors<Catalog>()` returns an encoder of form errors typed by one catalog, or one namespace of it (`formErrors<typeof en.signup>()`). Its codes and their params are checked, and it returns a branded `EncodedError` string that a schema takes as its message. `formatError` renders it with that catalog's `t`. `encodeError` now returns `EncodedError`. The new `untranslated: "hide"` option of `formatError`/`createFormErrorFormatter` returns `""` for plain strings and library issues with no translation, so a UI never shows untranslated library text. `createFormErrorFormatter` now returns the exported `FormErrorFormatter` type. Fix: a scoped `t` echoes a missing message's full key (`ns.key`), and `formatError` now treats that echo as missing rather than as a translation.
