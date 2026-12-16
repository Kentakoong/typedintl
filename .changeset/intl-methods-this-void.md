---
"@typedintl/core": patch
---

`setLocale`, `preloadLocale` and `loadNamespace` of an intl instance, and `preload` and `isLocale` of the namespace helpers' `NamespacePreloader` (and the instance methods the TanStack Start middleware read), are declared with `this: void`, as `forLocale` and `preload` of `defineI18n` already were: destructuring them (`const { loadNamespace } = intl`) passes `@typescript-eslint/unbound-method`. Their implementations never read `this`.
