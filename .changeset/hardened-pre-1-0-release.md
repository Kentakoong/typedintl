---
"typedintl": minor
"@typedintl/cli": minor
---

Security hardening, behavior corrections, and a leaner package. This release changes defaults in several places; read the breaking changes before upgrading.

### Breaking changes

typedintl:

- **React:** `IntlContextValue` is now `{ intl, now }` (it was `{ i, n }`). Code that reads `IntlContext` directly must be updated; the hooks and `createReactIntl` are unaffected.
- **Missing keys:** `t()` now returns the requested key when no locale in the fallback chain has the message (it returned `""`). Set `missing: "empty"` to keep the old behavior, or pass a function. `t.list()` still returns `[]` and `t.map()` still returns `{}`.
- **`setLocale` rejects unknown locales:** a locale that is not in `locales` (or has no catalog and no `load`) rejects with `[typedintl] Unknown locale "x"` and leaves the active locale unchanged.
- **Next.js `setRequestLocale` throws outside a request scope** (route handlers, Server Actions, scripts) and has no module-level fallback, because that would leak one request's locale into concurrent ones. Use `runWithLocale()` from `typedintl/server` there. Calling it inside `runWithLocale` with a different locale also throws.
- **Server `Link` defaults to the request locale** (`setRequestLocale()` or `runWithLocale()`), not the default locale.
- **`getTranslations` rejects unconfigured locales:** the client build throws a `RangeError` for an explicit `locale` that is not in `locales`, and the server build ignores it and uses the request locale.
- **`Link` and the localized router drop non-web schemes:** only `http`, `https`, `mailto` and `tel` are navigable. `javascript:`, `data:` and similar hrefs render an anchor without `href`, and `router.push` ignores them.
- **`useOnLocaleChange` runs only on locale changes**, not on namespace loads and not on mount.
- **`withLocale` / `build` throw on missing route params:** a dynamic segment such as `[id]` with no value (in `params` or in a concrete pathname) throws `Missing route param "id" ...`.
- **Locale detection no longer crosses scripts:** `zh-TW` is not matched to `zh` or `zh-Hans`, and `sr-Latn` is not matched to `sr-Cyrl`; such requests fall through to the next source or the default locale.
- **Relative time picks its unit after rounding:** `relativeTime(date)` rounds first and then chooses the unit, so 90 minutes is "in 2 hours".
- **`plainDate(Date)` uses the configured `timeZone`:** `Date` and epoch inputs are read in the `timeZone` option of `createIntlFormatters` (UTC when none is set). `YYYY-MM-DD` strings are never shifted.
- **Merges replace arrays:** `composeCatalogs` (and namespace loads) replace an array with the later array instead of merging or concatenating; unsafe keys (`__proto__`, `constructor`, `prototype`) are dropped.
- **Error params are no longer coerced to booleans or dates:** only numeric strings that round-trip exactly (`"5"`, `"-12"`, `"3.5"`) become numbers, so ICU `plural` and `number` arguments work. `"true"`, `"007"` and ISO date strings stay strings.
- **React Hook Form root errors** from `applyApiErrorsRHF` and `applyRHFError` are set on `root.serverError` (the field name RHF uses for server errors); override with `rootName`.
- **`parseFieldPath` rejects unsafe paths:** a path containing `__proto__`, `constructor` or `prototype` segments returns `[]`.
- **ICU:** a stray `}` is always a syntax error, and unsupported argument types (`spellout`, `duration`, `ordinal`, ...) are compile-time type errors as well as runtime errors.
- **`msg` with a selector needs the syntax for ICU:** write `msg<typeof en, "icu">(($) => $.key, params)`. Without `"icu"`, params are checked as simple-syntax placeholders.

@typedintl/cli:

- **`typedintl check` exits 1 when no source files match** `include` (it passed silently). Pass `--allow-empty` for packages that only hold catalogs. The condition is reported as the `no-files` rule.

### Features

