# `typedintl/providers/next`

The Next.js integration: one `createNextIntl` call returns server translations, client hooks, a localized `Link`, router helpers and typed routes. It supports the App Router on Next.js 14, 15 and 16 and needs `react` and `next` as peer dependencies. Guide: [Next.js](../integrations/nextjs.md).

```tsx
import { createNextIntl } from "typedintl/providers/next";
```

## One import, two builds

`typedintl/providers/next` resolves to a **server build** under the `react-server` export condition (Server Components, `generateMetadata`, route handlers rendered by RSC) and to a **client build** everywhere else (Client Components, SSR of client components, the browser). Both builds export the same names and `createNextIntl` returns the same shape, so one shared `i18n.ts` works in both module graphs.

| API                                                                               | Server build (Server Components)           | Client build                   |
| --------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------ |
| `getTranslations`, `getLocale`                                                    | real, async                                | real, uses the client instance |
| `setRequestLocale`                                                                | pins the locale for the request            | switches the client instance   |
| `Link`, `getPathname`, `routes`                                                   | real                                       | real                           |
| `useTranslations`, `useLocale`, `useNow`, `useOnLocaleChange`, `T`, `IntlContext` | throw `[typedintl] <name> is a client API` | real                           |
| `IntlProvider`                                                                    | passthrough `Fragment`                     | real provider                  |
| `usePathname`, `useRouter`                                                        | throw (client only)                        | real                           |

Render the client `IntlProvider` from a `"use client"` wrapper module; the server build of it is a passthrough.

## `createNextIntl(i18n, options?)` / `createNextIntl(config)`

```typescript
function createNextIntl<TCatalog, TLocale, TSyntaxId, TPathnames>(
  i18n: NextI18nSource<TCatalog, TLocale, TSyntaxId>, // a defineI18n result
  options?: NextIntlOptions<TLocale, TPathnames>,
): NextIntlInstance<TCatalog, TLocale, TSyntaxId, TPathnames>;
function createNextIntl<TLocales, TDefaultLocale, TSyntax, TPathnames>(
  config: NextIntlConfig<TLocales, TDefaultLocale, TSyntax, TPathnames>,
): NextIntlInstance<...>;
```

Aliases with the same implementation: `createNextClientIntl` and `createNextServerIntl` (both builds export both names).

