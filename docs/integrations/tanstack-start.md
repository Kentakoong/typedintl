# TanStack Start

Server-side rendering with TanStack Start (React) and typedintl: the locale lives in the URL (`/$locale/...`), the server detects it for `/`, route loaders preload the catalogs, and the browser hydrates with exactly the messages the server rendered with.

The code below is copied from [`examples/tanstack-start`](../../examples/tanstack-start), which is the source of truth: it is type-checked, passes `typedintl check` and is built in CI. It uses `@tanstack/react-start` and `@tanstack/react-router` 1.x with Vite. Run it with `pnpm --filter @typedintl-examples/tanstack-start dev`.

## Prerequisites

- `@tanstack/react-start`, `@tanstack/react-router`, React 19, Vite, TypeScript.
- `pnpm add typedintl` and `pnpm add -D @typedintl/cli`.

## File layout

```text
src/
  start.ts                 request middleware: detectLocale + runWithLocale + Vary
  server-fns.ts            server function that reads the detected locale
  router.tsx               getRouter() (called per request on the server)
  i18n/
    catalogs.ts            default-locale catalog (inline), locales, toLocale()
    messages.ts            lazy loaders + loadMessages() / mergeMessages()
    index.ts               createAppIntl() and the typed hooks
    seo.ts                 localized route table and <head> tags
    locales/<locale>/<namespace>.ts
  routes/
    __root.tsx             <html lang dir>
    index.tsx              "/" -> redirect to the detected locale
    $locale/route.tsx      validates the locale, mounts <IntlProvider>
    $locale/index.tsx, $locale/checkout.tsx
```

**Why `.ts` catalogs, one file per namespace.** `as const` TypeScript gives typed keys and ICU parameters. One file per namespace maps to one dynamic import per locale and namespace, so a page only downloads the messages it uses.

## 1. Catalogs and loaders

The default locale (`en`) is bundled inline: it types every `t()` call. Other locales are separate chunks, loaded by route loaders and returned as plain data.

```ts title="src/i18n/catalogs.ts"
import { checkout as enCheckout } from "./locales/en/checkout";
import { common as enCommon } from "./locales/en/common";
import { home as enHome } from "./locales/en/home";

/** The default locale is bundled inline: its type types every `t()` call. */
export const en = { common: enCommon, home: enHome, checkout: enCheckout } as const;

export const locales = ["en", "de"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale = "en" satisfies Locale;

export function toLocale(value: string | undefined): Locale | undefined {
  return locales.find((locale) => locale === value);
}
```

```ts title="src/i18n/messages.ts"
import type { Locale } from "./catalogs";

type Messages = Record<string, Record<string, unknown>>;
export type Namespace = "common" | "home" | "checkout";

/**
 * One dynamic import per locale and namespace (one small chunk each). The default locale is
 * inline in the app, so it needs no loading.
 */
const loaders: Record<Exclude<Locale, "en">, Record<Namespace, () => Promise<Messages>>> = {
  de: {
    common: () => import("./locales/de/common"),
    home: () => import("./locales/de/home"),
    checkout: () => import("./locales/de/checkout"),
  },
};

/**
 * Plain, serializable catalogs for `locale`. Route loaders call this and return the result:
 * TanStack Start dehydrates loader data into the HTML, so the browser starts with exactly the
 * messages the server rendered with (no hydration mismatch, no second fetch).
 */
export async function loadMessages(
  locale: Locale,
  namespaces: readonly Namespace[],
): Promise<Messages> {
  if (locale === "en") return {};
  const modules = await Promise.all(namespaces.map((name) => loaders[locale][name]()));
  return modules.reduce<Messages>((all, module) => ({ ...all, ...module }), {});
}

/** Merge the `messages` that the loaders of all active routes returned. */
export function mergeMessages(loaderData: readonly unknown[]): Messages {
  const merged: Messages = {};
  for (const data of loaderData) {
    if (typeof data !== "object" || data === null || !("messages" in data)) continue;
    const { messages } = data;
    if (typeof messages === "object" && messages !== null) Object.assign(merged, messages);
  }
  return merged;
}
```

## 2. One instance per render, not per process

On the server, a module-level instance would be shared by concurrent requests. `createAppIntl` builds a fresh instance from plain data every time it is needed:

