---
"@typedintl/cli": patch
---

`translator-escape` no longer reports a translator passed to a helper imported from `@typedintl/core/forms` (`createFormErrorFormatter(t, options)`, a translator list `createFormErrorFormatter([t, tShared])`, `formatError(issue, t)`, `createZodV4ErrorMap({ t })`): those helpers translate the codes of `formErrors<…>()` encoders, which `check` reads where they are raised. A helper of another module, or a local name that shadows the import, is still reported.
