# Next.js App Router

A complete, working setup for the App Router on Next.js 16 (14 and 15 work the same way): a `[locale]` segment, localized and typed routes, locale detection with a cookie, static rendering, SEO metadata, and Server and Client Components that share one catalog.

The code below is copied from [`examples/nextjs-app-router`](../../examples/nextjs-app-router), which is the source of truth: it is type-checked, passes `typedintl check` and is built in CI. Clone the repository and run it with `pnpm --filter @typedintl-examples/nextjs-app-router dev`.

## Prerequisites

- Next.js 14, 15 or 16 with the App Router, React 18 or 19, TypeScript 5 or newer.
- `pnpm add typedintl` and `pnpm add -D @typedintl/cli`.

## File layout

```text
src/
  proxy.ts                 locale detection, redirects and rewrites (Next 16; `middleware.ts` before)
  i18n/
    index.ts               the ONE module that creates the instance (server and client)
    catalogs.ts            composes the namespaces of each locale
    locales/<locale>/<namespace>.ts
  app/
    [locale]/layout.tsx    <html lang dir>, generateStaticParams, setRequestLocale
    [locale]/providers.tsx client wrapper around <IntlProvider>
    [locale]/page.tsx, checkout/page.tsx, products/[id]/page.tsx
    api/greet/route.ts     route handler with runWithLocale
  components/              Client Components using useTranslations
typedintl.config.json      catalog and source globs for `typedintl check`
```

**Why `.ts` catalogs, one file per namespace.** TypeScript infers keys and ICU parameters from `as const` objects, which JSON imports cannot give you. One file per feature (`common`, `home`, `checkout`, `product`) keeps diffs small and lets the CLI derive the namespace from the path. `common` holds what every page shares, the other files belong to one feature each.

## 1. Write the catalogs

The default locale is the source of truth. Other locales are annotated with `LocaleShape<typeof en>`, so a missing or extra key is a compile error. Nesting is free up to 8 levels (`checkout.payment.card.errors.expired` is 5 deep).

```ts title="src/i18n/locales/en/checkout.ts"
// Nested keys stay readable up to the type-level depth limit of 8 segments:
// `checkout.payment.card.errors.expired` is 5 deep.
export const checkout = {
  title: "Checkout",
  summary: {
    items: "{count, plural, one {# item} other {# items}} in your cart",
    total: "Total: {amount, number}",
  },
  payment: {
    title: "Payment",
    card: {
      label: "Card number",
      submit: "Pay now",
      errors: {
        required: "Enter your card number.",
        expired: "This card expired {days, plural, one {# day} other {# days}} ago.",
      },
    },
  },
} as const;
```

```ts title="src/i18n/locales/de/checkout.ts"
import type { LocaleShape } from "typedintl";
import type { checkout as enCheckout } from "../en/checkout";

export const checkout: LocaleShape<typeof enCheckout> = {
  title: "Kasse",
  summary: {
    items: "{count, plural, one {# Artikel} other {# Artikel}} im Warenkorb",
    total: "Summe: {amount, number}",
  },
  payment: {
    title: "Zahlung",
    card: {
      label: "Kartennummer",
      submit: "Jetzt bezahlen",
      errors: {
        required: "Gib deine Kartennummer ein.",
        expired: "Diese Karte ist vor {days, plural, one {# Tag} other {# Tagen}} abgelaufen.",
      },
    },
  },
};
```

```ts title="src/i18n/catalogs.ts"
import type { LocaleShape } from "typedintl";
import { checkout as deCheckout } from "./locales/de/checkout";
import { common as deCommon } from "./locales/de/common";
import { home as deHome } from "./locales/de/home";
import { product as deProduct } from "./locales/de/product";
import { checkout as enCheckout } from "./locales/en/checkout";
import { common as enCommon } from "./locales/en/common";
import { home as enHome } from "./locales/en/home";
import { product as enProduct } from "./locales/en/product";

/** One catalog per locale: shared namespace (`common`) plus one per feature. */
export const en = {
  common: enCommon,
  home: enHome,
  checkout: enCheckout,
  product: enProduct,
} as const;

/** Checked against the default locale: a missing or extra key anywhere is a compile error. */
export const de = {
  common: deCommon,
  home: deHome,
  checkout: deCheckout,
  product: deProduct,
} satisfies LocaleShape<typeof en>;
```

