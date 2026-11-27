# Next.js (App Router)

`typedintl/providers/next` integrates typedintl with the App Router on Next.js 14, 15 and 16. `next` is an optional peer dependency and the package never imports it. You pass `next/link`, `usePathname` and `useRouter` in through an adapter, which keeps the same code working across Next versions.

## The server and client split

The package has two builds behind one import path, selected by the `react-server` export condition:

| Graph                                                         | Resolves to  | What it does                                                                                                                                                   |
| ------------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server Components (`react-server`)                            | server build | No long-lived instance. The request locale lives in a per-request `React.cache` scope. `getTranslations()` builds locale-pinned instances. Client hooks throw. |
| Everything else (client components, SSR of client components) | client build | One client instance driven by `<IntlProvider>` and real hooks.                                                                                                 |

Both builds export `createNextIntl` (also available as `createNextServerIntl` and `createNextClientIntl`) and return the same shape, so you write one shared `i18n.ts` that works in both graphs.

## 1. Shared configuration

```tsx title="i18n.ts"
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { LocaleShape } from "typedintl";
import { createNextIntl } from "typedintl/providers/next";
import { icuSyntax } from "typedintl/syntax/icu";

const en = {
  home: { title: "Welcome, {name}", cart: "{count, plural, one {# item} other {# items}}" },
  nav: { about: "About" },
} as const;

const fr: LocaleShape<typeof en> = {
  home: { title: "Bienvenue, {name}", cart: "{count, plural, one {# article} other {# articles}}" },
  nav: { about: "À propos" },
};

export const {
  routes,
  getTranslations,
  getLocale,
  setRequestLocale,
  IntlProvider,
  useTranslations,
  useLocale,
  Link,
  usePathname: useLocalizedPathname,
  useRouter: useLocalizedRouter,
  getPathname,
} = createNextIntl({
  defaultLocale: "en",
  locales: { en, fr },
  syntax: icuSyntax,
  prefixMode: "as-needed", // "/about" for en, "/fr/about" for fr
  pathnames: { "/about": { en: "/about", fr: "/a-propos" } },
  navigation: { Link: NextLink, usePathname, useRouter },
  // Next.js 15+ with `experimental.rootParams`: read the locale without calling setRequestLocale().
  getRootParamLocale: () => import("next/root-params").then((rootParams) => rootParams.locale()),
});
```

`createNextIntl` takes every `createIntl` option (`defaultLocale`, `locales`, `syntax`, `load`, `fallbackLocale`, `onMissing`, `missing`) plus:

| Option               | Applies to | Purpose                                                                                       |
| -------------------- | ---------- | --------------------------------------------------------------------------------------------- |
| `prefixMode`         | both       | `"as-needed"` (default; no prefix for the default locale), `"always"` or `"never"`.           |
| `pathnames`          | both       | Localized pathnames per canonical route. Dynamic segments are `[id]`, `[...rest]` or `:id`.   |
| `routes`             | both       | A prebuilt `defineLocalizedRoutes()` result, instead of `prefixMode` and `pathnames`.         |
| `navigation`         | both       | `{ Link, usePathname, useRouter, getLocale, onLocaleChange }` from Next.                      |
| `getRootParamLocale` | server     | Reads the locale from Next 15+ `next/root-params`. Import it lazily so Next 14 keeps working. |
| `resolveLocale`      | server     | Last-resort resolver (headers, cookies). Consulted after `getRootParamLocale`.                |

