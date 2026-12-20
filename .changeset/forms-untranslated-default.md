---
"@typedintl/core": patch
---

Form errors without a translation now follow one rule: with no `untranslated` option they show in development and tests and hide in production builds (`process.env.NODE_ENV === "production"`); `untranslated: "show"` or `"hide"` picks one everywhere. Before, plain strings and library issues always showed, while an encoded key with no message always hid, so a missing translation went unseen in development. An app that wants the old output passes `untranslated: "show"`.
