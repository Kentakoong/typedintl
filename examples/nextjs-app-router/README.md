# typedintl + Next.js App Router

A small shop on Next.js 16 (App Router) with type-safe i18n. Guide: [Integrating with Next.js](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Next.js).

## What it shows

- `[locale]` segment, `generateStaticParams`, `setRequestLocale`: pages stay statically rendered.
- `defineI18n` + `createNextIntl(i18n, { prefixMode, pathnames, navigation })`, shared by Server and Client Components (one `src/i18n/index.ts`, as small as the Vite example's).
- `src/proxy.ts` (`middleware.ts` before Next 16) is `createProxy(i18n, { routes })`: rewrites of localized pathnames (`/de/kasse` to `/de/checkout`), the locale a URL names remembered in the locale cookie, and for URLs without a locale, detection (cookie, `Accept-Language`), a redirect to the localized URL and a `Vary` header.
- Namespaces are catalog modules: `defineI18n({ config, syntax: icuSyntax, load: namespaces() })` has no `messages`, and a component imports the namespace by a name with no language (`import checkout from "#locales/checkout"`, from one `imports` entry in `package.json`) and passes it: `await getTranslations(checkout)` or `getTranslations(checkout, "summary")` in Server Components, `useTranslations(checkout)` in Client Components. `withTypedintl` turns the import into the namespace (webpack and Turbopack), which loads the words of the locale being rendered on demand: each locale's words are a chunk of their own, German included. The layout passes `messages={await getMessages()}` (the locale) to the client `IntlProvider`.
- `typedintl.config.ts` shared by the app (`defineI18n({ config })`), the CLI and `withTypedintl`.
- `withTypedintl(config, { root: import.meta.dirname })` from `@typedintl/cli/next` in `next.config.ts`: besides the namespaces, ICU catalogs are precompiled at build time with webpack and Turbopack, and `@typedintl/core/syntax/icu` resolves to its parser-free build, so the client bundle has no ICU parser (`pnpm build` builds with both bundlers and runs `scripts/assert-no-icu-parser.mjs`).
- Typed routes (`pathnames`) and the localized `Link`, `useLocalizedPathname` for a locale switcher.
- `getSeoMetadata` in `generateMetadata`: canonical, `hreflang` and `x-default`, OpenGraph locales.
- `src/app/sitemap.ts` returns `getSitemapEntries(...)` as `MetadataRoute.Sitemap`: `/sitemap.xml` with `hreflang` alternates.
- ICU plurals and rich text in Server and Client Components, a route handler with `runWithLocale`.
- Components of [`../shared-ui`](../shared-ui), a workspace package with namespaces of its own (`transpilePackages` in `next.config.ts`): `OrderSummary` and `AddressFields` are Client Components, and the home page (a Server Component) reads the package's `order` namespace as `@typedintl-examples/shared-ui/locales/order`, through the package's `exports`.
- Catalogs: `src/i18n/locales/<locale>/<namespace>.ts`. The English module is `export default defineMessages({ ... })`, which types keys and ICU parameters; one file per namespace (`common` shared, `home`, `checkout`, `product` per feature); `de` is `export default defineMessages({ ... }) satisfies TranslationOf<typeof checkout>`; `checkout.payment.card.errors.expired` shows nesting.

## Files

```text
src/proxy.ts
src/i18n/{index.ts,locales/<locale>/<namespace>.ts}
src/app/[locale]/{layout,providers,page}.tsx, checkout/, products/[id]/
src/app/sitemap.ts
src/app/api/greet/route.ts
src/components/{inbox,locale-switcher,checkout-form}.tsx
typedintl.config.ts
next.config.ts
scripts/assert-no-icu-parser.mjs
```

| Locale routing | Before                           | After                           |
| -------------- | -------------------------------- | ------------------------------- |
| `src/proxy.ts` | 57 lines                         | 12 lines (`createProxy`)        |
| Config         | `typedintl.config.json`, 8 lines | `typedintl.config.ts`, 10 lines |

## Run

```bash
pnpm install
pnpm build                      # builds the workspace packages (from the repo root)
pnpm --filter @typedintl-examples/nextjs-app-router dev
```

Then open <http://localhost:3000>, or try `curl -si -H "Accept-Language: de" localhost:3000/checkout`.

Checks (also run in CI): `pnpm check` (typecheck and `typedintl check`), `pnpm build`, and `pnpm test`: the browser tests in `e2e/` (Playwright) against `next dev`, the Turbopack build and the webpack build, for server-rendered words and hydration, German pages loading German words only, client navigation, form errors, the route handler and hot updates of edited language files.

## What to copy

`src/i18n/` (structure, `defineI18n` and `createNextIntl` calls), `src/proxy.ts` (three lines), `src/app/[locale]/layout.tsx` and `providers.tsx`, the `generateMetadata` pattern and `src/app/sitemap.ts`. Replace `NEXT_PUBLIC_SITE_ORIGIN` with your origin.
