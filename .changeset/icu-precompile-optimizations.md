---
"typedintl": patch
"@typedintl/cli": patch
---

Smaller and faster precompiled ICU.

- `typedintl/syntax/icu/precompiled` is 3.4 KB gzip (was 3.9), `typedintl/syntax/icu/runtime` 2.8 KB (was 3.2) and `typedintl/syntax/icu` 10.8 KB (was 11.2). The ICU engine creates `Intl` objects only when a message needs them, caches them per locale and options in the adapter's bounded cache (`cacheSize`), and formats without per-call closures or intermediate arrays; plain, select and rich messages format about 1.2–1.6x faster, and a first call (decode and `Intl` setup) about 1.3x faster.
- The build plugins no longer parse each template twice (`IcuCompiler.packEntries` passes the IR to `packCompiled`), reuse the result for unchanged modules across client, SSR and edge builds, and in Vite skip every module outside the catalog directories through hook filters. A 10,000-message catalog transforms in about 0.15 s (was 0.45 s), and again in under 1 ms.
- In large catalogs a registration entry reads its template from the catalog's own constant (`home.title`) instead of repeating it, when that provably evaluates to the template (a top-level `const` and plain object or array literals; never through calls such as `composeCatalogs`) and makes the gzipped chunk smaller: about 3 B gzip per message instead of 5.5 on a 10,000-message catalog. `export default { ... }` is rewritten to a `const` so it qualifies. Refs only read bindings a bundler keeps anyway (the default export and what it references, or a module's single export), so a tree-shakable `export const fr = { ... }` is never kept alive by its registration, and `composeCatalogs`/`variableList` arguments must be this module's own literals.
- The Vite hook filters read `catalogs` globs the way the CLI does: a leading `/` or `./` is relative to `root` (`"/locales/*.json"` is `<root>/locales`), on Windows they ignore drive-letter case, and they stay broad (and say why in Vite's debug log) if a listed catalog would not pass them. They also follow a `root` that changes between Vite's `config` and `configResolved` hooks.
- `oxc-parser` raw transfer (about 6 GiB of virtual memory per thread) falls back to the JSON transfer when it throws, for the rest of the process; `TYPEDINTL_NO_RAW_TRANSFER=1` turns it off. A catalog module that does not parse now produces a build warning, and any other parser failure fails the build instead of skipping precompilation.
- The ICU engine keeps no per-locale state for invalid locales and at most 64 locales per adapter.
- Production builds use shorter error messages: the `typedintl/providers/next` errors (outside a request scope, unsupported locale, ...) keep their remediation text in development only.
- ICU date and time styles named after `Object.prototype` members (`{d, time, constructor}`) now use the medium style, like any unknown style; before, they printed a date.
