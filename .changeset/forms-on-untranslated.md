---
"@typedintl/core": patch
---

`IssueMapOptions` takes `onUntranslated({ error, code, text })`, which `formatError`, `createFormErrorFormatter` and the form helpers built on them call for an error they cannot translate: a code or encoded key the translator lacks, a plain string, or a library issue with no translation. A string it returns is shown; `undefined` leaves the error to `untranslated`. A form whose errors span namespaces chains its formatters with it, instead of asking each translator whether it holds the code: `createFormErrorFormatter(t, { namespace: "", onUntranslated: ({ error }) => shared(error) || undefined })`. It is also where to report untranslated errors. New type: `UntranslatedFormError`.
