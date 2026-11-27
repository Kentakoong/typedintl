# typedintl + Next.js App Router

A small shop on Next.js 16 (App Router) with type-safe i18n. Guide: [docs/integrations/nextjs.md](../../docs/integrations/nextjs.md).

## What it shows

- `[locale]` segment, `generateStaticParams`, `setRequestLocale`: pages stay statically rendered.
- `createNextIntl` shared by Server and Client Components (one `src/i18n/index.ts`).
- `src/proxy.ts` (`middleware.ts` before Next 16): locale detection (path, cookie, `Accept-Language`), redirects to the canonical localized URL, rewrites of localized pathnames (`/de/kasse` to `/de/checkout`), `Vary` header, locale cookie.
- Typed routes (`pathnames`) and the localized `Link`, `useLocalizedPathname` for a locale switcher.
- `getSeoMetadata` in `generateMetadata`: canonical, `hreflang` and `x-default`, OpenGraph locales.
- ICU plurals and rich text in Server and Client Components, a route handler with `runWithLocale`.
- Catalogs: `src/i18n/locales/<locale>/<namespace>.ts`. TypeScript with `as const` types keys and ICU parameters; one file per namespace (`common` shared, `home`, `checkout`, `product` per feature); `de` is checked with `LocaleShape<typeof en>`; `checkout.payment.card.errors.expired` shows nesting.

## Files

```text
src/proxy.ts
src/i18n/{index.ts,catalogs.ts,locales/<locale>/<namespace>.ts}
src/app/[locale]/{layout,providers,page}.tsx, checkout/, products/[id]/
src/app/api/greet/route.ts
src/components/{inbox,locale-switcher,checkout-form}.tsx
typedintl.config.json
```

## Run

```bash
pnpm install
pnpm build                      # builds the workspace packages (from the repo root)
pnpm --filter @typedintl-examples/nextjs-app-router dev
```

Then open <http://localhost:3000>, or try `curl -si -H "Accept-Language: de" localhost:3000/checkout`.

Checks (also run in CI): `pnpm check` (typecheck and `typedintl check`) and `pnpm build`.

## What to copy

`src/i18n/` (structure and `createNextIntl` call), `src/proxy.ts`, `src/app/[locale]/layout.tsx` and `providers.tsx`, and the `generateMetadata` pattern. Replace `NEXT_PUBLIC_SITE_ORIGIN` with your origin.
