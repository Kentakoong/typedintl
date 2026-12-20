---
"@typedintl/core": patch
---

`matchLocale` and `canonicalizeLocale` take `{ strict: true }` to validate a stored or sent preference instead of negotiating a header. A strict tag matches nothing when its language is an alias (`tha` and `eng`, the ISO 639-2 forms of `th` and `en`), when it carries a private-use subtag (`en-x-foo`), or when its script is not the one its language is written in in its region (`zh-Hans-TW`). Without the option negotiation is unchanged. `MatchLocaleOptions` is exported from `@typedintl/core/server`.

`formatDateRange` of two instants on the same day that carry different zone labels (across a daylight-saving change) writes the date once: `1 Nov 2026, 01:00 GMT-4 – 02:00 GMT-5`, as Intl writes a same-day range, instead of repeating it on the second end. Behaviour change: the second end of such a range no longer repeats the date.

`getLocaleName` names `id` "Bahasa Indonesia" and `ms` "Bahasa Melayu" in their own language, where Intl gives the bare "Indonesia" and "Melayu". Behaviour change: `getLocaleName("id")` and `getLocaleName("ms")` return these names; every other locale and every name in another language is unchanged.
