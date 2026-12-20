---
"@typedintl/core": patch
---

Locale negotiation no longer gives Simplified Chinese to a Traditional Chinese reader. Browsers send `zh-TW,zh;q=0.9`, and the bare `zh` they add matched a `zh-CN` locale. A bare language now reads in the script of an earlier tag of the same language, so `zh-TW, zh` (or `zh-HK, zh`, `zh-Hant, zh`) picks a Traditional Chinese locale (`zh-TW`, `zh-HK` or `zh-Hant`) when the app has one, and otherwise moves on to the next language or the default, never to `zh-CN`. The same goes for any language written in more than one script (`sr-Latn, sr` never picks Cyrillic `sr`). `matchLocale`, `detectLocale` (`Accept-Language`) and `ready()` (`navigator.languages`) agree on it, and the vectors they are tested against are plain JSON another service can run.

Behaviour change: an app whose only Chinese locale is `zh` (or `zh-CN`) now serves its default locale, not `zh`, to a visitor whose browser sends `zh-TW,zh` or `zh-HK,zh`. Add a Traditional Chinese locale (`zh-TW` or `zh-Hant`) to serve those visitors Chinese. The same holds for every language written in more than one script: `sr-ME,sr`, `az-IR,az` and `zh-MO,zh` matched the bare language `sr`, `az` or `zh` in 0.5.0 and now fall to the default locale unless the app has a locale for the script of the first tag.
