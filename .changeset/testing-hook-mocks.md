---
"@typedintl/core": minor
---

`@typedintl/core/testing` adds two typed hook stand-ins.

- `createUseTranslationsMock<typeof useTranslations>(options)` (or `createUseTranslationsMock<TCatalog, TSyntaxId, TRich>(options)`) implements every overload of an app's bound `useTranslations`: no argument, a namespace, a promise, or both. A `vi.mock(import(...))` factory that returns it is therefore checked against the real hook. Each namespace keeps one mock, so `t` keeps its identity between renders.
- `createUseLocaleMock<TLocale>(locale, onChange?)` returns a `useLocale` stand-in: a hook that returns the `[locale, setLocale]` tuple, typed by the app's locales.
