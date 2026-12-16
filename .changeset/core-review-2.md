---
"@typedintl/core": minor
---

Stricter ICU parsing, registry limits, `getLocaleInfo` and schema issue mapping.

- `@typedintl/core/syntax/icu`: a self-closing tag written with whitespace (`<br />`) is parsed as a tag: its handler is called and `parseICU(...).tags` lists it. It used to render as the literal text `<br/>`.
- `@typedintl/core/syntax/icu`: a select or plural case named `__proto__`, `constructor` or `prototype` is an `ICUSyntaxError`. It used to be dropped, so the message fell through to `other`.

  Breaking: such a message now throws when parsed. Migration: rename the case.

- `@typedintl/core/syntax/icu`: tag nesting counts toward the nesting cap of 32 together with `{…}`, and is rejected before the template reaches the recursive parser.
- `validateRegistry`: code segments, domain ids, enum names, enum values, param names and field names are at most 64 characters, and `extensions` cannot hold a `__proto__`, `constructor` or `prototype` key at any depth. The JSON Schema has the same length cap.
- `getLocaleInfo`: `_` separators are read as `-` (`ar_EG` gives `lang: "ar-EG"`), a variant such as `1994` is no longer taken for a script (`ar_1994` is `rtl`), and a string that is not a language tag gives `lang: ""` instead of being returned as written.

  Breaking: code that read `lang` back as the input string gets `""` for a non-tag. Migration: validate the tag before calling, or fall back when `lang` is `""`.

- `mapIssueToCode`: Valibot `min_length` / `max_length` / `length` issues on arrays send `unit: "items"`, and a date bound outside the years 0000 to 9999 maps to `validation.format` with `format: "range"` rather than a `min_date` / `max_date` the registry rejects.

Breaking: a self-closing ICU tag written with whitespace (`<br />`) calls its tag handler instead of rendering as literal text. Migration: add a `br` handler, or escape the text with ICU quotes (`'<br />'`).

Breaking: `validateRegistry` fails on a name longer than 64 characters or an `extensions` key named `__proto__`, `constructor` or `prototype`, so such a registry no longer loads. Migration: shorten the name or rename the key, then regenerate.
