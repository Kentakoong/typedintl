---
"@typedintl/core": patch
---

Fixes from a second security review of the ICU parser, the error registry, `getLocaleInfo` and the schema issue mapping.

- `@typedintl/core/syntax/icu`: a self-closing tag written with whitespace (`<br />`) is a tag again: its handler is called and `parseICU(...).tags` lists it. It used to render as the literal text `<br/>`.
- `@typedintl/core/syntax/icu`: a select or plural case named `__proto__`, `constructor` or `prototype` is an `ICUSyntaxError`. It used to be dropped, so the message fell through to `other`.
- `@typedintl/core/syntax/icu`: tag nesting counts toward the nesting cap of 32 together with `{…}`, and is rejected before the template reaches the recursive parser.
- `validateRegistry`: code segments, domain ids, enum names, enum values, param names and field names are at most 64 characters, and `extensions` cannot hold a `__proto__`, `constructor` or `prototype` key at any depth. The JSON Schema has the same length cap.
- `getLocaleInfo`: `_` separators are read as `-` (`ar_EG` gives `lang: "ar-EG"`), a variant such as `1994` is no longer taken for a script (`ar_1994` is `rtl`), and a string that is not a language tag gives `lang: ""` instead of being returned as written.
- `mapIssueToCode`: Valibot `min_length` / `max_length` / `length` issues on arrays send `unit: "items"`, and a date bound outside the years 0000 to 9999 maps to `validation.format` with `format: "range"` rather than a `min_date` / `max_date` the registry rejects.
