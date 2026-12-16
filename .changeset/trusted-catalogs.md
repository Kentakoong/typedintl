---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Faster cold catalog loads: an 8.2k-key locale the build verified loads into a new instance without the runtime scan of every key for `__proto__`, `constructor` and `prototype`.

- `@typedintl/core`: new `trustedCatalog(catalog)` marks a catalog whose keys a build tool verified; loading it stores it as it is. The mark is kept by identity, so JSON data, a copy of a trusted catalog or a look-alike property never carries it. Every other loaded catalog keeps the scan, which is about twice as fast now.
- `@typedintl/cli`: the Vite plugin and the Next.js loader fail the build on a catalog key named `__proto__`, `constructor` or `prototype`, at any depth and in any form (identifier, string, computed literal, method or accessor; JSON included), naming the key and its `file:line:column` (`UnsafeCatalogKeyError`, a `CatalogTransformError`). They then mark JSON catalogs, and catalog modules whose top-level `const`s all evaluate at build time (the default export and every exported `const` object), with `trustedCatalog(...)` imported from the new `@typedintl/core/trust` subpath (about 120 B gzip), so those modules now import `@typedintl/core/trust`. This holds for every `config.syntax` and with `precompile: false` or `register: false`; the Next.js JSON loader is always installed, and Vite's `optimizeDeps.include` lists `@typedintl/core/trust`.

Breaking: a catalog with one of those keys, which the runtime used to drop silently on load, now fails the build. Migration: rename the key.

Breaking (`@typedintl/cli` API): `transformCatalogModule` and `transformJsonCatalog` return a marked module for a catalog with nothing to precompile, where they returned `null`. Migration: treat a non-`null` result as the module's new code.
