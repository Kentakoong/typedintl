---
"@typedintl/cli": patch
---

`import` takes a file that declares a region of the target's language only when the region is written in the same script: `zh_TW` and `zh_HK` (Traditional) are refused into `zh` (Simplified), as `zh_Hant_TW` is, while `zh_CN` and `de_AT` are accepted.