`satisfies LocaleShape<typeof en>` on the composed `de` object checks the whole locale in one place.

## 2. Create the instance once

```ts title="src/i18n/index.ts"
import NextLink from "next/link";
import { createNextIntl } from "typedintl/providers/next";
import { icuSyntax } from "typedintl/syntax/icu";
import { de, en } from "./catalogs";

/**
 * The single place that creates the instance. The same module is imported by Server Components
 * (it resolves to the server build through the `react-server` export condition) and by Client
 * Components (client build), and both return the same shape.
 */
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
  getPathname,
} = createNextIntl({
  defaultLocale: "en",
  locales: { en, de },
  syntax: icuSyntax,
  // "always": every URL names its locale (`/en/checkout`, `/de/kasse`). There is no unprefixed
  // default-locale URL for a cookie to fight with, and every page has one canonical URL.
  prefixMode: "always",
  // Typed routes: only these keys are accepted by `Link`, `getPathname` and `getSeoMetadata`.
  pathnames: {
    "/": "/",
    "/checkout": { en: "/checkout", de: "/kasse" },
    "/products/[id]": { en: "/products/[id]", de: "/produkte/[id]" },
  },
  navigation: { Link: NextLink },
});

export type Locale = (typeof routes.locales)[number];

export const SITE_ORIGIN = process.env["NEXT_PUBLIC_SITE_ORIGIN"] ?? "http://localhost:3000";
```

Both Server and Client Components import this module. The package resolves `typedintl/providers/next` to a server build in the `react-server` graph and to a client build everywhere else, and both return the same shape.

`prefixMode: "always"` gives every page exactly one URL per locale (`/en/checkout`, `/de/kasse`). With `"as-needed"` the unprefixed URL belongs to the default locale, and a stored cookie then fights with the visitor trying to go back to it. Pick `"as-needed"` only if you want the default locale to own `/`.

`pathnames` is the typed route table: `getSeoMetadata`, `routes.withLocale` and `getPathname` only accept its keys and require the params of dynamic segments. `Link` takes a plain string for `href`, so keep your links to keys of this table.

## 3. Detect the locale in the proxy

```ts title="src/proxy.ts"
import { NextResponse, type NextRequest } from "next/server";
import { applyVaryHeader, detectLocaleDetails } from "typedintl/server";
import { routes } from "./i18n";

const ONE_YEAR = 31_536_000;

/**
 * Next.js 16 calls this file `proxy.ts` (it was `middleware.ts` before; the body is the same).
 *
 * 1. A URL that names a locale (`/de/kasse`) is rewritten to the internal `[locale]` route
 *    (`/de/checkout`) and the locale is remembered in a cookie.
 * 2. The internal slug under a locale (`/de/checkout`) is redirected (308) to its public URL.
 * 3. Any other URL (`/`, `/checkout`) is redirected to the canonical URL for the detected
 *    locale: `locale` cookie, then Accept-Language, then the default.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const match = routes.match(pathname);

  let response: NextResponse;
  if (match === null) {
    const { locale } = detectLocaleDetails(request, {
      locales: routes.locales,
      defaultLocale: routes.defaultLocale,
    });
    const target = routes.withLocale.unsafe(pathname, locale);
    response =
      target === pathname
        ? NextResponse.next() // already canonical but not a known route: let Next render the 404
        : NextResponse.redirect(new URL(`${target}${search}`, request.url));
  } else {
    const localized = routes.withLocale.unsafe(match.pathname, match.locale);
    if (localized !== pathname) {
      // The internal slug under a locale (`/de/checkout`) is not the public URL (`/de/kasse`):
      // redirect so the page has one canonical URL. `/de/kasse` is already localized: no loop.
      response = NextResponse.redirect(new URL(`${localized}${search}`, request.url), 308);
    } else {
      response = NextResponse.rewrite(
        new URL(`/${match.locale}${match.pathname}${search}`, request.url),
      );
      response.cookies.set("locale", match.locale, {
        path: "/",
        maxAge: ONE_YEAR,
        sameSite: "lax",
      });
    }
  }

  // The response depends on Accept-Language and the locale cookie: tell shared caches.
  applyVaryHeader(response.headers);
  return response;
}

export const config = {
  // Everything except API routes, Next internals and files with an extension.
  matcher: ["/((?!api|_next|.*\\..*).*)"],
};
```

