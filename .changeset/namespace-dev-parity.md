---
"@typedintl/cli": patch
---

Namespaces: development and tests behave like a build.

- Under `vite dev` the plugin hoists a lazy route's namespaces beside its `import()` as a build does, in the browser's code (not SSR, not Vitest), and again after a file change, so no namespace starts loading during render. The importer's shape, `(__typedintl_preload([…]), import("x"))`, is documented as stable.
- Under Vitest and `vite dev`, a namespace's default-locale words load whichever locale loads first and whatever the import order, also on a warm Vitest run: each locale's words are loaded under a URL of their own (`<file>?typedintl-words`).
- `vitest related <file>` and Vitest's watch mode run the tests that use a namespace when any of its locales' files changes (the default locale's included).
