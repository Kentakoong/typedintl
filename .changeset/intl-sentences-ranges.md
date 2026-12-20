---
"@typedintl/core": minor
---

Join sentences per locale, set the range mark and unit widths, and survive a malformed locale tag:

- `joinSentences(locale, sentences)` and `sentenceSeparator(locale)` in `@typedintl/core/intl`: the sentences that are there (`null`, `undefined`, `false` and `""` are skipped), joined by one space, or none in Chinese and Japanese.
- `formatNumberRange` and `formatDateRange` take `separator`, written in place of the locale's range mark and the spaces around it (`{ separator: "–" }` gives `3–5` where Spanish writes `3-5`, and `15%–20%` for `15% – 20%`). It may be a function of the locale's mark, to keep some (`(mark) => mark.replace("-", "–")` turns a hyphen into an en dash and keeps Japanese `～`). Unset, the locale's own mark stays.
- `formatDuration` takes a width per unit, as `Intl.DurationFormat` does (`{ style: "narrow", hours: "short", minutes: "short" }` gives `1 h 17 min` in Spanish), on both the native and the fallback path. Every part zero, it writes zero of the smallest unit given (`0 min` for `{ minutes: 0 }`; still `0 sec` for seconds). A locale tag Intl cannot read is left out there too, as in the getters.
- Behaviour change: the cached Intl getters (`getDisplayNames`, `getCollator`, `getNumberFormat` and the rest) and `selectPlural` threw a `RangeError` in 0.5.0 for a locale tag Intl cannot read (`en_US`). They now leave that tag out and keep the rest of a list (`["fr", "en_US"]` is French), with English standing in when no tag is left, so a page still renders. Outside production each such tag is warned about once. A bad option still throws.
- `joinRange(locale, start, end, options?)` joins two ends formatted apart with the mark the locale writes between the ends of a number range in that format (`20～80` in Japanese), and takes `separator`.
- With a `separator`, the range formatters write plain spaces for the thin and no-break spaces Intl writes, which differ between ICU versions.
