---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Build-verified catalogs and lookups.

Build-verified catalogs:

- A module is marked only when every top-level `const` evaluates at build time, used or not: an unused `const` whose initializer runs code (an IIFE, `Object.assign`, a call) keeps the runtime scan.
- In development (`NODE_ENV` is not `"production"`), loading a trusted catalog still scans it and throws if it was changed to hold an unsafe key or nest deeper than 64 levels. Production bundles skip the scan. The mark is permanent: never mutate a trusted catalog.
- A catalog value nested deeper than 64 levels is not marked. A loaded catalog nested deeper, or containing itself, is copied without what lies past that depth or the cycle, instead of overflowing the stack.

Lookups:

- `t.match` caches its joined keys per translator, bounded: at most 4096 entries in total (then cleared), 64 values per key and values up to 256 characters; values past those bounds build their key per call, so a translator's memory stays bounded however many values it sees.
- A missing key with neither `onMissing` nor a `missing` function and `t.scope(namespace)` called per render do not allocate per call, and `has()` with a syntax that resolves keys (i18next) allocates no closure per lookup. Memoized keys longer than 256 characters are not stored.
- The ICU entry's `defineI18n` (and the precompiled one) accepts only `config.syntax: "icu"`; any other value is a type error, and the development error for a `"simple"` config names the fix.
- The ICU IR's shared parts are frozen, and the parser builds plural literal text from slices.
