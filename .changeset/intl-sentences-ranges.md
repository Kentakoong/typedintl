---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Join sentences per locale, set the range mark and unit widths, and survive a malformed locale tag:

- `joinSentences(locale, sentences)` and `sentenceSeparator(locale)` in `@typedintl/core/intl`: the sentences that are there (`null`, `undefined`, `false` and `""` are skipped), joined by one space, or none in Chinese and Japanese.
- `formatNumberRange` and `formatDateRange` take `separator`, written in place of the locale's range mark and the spaces around it (`{ separator: "–" }` gives `3–5` where Spanish writes `3-5`, and `15%–20%` for `15% – 20%`). It may be a function of the locale's mark, to keep some (`(mark) => mark.replace("-", "–")` turns a hyphen into an en dash and keeps Japanese `～`). Unset, the locale's own mark stays.
- `formatDuration` takes a width per unit, as `Intl.DurationFormat` does (`{ style: "narrow", hours: "short", minutes: "short" }` gives `1 h 17 min` in Spanish), on both the native and the fallback path. Every part zero, it writes zero of the smallest unit given (`0 min` for `{ minutes: 0 }`; still `0 sec` for seconds).
- The cached Intl getters (`getDisplayNames`, `getCollator`, `getNumberFormat` and the rest) fall back to English for a locale tag Intl cannot read (`en_US`), instead of throwing; a bad option still throws.
- `space-joined-translations` also reports an array joined by a space that holds one translation (`[t("a"), note].join(" ")`) and a template that appends a translation after a space (`` text + ` ${t("a")}` ``), and points to `joinSentences`.
