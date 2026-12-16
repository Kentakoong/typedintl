---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Review fixes for build-verified catalogs and allocation-free lookups.

Build-verified catalogs (breaking for build tools and the CLI API):

- The Vite plugin and Next.js loader check catalog keys and mark verified catalogs for every `config.syntax` (`simple`, `i18next` too) and with `precompile: false` or `register: false`: a key named `__proto__`, `constructor` or `prototype` fails the build with `UnsafeCatalogKeyError` wherever the catalogs are bundled. `transformCatalogModule` and `transformJsonCatalog` now return a marked module where they used to return `null` for these configs. The Next.js JSON loader is always installed, and Vite's `optimizeDeps.include` always lists `@typedintl/core/trust`.
- A module is marked only when every top-level `const` evaluates at build time, used or not: an unused `const` whose initializer runs code (an IIFE, `Object.assign`, a call) keeps the runtime scan. The exported `const` objects of a static module are marked, not only its default export.
- Marks import `trustedCatalog` from the new `@typedintl/core/trust` subpath (120 B gzip) instead of `@typedintl/core`. `CORE_SPECIFIER` is renamed `TRUST_SPECIFIER`.
- CLI internals: `staticDefaultExport` is replaced by `staticExports` (the default export and every `const`), and `firstUnsafeKey` returns `NOT_VERIFIED` for a value nested deeper than 64 levels instead of `undefined`, so such a catalog is not marked.
- In development (`NODE_ENV` is not `"production"`), loading a trusted catalog still scans it and throws if it was changed to hold an unsafe key or nest deeper than 64 levels. Production bundles keep skipping the scan. The mark is permanent: never mutate a trusted catalog.
- `isSafeTree` and `mergeObj` (`@typedintl/shared`) stop at `MAX_TREE_DEPTH` (64) levels: a loaded catalog nested deeper, or containing itself, is copied without what lies past that depth or the cycle, instead of overflowing the stack.

Lookups:

- `t.match` key cache is bounded per translator: at most 4096 entries in total (then cleared), 64 values per key and values up to 256 characters; values past those bounds build their key per call. One translator used to retain about 200 MB for 2000 keys with 1000 values each. A wide-value `t.match` allocates 205 B per call instead of 310 B.
- A missing key with neither `onMissing` nor a `missing` function and `t.scope(namespace)` called per render no longer allocate per call, and `has()` with a syntax that resolves keys (i18next) allocates 48 B instead of 240 B (no closure per lookup). Memoized keys longer than 256 characters are not stored.
- The ICU entry's `defineI18n` (and the precompiled one) rejects a `config.syntax` other than `"icu"` as a type error, and the development error for a `"simple"` config names the fix.
- The ICU IR's shared parts are frozen, and the parser builds plural literal text from slices.
