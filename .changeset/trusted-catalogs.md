---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Faster cold catalog loads: an 8.2k-key locale the build verified loads into a new instance without the runtime scan of every key for `__proto__`, `constructor` and `prototype`.

- `@typedintl/core`: new `trustedCatalog(catalog)` marks a catalog whose keys a build tool verified; loading it stores it as it is. The mark is kept by identity, so JSON data, a copy of a trusted catalog or a look-alike property never carries it. Every other loaded catalog keeps the scan, which is about twice as fast now.
- `@typedintl/cli`: the Vite plugin and the Next.js loader fail the build on a catalog key named `__proto__`, `constructor` or `prototype`, at any depth and in any form (identifier, string, computed literal, method or accessor; JSON included), naming the key and its `file:line:column` (`UnsafeCatalogKeyError`, a `CatalogTransformError`). They then append `trustedCatalog(...)` from `@typedintl/core` to JSON catalogs and to catalog modules whose default export is a plain literal, so those modules now import `@typedintl/core`. `transformCatalogModule` and `transformJsonCatalog` return code for such a module even when it has nothing to precompile.

Breaking: a catalog with one of those keys, which the runtime used to drop silently on load, now fails the build.