**From `defineI18n`** (recommended). Pass the result of [`defineI18n`](typedintl.md#definei18noptions) from `"typedintl"` or `"typedintl/providers/react"`: its catalogs, `load`, syntax, fallbacks, `onMissing` and `errors` binding are reused, so `typedintl.config.ts` stays the one source of locales. `options` takes the routing options from the table below (`prefixMode`, `pathnames`, `routes`, `navigation`, `getRootParamLocale`, `resolveLocale`).

```ts
import NextLink from "next/link";
import { defineI18n } from "typedintl";
import { createNextIntl } from "typedintl/providers/next";
import { icuSyntax } from "typedintl/syntax/icu";

const en = { home: { title: "Home" } } as const;
const de = { home: { title: "Start" } } as const;

export const i18n = defineI18n({
  config: { locales: ["en", "de"], syntax: "icu" },
  messages: en,
  load: { de },
  syntax: icuSyntax,
});
export const { getTranslations, Link, routes } = createNextIntl(i18n, {
  prefixMode: "always",
  navigation: { Link: NextLink },
});
```

**From a config.** The same options in one object, with the catalogs inline:

`NextIntlConfig` takes the [`createIntl` options](typedintl.md#createintloptions) except `locale` (`defaultLocale`, `locales`, `syntax`, `load`, `fallbackLocale`, `onMissing`, `missing`) plus:

| Option               | Type                                                        | Default       | Description                                                                                                                                                                                |
| -------------------- | ----------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `prefixMode`         | `"as-needed" \| "always" \| "never"`                        | `"as-needed"` | URL prefix strategy of the generated route table (see [`defineLocalizedRoutes`](seo.md#definelocalizedroutesconfig)).                                                                      |
| `pathnames`          | `Record<string, string \| Record<locale, string>>`          | none          | Localized pathnames of the generated route table. With them, `Link`, `getPathname` and `getSeoMetadata` only accept these keys.                                                            |
| `routes`             | `LocalizedRoutes`                                           | generated     | A prebuilt route table; when given, `prefixMode` and `pathnames` are not used.                                                                                                             |
| `navigation`         | `NextNavigationAdapter`                                     | none          | Next.js primitives: `Link` (pass `next/link`; defaults to a plain `<a>`), `usePathname`, `useRouter` (default to `next/navigation` in the client build), `getLocale` and `onLocaleChange`. |
| `getRootParamLocale` | `() => string \| undefined \| Promise<string \| undefined>` | none          | **Server only.** Read the locale from Next 15+ root params when `setRequestLocale()` was not called: `() => import("next/root-params").then((p) => p.locale())`. Keeps Next 14 working.    |
| `resolveLocale`      | `() => string \| undefined \| Promise<string \| undefined>` | none          | **Server only.** Last-resort resolver (headers or cookies), consulted after `getRootParamLocale`. Unsupported values fall back to `defaultLocale`.                                         |

**Server locale resolution** for `getLocale()` and `getTranslations()`: `setRequestLocale()`, then an enclosing `runWithLocale()` scope, then `getRootParamLocale()`, then `resolveLocale()`, then `defaultLocale`.

### The returned instance

| Member                                            | Description                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getTranslations(...)`                            | Async translations for Server Components, `generateMetadata` and `"use cache"` functions (see [below](#gettranslations)).                                                                                                                                                                       |
| `getLocale()`                                     | `() => Promise<TLocale>`: the request locale (server) or the client instance's locale (client).                                                                                                                                                                                                 |
| `setRequestLocale(locale)`                        | Server: pin the locale for the current request so `getTranslations()` needs no `params`; throws outside a Server Component request scope and for a conflicting `runWithLocale()` scope (use `runWithLocale` in route handlers and Server Actions). Client: switch the client instance's locale. |
| `IntlProvider`                                    | Client: `<IntlProvider>` bound to the client instance (props `intl?`, `locale?`, `now?`, `children`). Server: a passthrough.                                                                                                                                                                    |
| `useTranslations(namespace?, promise?)`           | Client-only typed hook (see [React](react.md#usetranslations)).                                                                                                                                                                                                                                 |
| `useLocale()`                                     | Client-only `[locale, setLocale]`.                                                                                                                                                                                                                                                              |
| `routes`                                          | The bound route table (`withLocale`, `withoutLocale`, `match`, `getAvailableLocales`, `locales`, ...). See [`typedintl/seo`](seo.md#localizedroutes).                                                                                                                                           |
| `Link`, `usePathname`, `useRouter`, `getPathname` | The [localized navigation](#localized-navigation).                                                                                                                                                                                                                                              |
| `getErrorClient({ locale? })`                     | Only when the `defineI18n` result has `errors: bindErrors(registry)`. Resolves to an [error client](errors.md) in the request locale (server) or the client instance's locale (client), or in `locale`, its catalog loaded. Use it in Server Components, route handlers and Server Actions.     |
| `useErrorClient()`                                | Only with an `errors` binding. Client-only: the error client of the nearest `IntlProvider`'s locale, recreated when the locale changes (throws on the server).                                                                                                                                  |

### `getTranslations`

```typescript
getTranslations(): Promise<t>;
getTranslations(namespace): Promise<t>;                      // scoped keys
getTranslations({ locale, namespace? }): Promise<t>;         // explicit locale
```

`t` is a `ReactTranslationFn` for that scope. An explicit `locale` does not change the request locale and must be one of `locales` (otherwise it throws `RangeError: getTranslations(): unsupported locale "x"`). Instances are cached per request and locale; with `load`, the locale catalog is loaded before returning.

```tsx
import { createNextIntl } from "typedintl/providers/next";

const en = { home: { title: "Home" } } as const;
const de = { home: { title: "Start" } };

export const { getTranslations, setRequestLocale } = createNextIntl({
  defaultLocale: "en",
  locales: { en, de },
});

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale === "de" ? "de" : "en", namespace: "home" });
  return { title: t("title") };
}

export default async function Page() {
  setRequestLocale("en");
  const t = await getTranslations("home");
  return <h1>{t("title")}</h1>;
}
```

## Localized navigation

`createNextIntl` builds these from `routes`; `createLocalizedNavigation(routesOrConfig, adapter?)` creates the same helpers directly from a `defineLocalizedRoutes` result (or its config) when you do not need the rest. The standalone `Link` export localizes without a route table.

### `Link`

Renders `adapter.Link` (usually `next/link`) with a localized `href`. All other anchor attributes pass through.

| Prop                                       | Type                     | Default                                        | Description                                                                                                                                                                                                                       |
| ------------------------------------------ | ------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `href`                                     | `string`                 | required                                       | An internal pathname (a route key such as `"/users/[id]"`) to localize, or an external, hash or query href passed through unchanged. Schemes other than http(s), mailto and tel (such as `javascript:`) render without an `href`. |
| `locale`                                   | `TLocale`                | the active (client) or request (server) locale | Target locale.                                                                                                                                                                                                                    |
| `params`                                   | `Record<string, string>` | none                                           | Values for dynamic segments such as `[id]`.                                                                                                                                                                                       |
| `routes`                                   | `LocalizedRouteHelpers`  | the bound table                                | Route table to localize with.                                                                                                                                                                                                     |
| `prefetch`, `replace`, `scroll`, `shallow` | as Next's `Link`         | none                                           | Forwarded to the adapter `Link`.                                                                                                                                                                                                  |

### Router and pathname

| Member                                   | Description                                                                                                                                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `usePathname()`                          | Client only: the current pathname **without** the locale prefix. Pair it with `Link` and `locale` to build a language switcher.                                                                          |
| `useRouter()`                            | Client only: `{ push, replace, prefetch, back, forward, refresh }`. `push`, `replace` and `prefetch` take `(href, { locale?, params?, scroll? })`; a different `locale` also switches the client locale. |
| `getPathname({ href, locale, params? })` | Localize `href` without rendering, for `redirect()` or metadata. External http(s), mailto and tel URLs pass through; other schemes (`javascript:`, `data:`) throw.                                       |

```tsx
import { redirect } from "next/navigation";
import { createNextIntl } from "typedintl/providers/next";

const en = { title: "Home" } as const;
const { getPathname } = createNextIntl({
  defaultLocale: "en",
  locales: { en, de: { title: "Start" } },
  prefixMode: "always",
  pathnames: { "/checkout": { en: "/checkout", de: "/kasse" } },
});

export function goToCheckout(): never {
  redirect(getPathname({ href: "/checkout", locale: "de" })); // "/de/kasse"
}
```

## `createProxy(i18n, options)`

From `typedintl/next`. Builds the Next.js `proxy.ts` (formerly `middleware.ts`) for localized routes:

1. A URL that names a locale (`/de/kasse`) is rewritten to the internal `[locale]` route (`/de/checkout`) and the locale is remembered in a cookie.
2. The internal slug under a locale (`/de/checkout`) is redirected (308) to its public URL.
3. Any other URL (`/`, `/checkout`) is redirected to the URL for the detected locale: the cookie, then `Accept-Language`, then the default.

Every response gets `Vary: Accept-Language, Cookie`.

```ts
// src/proxy.ts
import { createProxy } from "typedintl/next";
import { i18n, routes } from "./i18n";

export const proxy = createProxy(i18n, { routes });
export const config = { matcher: ["/((?!api|_next|.*\\..*).*)"] };
```

| Option   | Default    | Description                                                                      |
| -------- | ---------- | -------------------------------------------------------------------------------- |
| `routes` | required   | `routes` from `createNextIntl`, or `defineLocalizedRoutes(...)`.                 |
| `cookie` | `"locale"` | Cookie read during detection and written on localized URLs; `false` disables it. |
| `maxAge` | one year   | Cookie lifetime in seconds.                                                      |

`i18n` is anything with `locales` and `defaultLocale`: pass the `defineI18n()` result (the documented form). `createProxy(routes, { routes })` still works, since the route table has both.

The proxy takes any Fetch `Request` (`NextRequest` is one; its `nextUrl.pathname` is used when present, so a `basePath` is excluded) and returns a plain `Response` carrying the headers Next.js reads (`x-middleware-rewrite`, `x-middleware-next`, `Location`, `Set-Cookie`, `Vary`), the same ones `NextResponse` sets. `typedintl/next` imports nothing from `next/server`, at runtime or in its types.

## Also exported

`IntlProvider`, `useTranslations`, `useLocale`, `useNow`, `useOnLocaleChange`, `T` and `IntlContext` (the [React exports](react.md), real in the client build), the standalone `Link`, `createLocalizedNavigation`, and the types `NextIntlConfig`, `NextIntlInstance`, `GetTranslationsFn`, `LocalizedNavigation`, `LocalizedLinkProps`, `LocalizedRouter`, `LocalizedRouterNavigateOptions`, `NextNavigationAdapter` and `NextRouterLike`.

## Related

- [Next.js guide](../integrations/nextjs.md): a complete setup, plus [routing without a locale prefix](../integrations/nextjs.md#without-locale-prefixed-routing)
- [`typedintl/seo`](seo.md): routes, `hreflang` and sitemaps
- [`typedintl/server`](server.md): detection for the proxy
