---
"@typedintl/core": minor
---

`formErrors().rendered(code, shape)` declares a code that the display renders from values rather than translating with them, such as minutes a page writes as a duration in the reader's words. The shape (for example `{ maximum: "number" }`) types the values where the schema encodes the error (`tooLong({ maximum })`) and where the formatter renders it (`render: { ...tooLong.render(({ maximum }) => …) }`). It is also checked at runtime, so the renderer runs only on values of that shape. Prefer it to `raw`, whose values are untyped.
