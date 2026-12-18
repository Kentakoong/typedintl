---
"@typedintl/core": minor
"@typedintl/cli": minor
---

The `typedintl()` Vite plugin serves `virtual:typedintl/catalogs`: the per-locale namespace indexes of split loading, generated from the `catalogs` of the config, so an app no longer keeps one index file per locale. Its default export maps each locale to its index loader (`load: splitNamespaces(catalogs)`); each index is its own chunk of `() => import()`s, so every namespace stays its own chunk, and preload hints keep resolving. It works in client and server builds, in development (a catalog file added or removed reloads) and in Vitest.

- `catalogs.types` writes the module's declaration: the loaders keyed by the config's locales, and `Catalog`, the type of the default locale's catalog files at their namespaces (mounted packages included), for `lazyMessages<Catalog>()`, with no hand-written catalog index. `typedintl gen catalog-types --out <file> [--check]` writes or checks the same file. Without it, `@typedintl/cli/vite/client` types the module loosely.
- `catalogs.namespaces` keeps only the listed namespaces of one config pattern (a shared package's), with their parents and children.
- `catalogs.freeze` (default `true`) deep-freezes each catalog module's exports when it loads.

`@typedintl/core/split` adds `splitCatalogByNamespace(locale, [[namespace, load], ...])`, a split catalog from modules already named, and a `freeze` option for it and `splitCatalog`.
