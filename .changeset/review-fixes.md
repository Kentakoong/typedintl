---
"typedintl": minor
---

Correctness and safety fixes from the pre-release review.

### Behaviour changes

- `<IntlProvider locale>` (and the Next.js client `IntlProvider`) renders the controlled locale from the first render, including `renderToString`, Next.js server rendering and hydration. It renders a locale-pinned view of the instance until the instance itself has switched after mount, so the old locale is never rendered and there is no hydration mismatch. Rendering no longer leaves a shared server instance on the default locale while the HTML is in another.
- `useOnLocaleChange` follows the rendered locale (including a new controlled `locale`) and fires after the change is committed, instead of synchronously from the store notification.
- Locale-pinned instances (`getTranslations({ locale })` on server and client, `getTranslations()` per request) keep `defaultLocale` as the last fallback. A key missing in `fr` now returns the English text instead of the raw key.
- Wire params from API errors keep their types. `{ orderId: "1234567" }` renders as `1234567` instead of `1,234,567`. ICU `plural`, `selectordinal` and `number` arguments, and the `bytes`, `money` and `duration` formatters accept canonical numeric strings (`"3"`, `"-1.5"`). Padded, hex, exponent or blank strings no longer count as numbers in ICU plurals.
- Form helpers (`formatError`, `applyApiErrorsRHF`, `formatFieldError`, `typedResolver`, the Zod error maps) try `errors.<code>` before `<code>` for non-library codes, matching `createErrorResolver`. New options: `namespace` (default `"errors"`, `""` disables it) and `has` (pass `intl.has` to probe without `onMissing` noise).
- `getPathname()` (both Next.js entries) throws for unsafe schemes such as `javascript:` or `data:`, in any letter case.
- Localized routes reject explicit params containing `.` or `..` path segments, and read params as own properties only (a `[constructor]` segment no longer reads `Object.prototype`).
- Simple syntax keeps unclosed tags as literal text in their original position (`"x <br> y"` stays `"x <br> y"`).
- `t()` no longer throws when a syntax adapter fails while selecting a key (for example `i18nextSyntax` with a non-BCP 47 locale key such as `en_US`). It reports a `format-error` and tries the next locale.
- ICU `select`, `plural` and `selectordinal` without an `other` case are a type error (they always failed at runtime).
- Server-side client-API errors read `[typedintl] <name> is a client API; use it in a "use client" component`.
- Internal catalog maps no longer use plain objects keyed by locale, so locale strings like `constructor` or `__proto__` cannot reach the prototype in `has()` or `loadNamespace()`.

### Additions

- `createIntl({ locale })`: the initial active locale, when it differs from `defaultLocale`.
- Both `typedintl/providers/next` builds export the same names. The react-server build has throwing stubs for client-only APIs (`IntlProvider`, `IntlContext`, `T`, `useTranslations`, `useLocale`, `useNow`, `useOnLocaleChange`), and both builds export `createNextServerIntl` and `createNextClientIntl`.
- The client build of `typedintl/providers/next` uses `usePathname` / `useRouter` from `next/navigation` by default (falling back to `window` outside a Next.js router), so a shared `i18n.ts` needs no client-only imports. `navigation.usePathname` / `navigation.useRouter` remain optional overrides.
- `typedResolver` returns React Hook Form's `ResolverResult` shape, so `useForm({ resolver: typedResolver(schema) })` types `handleSubmit` values from the schema. `RHFSetErrorFn` and `RHFFieldError` accept RHF's real `setError` and root errors. New type `TypedResolverResult`.
- Aliases: `createI18nextSyntax`, `applyTanStackApiErrors`, `applyRHFApiErrors`, `typedIntlError`. `formatPath`, `toDotPath` and `toBracketPath` are exported from both `typedintl/forms` and `typedintl/errors`.

### Fixes

- With `Register` augmented, the unbound `useTranslations("checkout")` (and `useTranslations("checkout", promise)`) from `typedintl/providers/react` types `t` against that namespace. It used to fall back to the union of every namespace, which rejected or mistyped ICU params of nested messages.
- `createICURuntimeSyntax` explains an IR version mismatch: the compiled messages come from a different typedintl version, so install matching versions of `typedintl` and `@typedintl/cli` and re-run `typedintl compile`.