```ts title="src/i18n/index.ts"
import { createIntl } from "typedintl";
import { IntlProvider, createReactIntl } from "typedintl/providers/react";
import { icuSyntax } from "typedintl/syntax/icu";
import { defaultLocale, en, type Locale } from "./catalogs";

/**
 * Build an intl instance for ONE render tree.
 *
 * On the server a module-level instance would be shared by concurrent requests, so the
 * instance is created per render from plain data: `en` is inline, and `messages` holds the
 * namespaces of the active locale that the route loaders returned. Because the browser calls
 * this with the same arguments (the loader data is dehydrated into the HTML), both sides
 * render the same text.
 */
export function createAppIntl(locale: Locale, messages: Record<string, Record<string, unknown>>) {
  const intl = createIntl({
    defaultLocale,
    locales: { en, de: locale === "de" ? messages : undefined },
    syntax: icuSyntax,
  });
  // The catalog is inline, so this activates the locale synchronously.
  void intl.setLocale(locale);
  return intl;
}

export type AppIntl = ReturnType<typeof createAppIntl>;

/**
 * Hooks typed against the catalog. `createReactIntl` only reads the *type* of the instance
 * here: the hooks themselves read the per-request instance from the nearest `<IntlProvider>`.
 */
export const { useTranslations, useLocale } = createReactIntl(createAppIntl(defaultLocale, {}));

export { IntlProvider };
```

`createReactIntl` is used here only for the types of the hooks. The hooks read the instance from the nearest `<IntlProvider>`, which is the per-request one.

## 3. Detect the locale on the server

The request middleware runs for every server request (documents, server functions, server routes):

```ts title="src/start.ts"
import { createMiddleware, createStart } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { applyVaryHeader, detectLocale, runWithLocale } from "typedintl/server";
import { defaultLocale, locales } from "./i18n/catalogs";

/**
 * Runs for every server request (documents, server functions, server routes). It detects the
 * locale (path, then `locale` cookie, then Accept-Language) and keeps it available to all
 * async work below through `getRequestLocale()`.
 */
const localeMiddleware = createMiddleware().server(({ next, request }) => {
  const locale = detectLocale(request, { locales, defaultLocale });
  const headers = new Headers();
  applyVaryHeader(headers); // "Accept-Language, Cookie": caches must not mix languages
  setResponseHeader("Vary", headers.get("Vary") ?? "");
  return runWithLocale(locale, () => next());
});

export const startInstance = createStart(() => ({ requestMiddleware: [localeMiddleware] }));
```

A server function exposes the detected locale to routes:

```ts title="src/server-fns.ts"
import { createServerFn } from "@tanstack/react-start";
import { getRequestLocale } from "typedintl/server";
import { defaultLocale, locales } from "./i18n/catalogs";

/** The locale `localeMiddleware` detected for the current request. */
export const getDetectedLocale = createServerFn({ method: "GET" }).handler(
  () => getRequestLocale(locales) ?? defaultLocale,
);
```

`/` has no locale, so its route redirects to the detected one (`/de` for `Accept-Language: de` or a `locale=de` cookie):

```tsx title="src/routes/index.tsx"
import { createFileRoute, redirect } from "@tanstack/react-router";
import { getDetectedLocale } from "../server-fns";

// `/` has no locale: send the visitor to the locale the middleware detected.
export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const locale = await getDetectedLocale();
    throw redirect({ to: "/$locale", params: { locale } });
  },
});
```

## 4. The locale layout

```tsx title="src/routes/$locale/route.tsx"
import { Outlet, createFileRoute, notFound, useMatches } from "@tanstack/react-router";
import { useMemo } from "react";
import { LocaleSwitcher } from "../../components/locale-switcher";
import { Nav } from "../../components/nav";
import { IntlProvider, createAppIntl } from "../../i18n";
import { toLocale } from "../../i18n/catalogs";
import { loadMessages, mergeMessages } from "../../i18n/messages";

export const Route = createFileRoute("/$locale")({
  // `params.locale` is any string: narrow it, or 404.
  beforeLoad: ({ params }) => {
    const locale = toLocale(params.locale);
    if (locale === undefined) throw notFound();
    return { locale };
  },
  // The layout needs the shared namespace; child routes add their own.
  loader: async ({ context }) => ({ messages: await loadMessages(context.locale, ["common"]) }),
  component: LocaleLayout,
});

function LocaleLayout() {
  const { locale } = Route.useRouteContext();
  // Loader data of every active route (this layout and the page below it).
  const messages = mergeMessages(
    useMatches({ select: (matches) => matches.map((m) => m.loaderData) }),
  );
  // One instance per locale and set of loaded namespaces. `Object.keys(messages)` is the
  // identity of that set; the contents of a loaded namespace never change.
  const namespaces = Object.keys(messages).sort().join(",");
  const intl = useMemo(() => createAppIntl(locale, messages), [locale, namespaces]);

  return (
    <IntlProvider intl={intl} locale={locale}>
      <header>
        <Nav />
        <LocaleSwitcher />
      </header>
      <main>
        <Outlet />
      </main>
    </IntlProvider>
  );
}
```

