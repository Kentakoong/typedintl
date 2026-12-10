# @typedintl/cli

## 0.1.1

### Patch Changes

- cc42e12: Update `oxc-parser` to 0.161, which types object methods and accessors separately from plain properties.

## 0.1.0

### Minor Changes

- First release of `@typedintl/core` and `@typedintl/cli`. The full guide is in the [wiki](https://github.com/Kentakoong/typedintl/wiki).

  typedintl:

  - **Typed catalogs, no codegen.** Keys, `{param}` names, ICU argument types and rich-text tags are inferred from `as const` catalogs, so a misspelled key, a missing or extra param, or a wrong argument type fails `tsc`. Locale parity is checked at the type level (`AssertLocales`, `LocaleParity`); in an i18next plural group only `_other` is required, since the other forms depend on the language.
  - **Setup.** `defineI18n({ config, messages, load })` returns a typed instance with `locales`, `isLocale`, `ready()` (persistence to `localStorage` or a cookie), `forLocale()` and `preload()`. `typedintl.config.ts` (`defineConfig`) is shared by the app and the CLI. `glob(import.meta.glob(...))` loads catalogs by locale and namespace, with lazy namespaces. The lower-level `createIntl` is available too.
  - **Lookups.** `t()` with scoped keys, `t.list`, `t.map` and `t.match`, `messagesOf(t)` for property access (`m.home.title()`, `m.status(404)`; each message is typed once instead of per call, so it type-checks faster on large catalogs), a fallback chain (the locale, its BCP 47 parents, `fallbackLocale`, then `defaultLocale`) whose lazy catalogs `setLocale`, `preloadLocale` and `loadNamespace` load together, missing keys that return the key and call `onMissing`, and `createTestIntl` for tests.
  - **Message syntaxes.** A built-in simple syntax (`{name}` placeholders and `<b>tags</b>`), ICU MessageFormat 1.0 (`@typedintl/core/syntax/icu`, output matching formatjs, exact `bigint` formatting) and i18next-style messages (`@typedintl/core/syntax/i18next`: cardinal and ordinal plural keys, and the `number`, `currency` and `datetime` formats). Precompiled ICU (`@typedintl/core/syntax/icu/precompiled`, filled by the build plugins) ships no parser and formats as fast as the runtime parser. Custom syntaxes implement `SyntaxAdapter`.
  - **Formatting.** `@typedintl/core/intl` caches `Intl` formatters and adds number, date, relative-time and list helpers, plus `selectPlural` (the plural category of a count, for choosing a simple-syntax variant with `t.match`). Plural categories and `#` numbers are memoized per locale (up to 4,096 numbers besides the counts 0-1023; `memoSize` on the ICU adapter raises, lifts or disables it), so ICU plurals format about as fast as plain interpolation. Caches are bounded (4,096 entries by default). A `timeZone` option on `createIntl`, `defineI18n`, the ICU adapters, `<IntlProvider>` and `createNextIntl` pins the zone of dates in messages, so server and browser render the same text.
  - **React and Next.js.** Bound `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useOnLocaleChange` and `useNow` from `@typedintl/core/providers/react` (`useTranslations(promise)` suspends on React 19). A Next.js App Router integration (`createNextIntl`) with server and client entries, localized `Link` and navigation, `getMessages()` plus `<IntlProvider messages>` to send only the active locale's catalog to the client, and a `proxy.ts` builder (`createProxy`) that detects the locale in every prefix mode (`always`, `as-needed`, `never`), base paths included. A TanStack Start integration (`@typedintl/core/providers/tanstack-start`) with request middleware and `localeFunctionMiddleware` for server functions.
  - **Servers and SEO.** Locale detection from the path, cookie and `Accept-Language` that never crosses scripts, `Vary` (only when the locale was negotiated) and `Set-Cookie` helpers and request-scoped locales (`@typedintl/core/server`). Typed localized routes with inferred params, `trailingSlash` and base paths, `hreflang` metadata and sitemap entries in the `MetadataRoute.Sitemap` shape that `app/sitemap.ts` returns as they are (`@typedintl/core/seo`).
  - **Typed error contract.** `defineErrors` registries with 13 param types and a `validationCodes` preset, `createProblems` for RFC 9457 responses (with a request id on every 5xx), `createErrorClient` for decoding and translating them (empty or unreadable bodies, `Retry-After`, retryable statuses) and mapping them onto form fields, and adapters for GraphQL, gRPC-Web, tRPC/Zod and plain `{ code }` errors (`@typedintl/core/errors`). Registries have a canonical, hashable form that TypeScript, Go and Python share.
  - **Forms.** TanStack Form, React Hook Form and Conform helpers, Zod and Valibot error maps, and Standard Schema issue mapping (`@typedintl/core/forms`).
  - **Security.** Prototype-pollution guards on catalogs, params, field paths and error payloads; open-redirect-safe localized URLs; validated cookie attributes; linear-time parsing of rich text, `Accept-Language` and problem `type` URIs; bounded caches.
  - ESM only, Node.js 22.12 or newer, TypeScript 5.4 or newer. `react`, `next` and `zod` are optional peers.

  @typedintl/cli:

  - **`typedintl check`** finds missing, unused, duplicate and inconsistent keys, hardcoded text, locale parity problems and ICU syntax errors, with `pretty`, `json`, `github` and SARIF output (paths relative to the repository root in monorepos, `--path-prefix`). It follows `useTranslations` / `getTranslations` namespaces, `messagesOf` views and keys built from conditionals or constants, and reports what it cannot resolve as `dynamic-key`. Large projects are scanned in worker threads, with deterministic output. JSON configs are validated strictly.
  - **ICU build plugins.** `typedintl()` for Vite (`@typedintl/cli/vite`) and `withTypedintl()` for Next.js (`@typedintl/cli/next`) precompile ICU catalogs per module, so the client ships no ICU parser. Nothing is generated on disk.
  - **Catalog tools.** `compile` (ICU to IR), `migrate` from i18next and next-intl to valid ICU (plurals, ordinals, context keys), and `export` / `import` for PO, XLIFF and JSON that keep untranslated and fuzzy entries visible as gaps.
  - **Error contract tools.** `gen errors` generates TypeScript, Go (standard library only) and Python 3.11+ (stdlib only, `mypy --strict` clean) from a registry, with `--check` for CI. `contract pull`, `contract check` and `contract diff` vendor a registry (typedintl or mirai v3), keep it in sync with its lock file in CI, and classify changes as patch, minor, major or forbidden.
  - A [GitHub Action](https://github.com/Kentakoong/typedintl-action) turns `check` findings into pull request annotations.

### Patch Changes

- Updated dependencies
  - @typedintl/core@0.1.0
