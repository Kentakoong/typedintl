---
"@typedintl/core": patch
---

Two copies of `@typedintl/core` in one app now share one React context, so `useTranslations()` from one copy finds the `<IntlProvider>` of the other instead of failing with no provider. The context lives under a global `Symbol.for` key, like the namespace symbols. Copies that use different copies of React keep their own context, since a context works only with the React that made it. In development, two different versions of `@typedintl/core` log a warning, since their provider and hooks may not agree: install one version. An app that put `@typedintl/core` in Vite's `resolve.dedupe` (or a bundler alias) only to share the context can remove that entry.
