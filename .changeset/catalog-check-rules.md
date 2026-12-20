---
"@typedintl/core": minor
"@typedintl/cli": minor
---

`typedintl check` has four new rules. `empty-message` (error) reports a translation that is empty or whitespace only, in any locale: it renders as blank text. `plural-invalid-category` (error; warning in a locale that only has `other`) reports a plural branch the locale never picks, such as `few` or `zero` in English or `one` in Japanese (exact `=N` branches are always fine; categories come from `Intl.PluralRules`). `plural-parity` (error) reports a translation that prints a plain `{count}` next to a word where the default locale's message uses `plural` or `selectordinal` on it, unless the locale has only the `other` category (ja, zh, th, ko), where that is correct. `count-without-plural` (off by default) reports a count such as `count`, `max`, `total` or `itemCount` printed as a plain number right before a word (`Up to {max} characters`) in a locale with plural forms. The rule ids are also added to `@typedintl/core`'s config types. All four can be set per rule or per file with `rules` and `overrides`.
