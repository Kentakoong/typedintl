---
"typedintl": minor
"@typedintl/cli": minor
---

First release of `typedintl` and `@typedintl/cli`. The full guide is in the [wiki](https://github.com/Kentakoong/typedintl/wiki).

typedintl:

- **Typed catalogs, no codegen.** Keys, `{param}` names, ICU argument types and rich-text tags are inferred from `as const` catalogs, so a misspelled key, a missing or extra param, or a wrong argument type fails `tsc`. Locale parity is checked at the type level (`AssertLocales`, `LocaleParity`).
- **Setup.** `defineI18n({ config, messages, load })` returns a typed instance with `locales`, `isLocale`, `ready()` (persistence to `localStorage` or a cookie), `forLocale()` and `preload()`. `typedintl.config.ts` (`defineConfig`) is shared by the app and the CLI. `glob(import.meta.glob(...))` loads catalogs by locale and namespace, with lazy namespaces. The lower-level `createIntl` is available too.
- **Lookups.** `t()` with scoped keys, `t.list`, `t.map` and `t.match`, `messagesOf(t)` for property access (`m.home.title()`, `m.status(404)`; each message is typed once instead of per call, so it type-checks faster on large catalogs), a fallback chain (the locale, its BCP 47 parents, `fallbackLocale`, then `defaultLocale`), missing keys that return the key and call `onMissing`, and `createTestIntl` for tests.
- **Message syntaxes.** A built-in simple syntax (`{name}` placeholders and `<b>tags</b>`), ICU MessageFormat 1.0 (`typedintl/syntax/icu`) and i18next-style messages (`typedintl/syntax/i18next`). Precompiled ICU (`typedintl/syntax/icu/precompiled`, filled by the build plugins) ships no parser and formats as fast as the runtime parser.
- **Formatting.** `typedintl/intl` caches `Intl` formatters and adds number, date, relative-time and list helpers, plus `selectPlural` (the plural category of a count, for choosing a simple-syntax variant with `t.match`). Plural categories and `#` numbers are memoized per locale (up to 65,536 numbers besides the counts 0-1023; `memoSize` on the ICU adapter raises, lifts or disables it), so ICU plurals format about as fast as plain interpolation. Caches default to 4,096 entries.
- **React and Next.js.** Bound `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useOnLocaleChange` and `useNow` from `typedintl/providers/react`. A Next.js App Router integration (`createNextIntl`) with server and client entries, localized `Link` and navigation, and a `proxy.ts` builder (`createProxy`). A TanStack Start integration (`typedintl/providers/tanstack-start`).
- **Servers and SEO.** Locale detection from the path, cookie and `Accept-Language` that never crosses scripts, `Vary` and `Set-Cookie` helpers and request-scoped locales (`typedintl/server`). Typed localized routes with inferred params, `hreflang` metadata and sitemap entries (`typedintl/seo`).
- **Typed error contract.** `defineErrors` registries with 13 param types, `createProblems` for RFC 9457 responses, `createErrorClient` for decoding and translating them, and adapters for GraphQL, gRPC-Web, tRPC/Zod and plain `{ code }` errors (`typedintl/errors`).
- **Forms.** TanStack Form, React Hook Form and Conform helpers, Zod and Valibot error maps, and Standard Schema issue mapping (`typedintl/forms`).
- **Security.** Prototype-pollution guards on catalogs, params, field paths and error payloads; open-redirect-safe localized URLs; linear-time parsing of rich text, `Accept-Language` and problem `type` URIs; bounded caches.
- ESM only, Node.js 22.12 or newer, TypeScript 5.0 or newer. `react`, `next` and `zod` are optional peers.

@typedintl/cli:

- **`typedintl check`** finds missing, unused and inconsistent keys, hardcoded text, locale parity problems and ICU syntax errors, with `pretty`, `json`, `github` and SARIF output. Large projects are scanned in worker threads, with deterministic output.
- **ICU build plugins.** `typedintl()` for Vite (`@typedintl/cli/vite`) and `withTypedintl()` for Next.js (`@typedintl/cli/next`) precompile ICU catalogs per module, so the client ships no ICU parser. Nothing is generated on disk.
- **Catalog tools.** `compile` (ICU to IR), `migrate` from i18next and next-intl, and `export` / `import` for PO, XLIFF and JSON.
- **Error contract tools.** `gen errors` generates TypeScript, Go (standard library only) and Python 3.11+ (stdlib only, `mypy --strict` clean) from a registry. `contract pull`, `contract check` and `contract diff` vendor a registry, keep it in sync with its lock file in CI, and classify changes as patch, minor, major or forbidden.
- A [GitHub Action](https://github.com/Kentakoong/typedintl-action) turns `check` findings into pull request annotations.
