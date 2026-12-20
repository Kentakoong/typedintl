---
"@typedintl/core": minor
---

Locale tags and names from outside read as people write them.

Behaviour change: `canonicalizeLocale`, `matchLocale` and detection from a cookie, `preferred` or `Accept-Language` read `_` as `-`, as a Unicode locale identifier allows (UTS #35): `th_TH` is `th-TH`, and `FR_ca` matches `fr`. `isValidLocale` and a path's locale segment stay strict (`/en_US` is a page).

Behaviour change: `getSeoMetadata` writes `og:locale` as Open Graph's `language_TERRITORY`. A locale without a region gets its likely territory: `en` → `en_US`, `th` → `th_TH`, `zh-Hant` → `zh_TW`. Arabic is `ar_AR`, as Open Graph's locale list names it. An undetermined `und` gets no territory.

Behaviour change: `getLocaleName` names a regional Chinese locale by its script when CLDR has a name for that form and the region is the script's own: `zh-CN` is `简体中文` (was `中文（中国）`), and `zh-TW` is `繁體中文`. `zh-HK` and `zh-SG` keep their region, and every other language keeps its 0.5.0 name (`az-IR`, `kk-CN`).