- A URL that names its locale is rewritten to the internal route. `/de/kasse` becomes `/de/checkout`, because there is no `app/[locale]/kasse` folder. Passing such a URL through with `NextResponse.next()` would 404.
- The internal slug under a locale (`/de/checkout`) is redirected with a 308 to its public URL (`/de/kasse`), so a page has one canonical URL. `/de/kasse` is already public, so it is rewritten and there is no loop.
- Any other URL is redirected to the canonical URL for the detected locale: `/checkout` with `Accept-Language: de` becomes `/de/kasse`, and a visitor with a `locale=de` cookie who opens `/` lands on `/de`.
- `applyVaryHeader` adds `Vary: Accept-Language, Cookie`, so shared caches never serve one visitor's language to another.

The detection order is the first path segment, then the `locale` cookie, then `Accept-Language`, then `defaultLocale`.

## 4. Layout and provider

```tsx title="src/app/[locale]/layout.tsx"
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { getLocaleInfo } from "typedintl/seo";
import { LocaleSwitcher } from "../../components/locale-switcher";
import { Link, getTranslations, routes, setRequestLocale } from "../../i18n";
import { Providers } from "./providers";

// Pre-render every locale at build time. Combined with `setRequestLocale` below, pages
// stay static: nothing reads headers or cookies.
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
  // `params.locale` is an arbitrary string: narrow it to a configured locale.
  const locale = routes.locales.find((candidate) => candidate === raw);
  if (locale === undefined) notFound();

  // Pin the locale for this request so every Server Component below can call
  // `getTranslations()` without a `params` prop.
  setRequestLocale(locale);
  const t = await getTranslations("common");
  const { lang, dir } = getLocaleInfo(locale);

  return (
    <html lang={lang} dir={dir}>
      <body>
        <Providers locale={locale}>
          <header>
            <strong>{t("appName")}</strong>
            <nav>
              <Link href="/">{t("nav.home")}</Link>
              <Link href="/checkout">{t("nav.checkout")}</Link>
              <Link href="/products/[id]" params={{ id: "42" }}>
                {t("nav.product")}
              </Link>
            </nav>
            <LocaleSwitcher />
          </header>
          <main>{children}</main>
        </Providers>
      </body>
    </html>
  );
}
```

```tsx title="src/app/[locale]/providers.tsx"
"use client";

import type { ReactNode } from "react";
import { IntlProvider, type Locale } from "../../i18n";

/**
 * The server build of `IntlProvider` is a passthrough, so Client Components get their provider
 * from this thin client wrapper. `locale` comes from the URL, so server and client agree and
 * hydration produces the same text.
 */
export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <IntlProvider locale={locale}>{children}</IntlProvider>;
}
```

`setRequestLocale(locale)` pins the locale for the request, so Server Components can call `getTranslations()` without a `params` prop and the pages stay statically rendered. Call it in the layout and in every page (layouts and pages render independently). The server `IntlProvider` is a passthrough, which is why Client Components get theirs from a small client wrapper.

## 5. Server Components and rich text

