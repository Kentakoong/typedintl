---
"@typedintl/core": patch
"@typedintl/cli": patch
---

Namespaces: runtime and build fixes.

- `t.scope(namespace)` on a translator that is already scoped (`useTranslations(page).scope(common)`, `t.scope(page, "card").scope(common)`) reads that namespace's words, as its type says; a string name stays relative to the scope.
- Words chunks hold words only. A compiled words module imports nothing, so no runtime code is pulled into the first words chunk and the entry does not load every locale's words chunk to reach it. On Vite 6 and 7 (`manualChunks`), a words module whose code still imports something (one the plugin did not compile to plain words) has those imports put in a `typedintl-runtime` chunk instead of the first words chunk.
- On Vite 8, a words chunk that groups several namespaces carries its own copy of the Rolldown helper that hands them over, instead of importing it from a chunk of its own. A words import then preloads nothing but its chunk, and the entry drops its table of preload URLs (`__vite__mapDeps`, ~760 B gzip): an app's entry is back at or under 0.3.1's size on Vite 6, 7 and 8. Each such chunk is ~200 B (gzip) larger, loaded lazily with the words. Group chunk names carry a 6-digit hash.
- Hoisting is the same on every build: a lazy route whose module graph reaches another module with its own `import()` (two pages that import each other lazily) now preloads that route's namespaces too. Each module's imports are read once per build, and a namespace's pages once per output, whatever its number of locales.
- Loading many namespaces costs time linear in their number: each load copied the locale's whole top level, so hydrating 4000 namespaces took ~1.1 s; it now takes ~16 ms. A catalog an app hands over is still never changed.
- A namespace's `t` (`await intl.loadNamespace(checkout)`, `useTranslations(checkout)`, `t.scope("settings")`) finds a message with one lookup, as a whole catalog's `t` does: each call joined the key with the namespace's id, then looked the joined key up through the catalog's memo of dotted paths, which made `t("title")` about twice as slow as on a whole catalog. A joined key now keeps the value it found in the active locale and one fallback until a load changes the catalogs (about 0.13 kB gzip in every bundle with `createIntl`).
- A `namespaces()` instance nothing holds is garbage-collected (a test's, a server module evaluated again in development) and stops receiving loads.
- In the browser, a locale switch to a locale that lacks some words of a mounted namespace loads the fallback's words before switching, so the first render shows no key.
- In development, a namespace that has only its default locale's words (its import was not compiled by the bundler plugin or `--import @typedintl/cli/register`) warns once when another locale asks for it, instead of rendering the default locale silently.
- `withTypedintl`'s importer loader reads a catalog module again only when it changed (not once per importing file), and on Windows no longer lists every catalog again for each importer.
- `Namespace<T>` can only be made by `defineMessages` (or the plugins), not by an object of its shape.
- In development the Vite plugin restarts the dev server only when the config's text changed, not on every change event for its file.
- `useTranslations` calls React's `use()` on every render, so a suspending first render no longer logs React's hook-order errors.
- A lazy route preloaded in a sparse regional locale (`de-CH` with no file for the route's namespace) loads its parent (`de`) alone, as a render does, not the default locale too.
- A locale switch through the URL (a controlled locale) starts the new locale's words before the render.
- New: `formErrors(namespace, subtree)`; `defaultWords(namespace)`, a synchronous read of the default locale's words (when the handle carries them, or once loaded); `loadWithWords(() => import(...))`, which resolves once the module and the namespaces hoisted beside it have loaded; `namespacePreloadLinks(set, { routes, locale })`, usable in a TanStack Start route's `head()`; `echoNamespaces()` and handle-aware `createTranslationMock` / `createUseTranslationsMock` in `@typedintl/core/testing`.
- In development, loaded words are frozen, and the runtime warns when a word is read before its namespace loaded, when `preload(locale)` names no namespaces, and once when a missing key downloads a fallback locale's whole namespace.
- Production bundles keep none of the code behind development warnings and checks (a namespace loading during render, a `bindErrors` namespace that differs from `config.errors.namespace`, `load` locales missing from `config.locales`): `namespaces()` with `defineI18n` is ~175 B smaller (gzip).
