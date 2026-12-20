---
"@typedintl/cli": patch
"@typedintl/core": patch
---

`typedintl check` now reports a language file whose main-language file is gone, as the new `orphan-language-file` error. Before, a file such as `locales/promo/th.ts` (`satisfies TranslationOf<typeof promo>`) passed the check after `locales/promo/en.ts` was deleted or renamed, though nothing loads or checks its words: only `tsc` caught it. The rule can be set in `rules` like any other (the config's rule names include it).