- `beforeLoad` narrows `params.locale` to a configured locale or throws `notFound()`, and puts `locale` in the route context for every child loader.
- Each route's `loader` calls `loadMessages` and returns `{ messages }`. TanStack Start serializes loader data into the HTML.
- The layout merges the `messages` of all active routes and builds the instance. The browser does the same with the dehydrated data, so there is **no hydration mismatch**: same locale, same catalogs, same text.

```tsx title="src/routes/$locale/index.tsx"
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { createAppIntl, useTranslations } from "../../i18n";
import { loadMessages } from "../../i18n/messages";
import { seoHead } from "../../i18n/seo";

export const Route = createFileRoute("/$locale/")({
  // Preload this page's namespace. Loader data is serialized into the HTML for the browser.
  loader: async ({ context }) => ({ messages: await loadMessages(context.locale, ["home"]) }),
  // `head` runs on the server and the client with the same loader data.
  head: ({ loaderData, match }) => {
    const locale = match.context.locale;
    const { t } = createAppIntl(locale, loaderData?.messages ?? {});
    return {
      meta: [{ title: t("home.title", { name: "Ada" }) }, ...seoHead(locale, "/").meta],
      links: seoHead(locale, "/").links,
    };
  },
  component: Home,
});

function Home() {
  const t = useTranslations("home");
  const [count, setCount] = useState(1);
  return (
    <section>
      <h1>{t("title", { name: "Ada" })}</h1>
      <p>{t("subtitle")}</p>
      <p>
        {t("terms", {
          link: (children) => (
            <a href="https://example.com/terms" rel="noreferrer">
              {children}
            </a>
          ),
        })}
      </p>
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

```tsx title="src/routes/$locale/checkout.tsx"
import { createFileRoute } from "@tanstack/react-router";
import { createAppIntl, useTranslations } from "../../i18n";
import { loadMessages } from "../../i18n/messages";
import { seoHead } from "../../i18n/seo";

export const Route = createFileRoute("/$locale/checkout")({
  loader: async ({ context }) => ({ messages: await loadMessages(context.locale, ["checkout"]) }),
  head: ({ loaderData, match }) => {
    const locale = match.context.locale;
    const { t } = createAppIntl(locale, loaderData?.messages ?? {});
    const seo = seoHead(locale, "/checkout");
    return { meta: [{ title: t("checkout.title") }, ...seo.meta], links: seo.links };
  },
  component: Checkout,
});

function Checkout() {
  const t = useTranslations("checkout");
  return (
    <section>
      <h1>{t("title")}</h1>
      <p>{t("summary.items", { count: 3 })}</p>
      <p>{t("summary.total", { amount: 59.9 })}</p>
      <h2>{t("payment.title")}</h2>
      <label>
        {t("payment.card.label")}
        <input />
      </label>
      <p role="alert">{t("payment.card.errors.expired", { days: 3 })}</p>
      <p>{t("payment.card.errors.required")}</p>
      <button type="button">{t("payment.card.submit")}</button>
    </section>
  );
}
```

The checkout route preloads only the `checkout` namespace. Navigating to it on the client fetches that chunk before the page renders (no flash of missing text).

## 5. Links and the locale switcher

```tsx title="src/components/locale-switcher.tsx"
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "../i18n";
import { locales } from "../i18n/catalogs";

const ONE_YEAR = 31_536_000;

