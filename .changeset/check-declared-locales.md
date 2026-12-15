---
"@typedintl/cli": patch
"@typedintl/core": patch
---

`typedintl check` checks only the locales a config declares: a mounted catalog that ships more
locales (a shared package with twelve, in an app that serves two) adds no locales and no
missing-key errors. In a namespace-first layout (`locales/{namespace}/{locale}.ts`) an `index`
folder, such as a route's index page, is a namespace like any other, in `check` and in `glob()`;
only a locale-first `index` module is still a barrel.
