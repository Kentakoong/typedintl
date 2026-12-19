---
"@typedintl/core": patch
---

`createUseLocaleMock` fits the hook it stands in for, `useLocale<TLocale>()` of `@typedintl/core/providers/react` and `/next` included, so it goes into a typed `vi.mock(import("@typedintl/core/providers/react"), …)` factory with no cast. Before, only a bound hook took it. Without a type argument its locale is checked against the registered locales; an app that augments no `Register` names its own, `createUseLocaleMock<Locale>("en")`.
