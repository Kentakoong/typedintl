---
"@typedintl/cli": patch
---

The Vite plugin and `withTypedintl` build a main-language file that reads another module's value inside `defineMessages()` (`defineMessages({ title: BRAND })`, with `{ bundled: true }` or without). With ICU messages precompiled, the module they emitted had a syntax error and the build failed. On Turbopack such a file, and a module matched by `exclude`, now import the ICU parser by a path Turbopack resolves.