```tsx title="src/app/[locale]/page.tsx"
import type { Metadata } from "next";
import { getSeoMetadata } from "typedintl/seo";
import { Inbox } from "../../components/inbox";
import { SITE_ORIGIN, getLocale, getTranslations, routes, setRequestLocale } from "../../i18n";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = routes.locales.find((candidate) => candidate === raw) ?? routes.defaultLocale;
  setRequestLocale(locale);
  const t = await getTranslations("home");
  const seo = getSeoMetadata({ origin: SITE_ORIGIN, locale, pathname: "/", routes });
  return {
    title: t("title", { name: "Ada" }),
    description: t("subtitle"),
    // canonical + hreflang (`alternates.languages`, including `x-default`).
    alternates: { canonical: seo.canonical, languages: seo.languages },
    openGraph: { locale: seo.openGraph.locale, alternateLocale: seo.openGraph.alternateLocale },
  };
}

export default async function HomePage({ params }: Props) {
  const { locale: raw } = await params;
  setRequestLocale(routes.locales.find((candidate) => candidate === raw) ?? routes.defaultLocale);
  const t = await getTranslations("home");
  const locale = await getLocale();
  return (
    <>
      <h1>{t("title", { name: "Ada" })}</h1>
      <p>{t("subtitle")}</p>
      {/* Rich text: each ICU tag needs a renderer, and the result is a ReactNode. */}
      <p>
        {t("terms", {
          link: (children) => (
            <a href={`/${locale}`} rel="noreferrer">
              {children}
            </a>
          ),
        })}
      </p>
      <Inbox />
    </>
  );
}
```

`getTranslations("home")` returns a `t` scoped to `home`, typed against the default catalog: a wrong key, a missing parameter or an unknown parameter is a type error. ICU plurals and rich-text tags work as on the client: each tag needs a renderer, and the result is a `ReactNode`.

## 6. Client Components

```tsx title="src/components/inbox.tsx"
"use client";

import { useState } from "react";
import { useTranslations } from "../i18n";

/** A Client Component: `useTranslations` is typed against the default catalog, scoped to "home". */
export function Inbox() {
  const t = useTranslations("home");
  const [count, setCount] = useState(1);
  return (
    <section>
      <p>{t("inbox", { count })}</p>
      <button type="button" onClick={() => setCount((value) => value + 1)}>
        {t("actions.add")}
      </button>
      <button type="button" onClick={() => setCount(0)}>
        {t("actions.clear")}
      </button>
    </section>
  );
}
```

```tsx title="src/components/locale-switcher.tsx"
"use client";

import { Link, routes, useLocale, useLocalizedPathname, useTranslations } from "../i18n";

/**
 * `usePathname()` returns the pathname without the locale prefix, and `Link` localizes it again
 * for the target locale (so `/de/kasse` becomes `/en/checkout`).
 */
export function LocaleSwitcher() {
  const t = useTranslations("common");
  const [current] = useLocale();
  const pathname = useLocalizedPathname();
  return (
    <nav aria-label={t("language.label")}>
      {routes.locales.map((locale) => (
        <Link
          key={locale}
          href={pathname}
          locale={locale}
          hrefLang={locale}
          aria-current={locale === current ? "true" : undefined}
        >
          {t(`language.${locale}`)}
        </Link>
      ))}
    </nav>
  );
}
```

`useLocalizedPathname()` returns the pathname without the locale prefix, and `Link` localizes it again for the target locale, so `/de/kasse` links to `/en/checkout`.

## 7. SEO

`getSeoMetadata` returns the canonical URL, the `hreflang` alternates (with `x-default`) and the OpenGraph locales for a typed route. Map them to Next's `alternates` in `generateMetadata`:

```tsx title="src/app/[locale]/products/[id]/page.tsx"
import type { Metadata } from "next";
import { getSeoMetadata } from "typedintl/seo";
import { SITE_ORIGIN, getTranslations, routes, setRequestLocale } from "../../../../i18n";

type Props = { params: Promise<{ locale: string; id: string }> };

const toLocale = (raw: string) =>
  routes.locales.find((candidate) => candidate === raw) ?? routes.defaultLocale;

// Dynamic route + `generateStaticParams`: Next merges this with the layout's locale params.
export function generateStaticParams() {
  return ["42", "43"].map((id) => ({ id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  setRequestLocale(locale);
  const t = await getTranslations("product");
  const seo = getSeoMetadata({
    origin: SITE_ORIGIN,
    locale,
    pathname: "/products/[id]",
    params: { id }, // required by the route key, checked by TypeScript
    routes,
  });
  return {
    title: t("title", { id }),
    alternates: { canonical: seo.canonical, languages: seo.languages },
  };
}

export default async function ProductPage({ params }: Props) {
  const { locale, id } = await params;
  setRequestLocale(toLocale(locale));
  const t = await getTranslations("product");
  return (
    <>
      <h1>{t("title", { id })}</h1>
      <p>{t("description")}</p>
    </>
  );
}
```

