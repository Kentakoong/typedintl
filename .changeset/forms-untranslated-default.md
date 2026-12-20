---
"@typedintl/core": minor
---

Behaviour change: form errors without a translation now follow one rule, the same one the default `missing` of `createIntl` uses to decide production. With no `untranslated` option they show in development and tests, and in production builds they render the translated `<prefix>.invalid` message (`validation.invalid` by default), or `""` when the catalog has none. A production build is one where `process.env.NODE_ENV` is `"production"`, read as written so bundlers replace it, or where there is no `process` and nothing replaced it, so a browser bundle and the server it hydrates from agree. `untranslated: "show"` or `"hide"` picks one everywhere, as before. Before, plain strings and library issues always showed, while an encoded key with no message always rendered `""`, so a missing translation went unseen in development and untranslated text reached users in production. An app that wants the old output passes `untranslated: "show"`.
