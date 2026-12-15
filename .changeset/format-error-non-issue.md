---
"@typedintl/core": patch
---

`formatError` formats nothing for an object that is no issue (no `message`, `code` or Valibot `type`), such as a form library's own marker in a field's errors, instead of mapping it to `<prefix>.invalid`. A code-less issue still maps to the generic code.