Set `NEXT_PUBLIC_SITE_ORIGIN` to your production origin. Use `routes` with `getSitemapEntries` from `typedintl/seo` in `app/sitemap.ts` to publish the same alternates in the sitemap.

## 8. Route handlers

```ts title="src/app/api/greet/route.ts"
import { detectLocale, runWithLocale } from "typedintl/server";
import { getTranslations, routes } from "../../../i18n";

/**
 * Route handlers have no React request scope, so detect the locale yourself and run the work
 * inside `runWithLocale`.
 */
export function GET(request: Request): Promise<Response> {
  const locale = detectLocale(request, {
    locales: routes.locales,
    defaultLocale: routes.defaultLocale,
  });
  return runWithLocale(locale, async () => {
    const t = await getTranslations("home");
    return Response.json(
      { locale, message: t("title", { name: "Ada" }) },
      { headers: { Vary: "Accept-Language, Cookie" } },
    );
  });
}
```

Route handlers have no React request scope, so detect the locale yourself and run the work in `runWithLocale`.

## Without locale-prefixed routing

The example puts the locale in the URL (`/de/kasse`). If you would rather keep one URL per page and remember the locale in a cookie, drop the `[locale]` segment and use `prefixMode: "never"`. Nothing else in the library changes: `Link` renders plain hrefs, and `getLocale()` and `getTranslations()` resolve the request locale from `resolveLocale()` instead of from `params`.

The proxy detects the locale (cookie, then `Accept-Language`, then the default) and hands it to the server through a request header. The shared instance reads that header, so keep `next/headers` behind a dynamic `import()`: a static import, or `typedintl/server`, would drag server-only code into the client bundle.

```ts title="src/i18n/index.no-prefix.ts"
import NextLink from "next/link";
import { createNextIntl } from "typedintl/providers/next";
import { icuSyntax } from "typedintl/syntax/icu";
import { de, en } from "./catalogs";

export const { getTranslations, getLocale, IntlProvider, useLocale, useRouter } = createNextIntl({
  defaultLocale: "en",
  locales: { en, de },
  syntax: icuSyntax,
  prefixMode: "never",
  navigation: { Link: NextLink },
  // Server only (ignored by the client entry). Unsupported values fall back to `defaultLocale`.
  resolveLocale: async () => {
    const { headers } = await import("next/headers");
    return (await headers()).get("x-locale") ?? undefined;
  },
});

export type Locale = Awaited<ReturnType<typeof getLocale>>;
```

```ts title="src/proxy.no-prefix.ts"
import { NextResponse, type NextRequest } from "next/server";
import { applyVaryHeader, detectLocale } from "typedintl/server";

export function proxy(request: NextRequest): NextResponse {
  const locale = detectLocale(request, {
    locales: ["en", "de"],
    defaultLocale: "en",
    ignorePath: true, // there is no locale segment in the URL
  });
  const headers = new Headers(request.headers);
  headers.set("x-locale", locale);
  const response = NextResponse.next({ request: { headers } });
  applyVaryHeader(response.headers);
  return response;
}

export const config = { matcher: ["/((?!api|_next|.*\\..*).*)"] };
```

The root layout reads the locale and passes it to the client provider, so the server and the client render the same text:

```tsx title="src/app/layout.no-prefix.tsx"
import type { ReactNode } from "react";
import { getLocaleInfo } from "typedintl/seo";
import { Providers } from "../components/providers.no-prefix";
import { getLocale } from "../i18n/index.no-prefix";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const { lang, dir } = getLocaleInfo(locale);
  return (
    <html lang={lang} dir={dir}>
      <body>
        <Providers locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
```

