---
"@typedintl/core": minor
"@typedintl/cli": minor
---

`typedintl check` has four new rules. `empty-message` (warning) reports a translation that is empty or whitespace only, in any locale: it renders as blank text. `plural-invalid-category` (warning) reports a plural branch the locale never picks, such as `few` or `zero` in English or `one` in Japanese (exact `=N` branches are always fine; categories come from `Intl.PluralRules`, so they follow the runtime's ICU data). `plural-parity` (warning) reports a translation that prints a plain `{count}` next to a word where the default locale's message uses `plural` or `selectordinal` on it, unless the locale has only the `other` category (ja, zh, th, ko) or its nouns stay singular after a number (tr, az, kk, ky, uz, tk, hu, ka), where that is correct; an ordinal indicator (`{n}º`) is no word. `count-without-plural` (off by default) reports a count such as `count`, `max`, `total` or `itemCount` printed as a plain number right before a word (`Up to {max} characters`) in a locale with plural forms. The rule ids are also added to `@typedintl/core`'s config types. All four can be set per rule or per file with `rules` and `overrides`.

Behaviour change: `empty-message`, `plural-invalid-category` and `plural-parity` are warnings, so they newly fail `typedintl check` only with `failOnWarnings`. Raise one to an error in `rules` once your catalogs pass it.
