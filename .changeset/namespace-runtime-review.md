---
"@typedintl/core": patch
"@typedintl/cli": patch
---

Namespaces: runtime and build fixes.

- `t.scope(namespace)` on a translator that is already scoped (`useTranslations(page).scope(common)`, `t.scope(page, "card").scope(common)`) reads that namespace's words, as its type says; a string name stays relative to the scope.
- On Vite 6 and 7 (`manualChunks`), what the catalog modules import (`defineMessages`, the precompiled runtime) goes into a `typedintl-runtime` chunk instead of the first words chunk, so the entry no longer loads every locale's words chunk to get the runtime. Words chunks hold words only.
- Hoisting is the same on every build: a lazy route whose module graph reaches another module with its own `import()` (two pages that import each other lazily) now preloads that route's namespaces too. Each module's imports are read once per build, and a namespace's pages once per output, whatever its number of locales.
- A `namespaces()` instance nothing holds is garbage-collected (a test's, a server module evaluated again in development) and stops receiving loads.
- In the browser, a locale switch to a locale that lacks some words of a mounted namespace loads the fallback's words before switching, so the first render shows no key.
- In development, a namespace that has only its default locale's words (its import was not compiled by the bundler plugin or `--import @typedintl/cli/register`) warns once when another locale asks for it, instead of rendering the default locale silently.
- `withTypedintl`'s importer loader reads a catalog module again only when it changed (not once per importing file), and on Windows no longer lists every catalog again for each importer.
- `Namespace<T>` can only be made by `defineMessages` (or the plugins), not by an object of its shape.
