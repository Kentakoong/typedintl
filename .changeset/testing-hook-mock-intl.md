---
"@typedintl/core": minor
---

`createUseTranslationsMock({ intl })` answers each namespace with a real instance's messages through `t.scope(namespace)`, for example `intl.forLocale("en")`. A test can assert the copy a reader sees while still mocking the hook. The instance must be of the same catalog, which is checked at compile time.
