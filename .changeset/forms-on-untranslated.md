---
"@typedintl/core": patch
---

`IssueMapOptions` takes `onUntranslated({ error, code, text })`, which `formatError`, `createFormErrorFormatter` and the form helpers built on them call for an error they cannot translate: a code or encoded key the translator lacks, a plain string, or a library issue with no translation. A string it returns is shown; `undefined` leaves the error to `untranslated`. It is where to report untranslated errors, or to show a generic message. New type: `UntranslatedFormError`.