/** Same page, other locale: `to="."` keeps the route and `params` swaps only `locale`. */
export function LocaleSwitcher() {
  const t = useTranslations("common");
  const [current] = useLocale();
  return (
    <nav aria-label={t("language.label")}>
      {locales.map((locale) => (
        <Link
          key={locale}
          to="."
          params={(previous) => ({ ...previous, locale })}
          hrefLang={locale}
          aria-current={locale === current ? "true" : undefined}
          onClick={() => {
            document.cookie = `locale=${locale}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
          }}
        >
          {t(`language.${locale}`)}
        </Link>
      ))}
    </nav>
  );
}
```

`<Link to=".">` keeps the current route and `params` swaps only `locale`. Typed routes still apply: `to="/$locale/checkout"` requires `params={{ locale }}`. The cookie is written on click so the next visit to `/` lands in the chosen language.

## 6. SEO and `<html>`

```ts title="src/i18n/seo.ts"
import { defineLocalizedRoutes, getSeoMetadata } from "typedintl/seo";
import { defaultLocale, locales, type Locale } from "./catalogs";

export const SITE_ORIGIN = "http://localhost:3000";

/** The route table behind canonical URLs and hreflang. Keys are typed. */
export const routes = defineLocalizedRoutes({
  locales,
  defaultLocale,
  prefixMode: "always",
  pathnames: { "/": "/", "/checkout": "/checkout" },
});

/** `<head>` tags for one page: canonical, hreflang alternates (with x-default) and og:locale. */
export function seoHead(locale: Locale, pathname: "/" | "/checkout") {
  const seo = getSeoMetadata({ origin: SITE_ORIGIN, locale, pathname, routes });
  return {
    meta: [
      { property: "og:locale", content: seo.openGraph.locale },
      ...seo.openGraph.alternateLocale.map((content) => ({
        property: "og:locale:alternate",
        content,
      })),
    ],
    links: [
      { rel: "canonical", href: seo.canonical },
      ...seo.alternates.map((alternate) => ({
        rel: "alternate",
        hrefLang: alternate.hreflang,
        href: alternate.href,
      })),
    ],
  };
}
```

`head` runs with the loader data on the server and on the client, so the title is localized and the canonical and `hreflang` links are always present in the server HTML. The root route sets `<html lang dir>` with `getLocaleInfo`:

```tsx title="src/routes/__root.tsx"
import { HeadContent, Outlet, Scripts, createRootRoute, useParams } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { getLocaleInfo } from "typedintl/seo";
import { defaultLocale, toLocale } from "../i18n/catalogs";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
    ],
  }),
  component: () => (
    <RootDocument>
      <Outlet />
    </RootDocument>
  ),
});

function RootDocument({ children }: { children: ReactNode }) {
  const { locale } = useParams({ strict: false });
  const { lang, dir } = getLocaleInfo(toLocale(locale) ?? defaultLocale);
  return (
    <html lang={lang} dir={dir}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
```

## Checks and CI

```json title="typedintl.config.json"
{
  "defaultLocale": "en",
  "locales": ["en", "de"],
  "syntax": "icu",
  "catalogs": ["src/i18n/locales/**/*.ts"],
  "include": ["src/**/*.{ts,tsx}"],
  "exclude": ["**/node_modules/**", "**/dist/**", "src/routeTree.gen.ts"],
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

Commit `src/routeTree.gen.ts` (generated by the Vite plugin) so `tsc` works on a fresh checkout. Run `check` and `vite build` in CI.

## SSR and hydration notes

- The locale always comes from the URL, never from `navigator`.
- Never create the instance at module level on the server. Create it from loader data.
- If a locale's loader data is missing on the client, `t()` falls back to the default locale and the text would differ from the server HTML. Returning `messages` from loaders (as above) prevents that.
- Pass `now` to `<IntlProvider>` if you use `useNow()`.

## Testing

- Unit-test `createAppIntl("de", messages)` with plain objects.
- Smoke test: `curl -si -H "Accept-Language: de" localhost:3000/` answers `307` to `/de`, and `curl -s localhost:3000/de/checkout` contains German text, a localized `<title>` and the `hreflang` links.

## Common pitfalls

- **Shared state across requests.** A module-level `createIntl` plus `setLocale` leaks one visitor's locale into another's response.
- **Loaders that only `await` on the client.** The loader data must be returned, not stored in a module variable, or the browser starts empty.
- **Redirects from `beforeLoad` in `/`.** Use `throw redirect(...)`, and detect through the middleware, not `window`.
- **Missing `Vary`.** Responses that depend on `Accept-Language` or the cookie need `Vary: Accept-Language, Cookie` (the middleware sets it).