- `createIntl` options `missing` (`"key" | "empty" | fn`) and `onMissing` with `reason: "format-error"`; instance methods `has(key)`, `getSnapshot()` and a stable `subscribe`; `createTestIntl`, which records missing events.
- Fallback chain: active locale, its BCP 47 parents in `locales`, `fallbackLocale`, then `defaultLocale`.
- Rich text with typed tag renderers; the result type is derived from the message's tags (`LocalizedString`, a part list, or `ReactNode` in React).
- `createReactIntl(intl)` binds `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useOnLocaleChange` and `useNow` to one instance's catalog, locales and syntax.
- Next.js: `createNextIntl` with server and client entries (aliases `createNextServerIntl` and `createNextClientIntl`), optional `getRootParamLocale` for `next/root-params`, `resolveLocale`, localized `Link`, `useRouter`, `usePathname` and `getPathname`.
- `typedintl/server`: `createLocaleMiddleware`, `detectLocaleDetails`, `Vary` and `Set-Cookie` helpers, `runWithLocale`. `typedintl/seo`: `defineLocalizedRoutes`, `getSeoMetadata`, `getSitemapEntries`, `getLocaleInfo`.
- `typedintl/errors`: `createErrorResolver` with RFC 9457, GraphQL, gRPC-Web, tRPC/Zod and structured-code adapters, the `errors.<code>` key convention with `errors.unknown` and `errors.validation.failed`, param formatters, and the `VerifyErrorMessages` compile-time coverage check.
- `typedintl/forms`: `formatError`, `applyApiErrors` (TanStack Form), `applyApiErrorsRHF`, `typedResolver`, Zod and Zod Mini error maps, Valibot and Standard Schema issue mapping, and `formatConformErrors`.
- ICU: `icuSyntax` and `createICUSyntax` with named styles; the i18next syntax types plural base keys (`t("item", { count })`).
- CLI: per-command `--help`, `--allow-empty`, a JSON config file (`typedintl.config.json` or `.typedintlrc.json`), SARIF output for code scanning, and `export` / `import` for PO, XLIFF and JSON.
- GitHub Action: new `cli-version` input pinning the `@typedintl/cli` version used by the `npx` fallback.
- User documentation in the [wiki](https://github.com/Kentakoong/typedintl/wiki).
- **`Register` augmentation:** `declare module "typedintl" { interface Register { intl: typeof intl } }` types the unbound React `useTranslations`, `T`, `useLocale` and `useOnLocaleChange`, Next's `GetTranslationsFn`, and the `createErrorResolver` / `tiError` defaults against that instance (catalog, locales and syntax). Without the augmentation they keep accepting any key and locale. Helper types `RegisteredCatalog`, `RegisteredLocale` and `RegisteredSyntax` are exported.
- Extra or misspelled params report `not assignable to type '"[typedintl] unknown param — not used by this message"'` (exported as `UnknownParam`) instead of `not assignable to type 'never'`.

### Fixes

- **Security: open redirect.** Localized URL building collapses leading slashes and backslashes and strips control characters, so `//evil.com`, `/\evil.com` and `/\t/evil.com` cannot become protocol-relative URLs. Canonical and sitemap URLs that would leave the configured origin fall back to the origin root.
- **Security: Action injection.** The GitHub Action passes every input through environment variables and quotes every expansion, so pull request titles and branch names are never interpreted by the shell.
- **Security: ReDoS.** Rich-text scanning, RFC 9457 `type` URI parsing and `Accept-Language` parsing run in linear time and bound their work (`type` over 2048 characters is ignored; `Accept-Language` is capped at 4096 characters and 32 entries).
- **Security: PO CR injection.** PO export escapes `\r`, `\n`, `\t`, quotes and backslashes, so a carriage return in a message cannot start a new PO entry.
- Prototype-pollution guards on catalog merges, loaded namespaces, field paths and error payloads.
- **Own `constructor` / `prototype` keys are readable:** lookups use own-property checks only, so a catalog (or params object) with an own `constructor` or `prototype` key can be read with `t("constructor")`; inherited members such as `t("toString")` or `t("constructor.name")` still miss. `__proto__` is never read, and merges, namespace loads and other writes still drop all three keys.
- `createErrorResolver` fires the instance's `onMissing` once, for the most specific candidate key, when no candidate matches a code (it fired 0 times because candidates are probed with `has()`).
- The `Intl` formatter identity cache and the fallback-chain memo are bounded, so arbitrary locale strings cannot grow memory without limit.

### Performance

- `typedintl/server` entry: about 14.7 KB to about 3.4 KB gzipped.
- `Intl` formatter cache hit: 369 ns to 19 ns.
- `detectLocale`: 19.5 µs to 0.6 µs.
- Loading 80 namespaces: 37 ms to 2.9 ms (copy-on-write merging).
- ICU `t()`: 977 ns to 211 ns.

### Packaging

- `@typedintl/shared` is private and bundled into `typedintl` and `@typedintl/cli`; it is no longer a runtime dependency of either.
- Dependencies removed: `@formatjs/intl-localematcher` (replaced by an in-house matcher), and `es-toolkit` and `quick-lru` (from the internal shared package). Remaining runtime dependencies of `typedintl`: `@formatjs/icu-messageformat-parser`, `cookie` and `dset`.
- Peer dependency ranges tightened to `react ^18 || ^19`, `next ^14 || ^15 || ^16` and `zod ^4`; all remain optional.
- Every export has an ESM `default` condition next to `import`; ESM only, Node 22.12 or newer.
- Tarballs no longer include sourcemaps.
