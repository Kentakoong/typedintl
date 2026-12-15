---
"@typedintl/core": patch
---

`createTranslationMock`: a call with a string key and no tag renderer (values of strings, numbers, booleans, bigints, dates or null) is typed `string`, which is what it returns. A test can pass it where a string is required without converting it. Calls with a renderer or a descriptor keep `string | readonly unknown[]`. Adds `TranslationMockPlainValues`.
