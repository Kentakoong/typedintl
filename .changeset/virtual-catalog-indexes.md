---
"@typedintl/core": minor
"@typedintl/cli": minor
---

The `typedintl()` Vite plugin serves `virtual:typedintl/catalogs`: the per-locale namespace indexes of split loading, generated from the `catalogs` of the config, so an app no longer keeps one index file per locale. Its default export maps each locale to its index loader (`load: splitNamespaces(catalogs)`); each index is its own chunk (`typedintl-catalogs-<locale>-<hash>.js`) of `() => import()`s, so every namespace stays its own chunk, and preload hints keep resolving. Tested in client and server builds (Vite 6, 7 and 8), on the dev server (server modules, and the browser's modules run as native ES modules; a catalog file added or removed reloads) and in a Vitest run with `plugins: [typedintl()]`.

Its settings are in the typedintl config, read alike by the plugin, `typedintl gen catalog-types` and `typedintl check`:

- `catalogTypes` names the module's declaration, which the plugin keeps current: the loaders keyed by the config's locales, and `Catalog`, the type of the default locale's catalog files at their namespaces (mounted packages included), for `lazyMessages<Catalog>()`, with no hand-written catalog index. `typedintl gen catalog-types [--check]` writes or checks the same file (`--out` overrides the path). Without it, `@typedintl/cli/vite/client` types the module loosely.
- `namespaces` on a `catalogs` entry selects the namespaces of its files (with their parents and children); the others leave the indexes, `Catalog` and `check`. A listed name no file holds is an error.
- Modules merge in config order (a later entry wins, a namespace's module wins over its parent's), at runtime and in `Catalog` alike.
- `typedintl({ freezeCatalogs: false })` turns off deep-freezing each catalog module's exports when it loads (on by default).
- The declaration is marked `@generated`, turns lint off, and is printed as Prettier prints it by default, so formatters and `--check` agree.
- `catalogIndexLocale(id)` and `isCatalogIndexId(id)` from `@typedintl/cli/vite` tell a generated locale index's module id from others, for apps that group chunks.

`@typedintl/core/split` adds `splitCatalogByNamespace(locale, [[namespace, load], ...])`, a split catalog from modules already named that merges in the order given, and a `freeze` option for it and `splitCatalog`. Freezing walks a re-exported module namespace (`export * as name from`) without freezing it.
