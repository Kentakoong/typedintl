---
"@typedintl/core": minor
---

`createUseLocaleMock` also takes a function that answers the locale: `createUseLocaleMock<Locale>(() => state.locale)`. A test can change the locale while it runs, with no getter around the mock, for the unbound `useLocale` and for a bound hook alike. The mock calls the function each time the hook is called, and `setLocale` stays the same function between renders. The form with a locale, and the getter form, work as before.
