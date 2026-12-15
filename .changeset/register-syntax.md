---
"@typedintl/core": minor
---

`Register` takes `syntax` on its own (`interface Register { syntax: "icu" }`), for a monorepo of several apps that share one message syntax but register no single intl instance. Helpers that read params from messages and default to the registered syntax (`formErrors<Catalog>()`, `useTranslations<Catalog>`) then type ICU params without a syntax argument. A registered `intl` instance still supplies the syntax when `syntax` is absent.
