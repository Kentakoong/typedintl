---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Folder-path namespaces and mounted catalogs.

- A catalogs pattern with `{namespace}` before `{locale}` (`locales/{namespace}/{locale}.ts`) reads the folder path as a dotted namespace: `locales/pages/auth/en.ts` holds `pages.auth`. `glob()`, `typedintl check` and the build plugins all read it; locale-first patterns behave as before.
- `catalogs` also takes a list of `{ pattern, mount }`, which puts a pattern's namespaces under a dotted prefix, such as a shared package's catalogs under `components.ui`.
- New `catalogFromGlob(modules, { pattern, locale })` merges one locale of an eager glob, so each locale can be one chunk.
- `Register["maxDepth"]` raises the 8-level limit of key and selector types (opt-in: a deeper limit costs type-checking time in projects with `skipLibCheck: false`). Erased catalogs (`Record<string, unknown>`) no longer hit "excessively deep" errors at any limit.
- `typedintl migrate` converts the namespace-first layout (`--layout`, detected per file by default) and, with `--to ts`, writes the default locale's barrel.
- Scoped translators are reused per namespace and memoize their joined keys: a scoped `t()` on a deep namespace is about 35% faster.
- `defineI18n` without `glob()` no longer bundles the glob path matching (about 700 B gzip less); `glob()` itself grows by about 430 B gzip.
