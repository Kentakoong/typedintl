---
"@typedintl/core": minor
---

One name per export, and each helper where its family lives:

- `i18nextSyntax` is a ready adapter, passed as it is (`syntax: i18nextSyntax`), like `icuSyntax`. `createI18nextSyntax(options)` creates one with its own formatter cache; `cacheSize` (default 256) bounds it.
- `createTestIntl` and `TestIntlOptions` are exported from `@typedintl/core/testing`, with the other test helpers.
- `createProxy` (and `CreateProxyOptions`, `ProxyRequest`) is exported from `@typedintl/core/providers/next/proxy`, next to the Next.js provider.
- The forms helpers keep one name each: `tiError`, `applyRHFApiErrors` and `applyTanStackApiErrors`.
- New `IntlOf<C, L, S>` type: an instance over catalog `C`, with the registered locale union and syntax by default. Shared code that takes any app's instance over the catalog it mounts types its parameter with it.

Breaking: `i18nextSyntax` is no longer a function. Migration: replace `i18nextSyntax()` with `i18nextSyntax`, or with `createI18nextSyntax()` for an adapter of its own.

Breaking: `createTestIntl` is no longer exported from `@typedintl/core`. Migration: import it from `@typedintl/core/testing`.

Breaking: the `@typedintl/core/next` subpath is removed. Migration: import `createProxy` from `@typedintl/core/providers/next/proxy`.

Breaking: the aliases `typedIntlError`, `applyApiErrorsRHF` and `applyApiErrors` are removed. Migration: use `tiError`, `applyRHFApiErrors` and `applyTanStackApiErrors`, which take the same arguments.