```tsx title="src/components/providers.no-prefix.tsx"
"use client";

import type { ReactNode } from "react";
import { IntlProvider, type Locale } from "../i18n/index.no-prefix";

export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <IntlProvider locale={locale}>{children}</IntlProvider>;
}
```

A locale switcher writes the cookie, switches the client instance and refreshes the server tree:

```tsx title="src/components/locale-select.no-prefix.tsx"
"use client";

import { useLocale, useRouter, type Locale } from "../i18n/index.no-prefix";

export function LocaleSelect() {
  const [locale, setLocale] = useLocale();
  const router = useRouter();
  return (
    <select
      value={locale}
      onChange={async (event) => {
        const next: Locale = event.target.value === "de" ? "de" : "en";
        document.cookie = `locale=${next}; path=/; max-age=31536000; samesite=lax`;
        await setLocale(next);
        router.refresh();
      }}
    >
      <option value="en">English</option>
      <option value="de">Deutsch</option>
    </select>
  );
}
```

Trade-offs: reading `headers()` makes every page dynamic (no static rendering and no `setRequestLocale`), and there is one URL per page, so `getSeoMetadata` has no `hreflang` alternates to offer and search engines index only one language. Choose this for authenticated apps and dashboards; keep the prefixed layout for public, SEO-driven sites.

## Checks and CI

```json title="typedintl.config.json"
{
  "defaultLocale": "en",
  "locales": ["en", "de"],
  "syntax": "icu",
  "catalogs": ["src/i18n/locales/**/*.ts"],
  "include": ["src/**/*.{ts,tsx}"],
  "dynamicPrefixes": ["common.language."]
}
```

```json title="package.json (scripts)"
{
  "typecheck": "tsc --noEmit",
  "i18n:check": "typedintl check",
  "check": "pnpm typecheck && pnpm i18n:check"
}
```

`typedintl check` fails the build on a key used in code but missing from the default catalog, a missing translation, a placeholder mismatch between locales and a missing plural category. `dynamicPrefixes` covers the one dynamic key in the example (``t(`language.${locale}`)``). Run it in CI next to `next build`.

## SSR and hydration

- The locale always comes from the URL (`params.locale`), never from the browser, so the server and the client render the same text.
- Every locale's catalog is inline in the client bundle here, because the client instance needs the messages of the current locale on the first render. For large catalogs, keep each locale as a separate `load` chunk and make sure the chunk is loaded before hydration (see [Getting started](../guides/organizing-translations.md#lazy-loading-locales-and-namespaces)).
- Do not read `Date.now()` in a Client Component render. Pass `now` to `<IntlProvider>` so `useNow()` is the same on both sides.

## Testing

- Unit-test messages with `createTestIntl`, which records missing keys in `intl.missing` (see [Getting started](../getting-started.md#testing)).
- Test the proxy as a function: build a `NextRequest` with an `Accept-Language` header and assert on the redirect `Location` and the rewrite header.
- For a smoke test, start the app and request each locale: `curl -s -H "Accept-Language: de" localhost:3000/checkout -i` should answer `307` to `/de/kasse`, and `curl -s localhost:3000/de/kasse` should contain German text, including text rendered by Client Components.

## Common pitfalls

- **404 on a localized URL.** The proxy must rewrite `/de/kasse` to `/de/checkout`. If you do not use localized `pathnames`, a prefix-only proxy is enough.
- **Redirect loop.** A request that matches no route must not be redirected to itself. The proxy returns `NextResponse.next()` when the canonical URL equals the requested one.
- **A page that is suddenly dynamic.** Reading `headers()` or `cookies()` opts out of static rendering. Detection belongs in the proxy, and pages use `setRequestLocale`.
- **Unconfigured locale in `params`.** `params.locale` is any string. Narrow it with `routes.locales.find(...)` and call `notFound()`.
- **Calling a client hook on the server.** `useTranslations` and `useLocale` throw in Server Components. Use `getTranslations` there.
- **Typing deeper than 8 levels.** Keys below the eighth level are not typed. Flatten the catalog.