Because the client build ships the catalogs of every locale you pass in `locales`, use `load` with `locales: { en, fr: undefined }` if bundle size matters (see [Getting started](getting-started.md#load-catalogs-lazily)).

## 2. Middleware

Detect the locale and make the URL match your route layout. `detectLocaleDetails` reports where the locale came from, so you can leave already-prefixed URLs alone, rewrite unprefixed default-locale URLs to the `[locale]` segment, and redirect other visitors to their prefixed URL. On Next 16 the file is named `proxy.ts` and the exported function `proxy`.

```ts title="middleware.ts"
import { NextResponse, type NextRequest } from "next/server";
import { applyVaryHeader, detectLocaleDetails } from "typedintl/server";
import { routes } from "./i18n";

export function middleware(request: NextRequest): NextResponse {
  const { locale, source } = detectLocaleDetails(request, {
    locales: routes.locales,
    defaultLocale: routes.defaultLocale,
  });
  const { pathname, search } = request.nextUrl;

  let response: NextResponse;
  if (source === "path") {
    response = NextResponse.next(); // "/fr/about" already names its locale
  } else if (locale === routes.defaultLocale) {
    response = NextResponse.rewrite(new URL(`/${locale}${pathname}${search}`, request.url));
  } else {
    response = NextResponse.redirect(
      new URL(`${routes.withLocale.unsafe(pathname, locale)}${search}`, request.url),
    );
  }
  // The response depends on Accept-Language and the locale cookie: tell caches.
  applyVaryHeader(response.headers);
  return response;
}

export const config = { matcher: ["/((?!api|_next|.*\\..*).*)"] };
```

Detection order is `preferred` (an explicit choice, such as account settings), then the first path segment, then the `locale` cookie, then `Accept-Language`, then `defaultLocale`. See [Server and SEO](server-and-seo.md) for the matcher's rules (it never crosses scripts: `zh-TW` does not fall back to `zh-Hans`).

`createLocaleMiddleware` is a Web-standard wrapper (`(request, next) => Promise<Response>`) for runtimes where you want `runWithLocale`, `Vary` and `Set-Cookie` handled for you, such as Hono, Cloudflare Workers or a custom Node server. In Next.js middleware, the explicit version above is clearer.

## 3. Layout: pin the locale and mount the client provider

`setRequestLocale` pins the locale for the current request so that every Server Component below can call `getTranslations()` without a `params` prop.

```tsx title="app/[locale]/layout.tsx"
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { routes, setRequestLocale } from "../../i18n";
import { Providers } from "./providers";

export function generateStaticParams() {
  return routes.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale: raw } = await params;
  const locale = routes.locales.find((candidate) => candidate === raw);
  if (locale === undefined) notFound();

  setRequestLocale(locale);
  return (
    <html lang={locale}>
      <body>
        <Providers locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
```

```tsx title="app/[locale]/providers.tsx"
"use client";

import type { ReactNode } from "react";
import { IntlProvider } from "../../i18n";

export function Providers({ locale, children }: { locale: "en" | "fr"; children: ReactNode }) {
  return <IntlProvider locale={locale}>{children}</IntlProvider>;
}
```

The `IntlProvider` exported by the server build is a passthrough `Fragment`, so client components need this small client-side wrapper to receive the provider. Pass `now` (for example the request time) to make `useNow()` hydration-safe.

### What `setRequestLocale` does

- **Server Components:** stores the locale in a `React.cache` scope for the current request. It is safe under concurrent requests because it never writes to module-level state.
- **Outside a request scope** (route handlers, Server Actions, scripts) it **throws** `setRequestLocale() called outside a React Server Component request scope; wrap the handler with runWithLocale()`. Use `runWithLocale(locale, fn)` from `typedintl/server` there instead.
- **Inside `runWithLocale`:** calling `setRequestLocale` with the same locale is a no-op. A different locale throws a conflict error, because two sources of truth would disagree.
- **Client build:** `setRequestLocale(locale)` switches the client instance's locale.

### How the request locale is resolved

On the server, `getLocale()` and `getTranslations()` use the first supported value from:

1. `setRequestLocale()`
2. `runWithLocale()` (`getRequestLocale()`)
3. `getRootParamLocale()`
4. `resolveLocale()`
5. `defaultLocale`

Values that are not keys of `locales` are skipped.

## 4. Server Components

```tsx title="app/[locale]/page.tsx"
import { getTranslations, Link } from "../../i18n";
import { Counter } from "./counter";

export default async function Home() {
  const t = await getTranslations("home"); // scoped to "home" and typed against the catalog
  return (
    <main>
      <h1>{t("title", { name: "Ada" })}</h1>
      <p>{t("cart", { count: 3 })}</p>
      <Link href="/about">About</Link>
      <Counter />
    </main>
  );
}
```

`getTranslations` accepts `()`, `(namespace)`, `({ locale })` and `({ locale, namespace })`. It works in Server Components, `generateMetadata` and `"use cache"` functions. Pass `locale` explicitly inside `"use cache"` so the cache key includes it. A `locale` that is not configured throws a `RangeError` (`[typedintl] getTranslations(): unsupported locale …`), on the client and the server alike; omit it (or pass an empty string) to use the active locale.

An explicit `locale` that is not in `locales`:

- **server build:** is ignored and the request locale is used;
- **client build:** throws a `RangeError` listing the supported locales.

## 5. Client Components

```tsx title="app/[locale]/counter.tsx"
"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "../../i18n";

export function Counter() {
  const t = useTranslations("home");
  const [locale, setLocale] = useLocale();
  const [count, setCount] = useState(1);
  return (
    <div>
      <button onClick={() => setCount(count + 1)}>{t("cart", { count })}</button>
      <button onClick={() => void setLocale(locale === "en" ? "fr" : "en")}>{locale}</button>
    </div>
  );
}
```

`useTranslations` and `useLocale` are client-only. Calling them from a Server Component throws `useTranslations() is client-only and cannot be called in a React Server Component`. Use `getTranslations` there.

## 6. Metadata and SEO

```tsx title="app/[locale]/about/page.tsx"
import type { Metadata } from "next";
import { getSeoMetadata } from "typedintl/seo";
import { getLocale, getTranslations, routes } from "../../../i18n";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = await getTranslations("nav");
  const seo = getSeoMetadata({ origin: "https://example.com", locale, pathname: "/about", routes });
  return {
    title: t("about"),
    alternates: { canonical: seo.canonical, languages: seo.languages },
    openGraph: { locale: seo.openGraph.locale, alternateLocale: seo.openGraph.alternateLocale },
  };
}

export default async function About() {
  const t = await getTranslations("nav");
  return <h1>{t("about")}</h1>;
}
```

## Localized `Link` and navigation

`createNextIntl` returns navigation helpers bound to your route table:

| Export                                  | Where  | Behavior                                                                                                                                                                               |
| --------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Link`                                  | both   | Localizes `href` for the active locale (server: the request locale, client: the nearest provider's locale). Pass `locale` to link to another locale and `params` for dynamic segments. |
| `getPathname({ href, locale, params })` | both   | The localized pathname without rendering, for `redirect()`.                                                                                                                            |
| `usePathname()`                         | client | The current pathname with the locale prefix removed. Throws on the server.                                                                                                             |
| `useRouter()`                           | client | `push`, `replace`, `prefetch`, `back`, `forward`, `refresh` with locale-aware hrefs. Pass `{ locale }` to switch locale while navigating. Throws on the server.                        |

```tsx title="app/[locale]/nav.tsx"
"use client";

import { Link, useLocalizedPathname, useLocalizedRouter } from "../../i18n";

export function Nav() {
  const pathname = useLocalizedPathname(); // "/about" even on "/fr/a-propos"
  const router = useLocalizedRouter();
  return (
    <nav>
      <Link href="/about">About</Link>
      <Link href="/about" locale="fr">
        Français
      </Link>
      <Link href="/users/[id]" params={{ id: "42" }}>
        Profile
      </Link>
      <button onClick={() => router.push(pathname, { locale: "fr" })}>FR</button>
    </nav>
  );
}
```

Link rules:

- Internal pathnames are localized. Absolute URLs, protocol-relative URLs, `#hash` and `?query`-only hrefs pass through unchanged.
- **Schemes other than `http`, `https`, `mailto` and `tel` are dropped.** A `javascript:` or `data:` href renders the anchor without an `href` (with a dev-mode warning) and `router.push` ignores it.
- The server `Link` defaults to the request locale, not the default locale.
- A dynamic segment with no value in `params` throws. Pass `params`, or use a concrete pathname.
- `prefetch`, `replace`, `scroll` and `shallow` are forwarded to the adapter `Link`.

## Route handlers and Server Actions

There is no React request scope in route handlers, so detect the locale yourself and run the work inside `runWithLocale`:

```ts title="app/api/greet/route.ts"
import { detectLocale, runWithLocale } from "typedintl/server";
import { getTranslations, routes } from "../../../i18n";

export function GET(request: Request): Promise<Response> {
  const locale = detectLocale(request, {
    locales: routes.locales,
    defaultLocale: routes.defaultLocale,
  });
  return runWithLocale(locale, async () => {
    const t = await getTranslations("home");
    return Response.json({ message: t("title", { name: "Ada" }) });
  });
}
```

## Root params (Next.js 15+)

If you enable `experimental.rootParams` and name your dynamic segment `[locale]`, set `getRootParamLocale` as in the example above. Server Components then resolve the locale without `setRequestLocale()`. Import `next/root-params` lazily, as shown, so that applications on Next 14 (where the module does not exist) keep working.
