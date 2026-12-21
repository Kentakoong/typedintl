---
"@typedintl/core": minor
---

`@typedintl/core/intl` has three more small helpers. `getDisplayName(locale, type, code)` names one region, language, currency or script code from the cached `Intl.DisplayNames`, with English behind the locale; it upper-cases a region code, and answers `undefined` (never the code) when the runtime has no name or the code is not valid. `compactWhenAbbreviated(locale, amount)` returns compact-notation options only where the language abbreviates that amount ("THB 3.1K" in English, "THB 312.45" for a smaller one), and none otherwise. `enDash` is a range `separator` that writes a hyphen mark as an en dash and keeps any other mark: `joinRange(locale, "3", "5", { separator: enDash })`.
