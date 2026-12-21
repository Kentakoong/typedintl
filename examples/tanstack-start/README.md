# typedintl + TanStack Start

A small shop on TanStack Start (React) with the locale in the URL and SSR-safe i18n. Guide: [Integrating with TanStack Start](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-TanStack-Start).

## What it shows

- Locale in the URL (`/$locale/...`), typed `Link`, a locale switcher that keeps the route (`to="."`).
- `src/start.ts` registers `localeMiddleware(i18n, { redirect: true })`: path, cookie and `Accept-Language` detection, `runWithLocale`, and a `Vary` header when the locale was negotiated rather than named by the path; a page whose path names no locale (`/`, `/checkout`) redirects to the detected locale's URL (`307`, `Cache-Control: no-store`); files such as the built assets never do. It also registers `localeFunctionMiddleware(i18n)`, so server functions called from the browser run in the locale the page shows.
- Namespaces are catalog modules: `defineI18n({ config, syntax: icuSyntax, load: namespaces() })` holds no catalog. `src/i18n/locales/en/<namespace>.ts` is `export default defineMessages({ ... })`, which types keys and ICU parameters; `de` is plain words, `export default { ... } satisfies TranslationOf<typeof checkout>`. A component imports the namespace by a name with no language (`import checkout from "#locales/checkout"`, from one `imports` entry in `package.json`) and calls `useTranslations(checkout)`; `typedintl()` from `@typedintl/cli/vite` in `vite.config.ts` turns that import into a handle that loads the words of the page's locale, written into one JSON file per locale for the modules a route uses. With `serverWords: "client"` the server's code holds no words: `src/server.ts` tells it where the client build is (`readWordsWith(wordsFromDirectory(...))`), and it reads the files the browser fetches, once each. `vite.workers.config.ts` builds the same app for Cloudflare Workers with `@cloudflare/vite-plugin`: there `typedintl()` takes no option and the Worker's entry (`src/worker.ts`) has no line about words, because the build reads them from the `ASSETS` binding that `wrangler.jsonc` names. `pnpm test:workers` builds it at the root and under the base path `/app/` and serves each build with workerd. `vite.nitro.config.ts` builds it on Nitro's Node middleware (`pnpm test:nitro`). No route lists or preloads its namespaces: a page's `head` reads a localized title and the checkout `loader` builds a translated line (`i18n.forLocale(locale).t.scope(checkout)`), and the plugin loads what that code imports before it runs, on the server (sent with the page) and on each navigation.
- `src/router.tsx` creates a namespace set per request (`createNamespaceSet(i18n)`) and calls `setupNamespaceHydration(router, { i18n, namespaces, locale: true })` from `@typedintl/core/providers/tanstack-start`: `<IntlProvider locale namespaceSet>` in `src/routes/$locale/route.tsx` records each `useTranslations` namespace as it renders, the page carries the list (what the render adds streams in once it ends), and the browser loads the same namespaces before it hydrates, so the markup matches. `locale: true` sends the request's locale with them, and the browser's `i18n.intl` switches to it before hydrating. A `de` page downloads only `de` words: `de` is checked complete, so the `en` fallback never loads in the browser. `<IntlProvider locale>` renders each request in its own locale without touching the shared instance, so concurrent requests never mix languages.
- Preload hints for the page's words: after the page, the locale layout renders `namespacePreloadLinks(namespaces, { code: routeChunks(useRouter()), locale })` (from `@typedintl/core/namespace/chunks` and `@typedintl/core/providers/tanstack-start`) as `<link>`s that React hoists into the streamed `<head>`. The server's HTML then carries one `<link rel="preload" as="fetch">` per words file the page uses, in its locale, so the browser requests them with the page instead of after the entry script ran; `code` covers the first request of a cold server, whose render has not recorded the words of a component still waiting for them. The client build hands the chunk map to the server build, not to its own output; in the browser bundle the import is a stub that returns no links. `pnpm test` builds the app and checks the hints in the server's HTML.
- Bundled namespaces: `src/components/fatal.tsx` is an error page that never suspends, reading `bundledWords(fatal)[locale]`, and `src/components/footer.tsx` reads one with `useTranslations` on every page. The browser's code holds their English words. A page in another language carries its own in its HTML, so it hydrates with no request for them. After a link to another language the render waits for that language's words, and shows English only if they could not be fetched.
- `typedintl()` also precompiles the ICU messages at build time: the browser and server bundles ship no ICU parser, and an invalid message fails the build at its `file:line:column`.
- `getStockNote` in `src/server-fns.ts` is a server function that loads a namespace in the page's locale (`i18n.forLocale(locale).loadNamespace(checkout)`); the checkout's "Check stock" button calls it.
- Components of [`../shared-ui`](../shared-ui), a workspace package with namespaces of its own, rendered on the server and hydrated: `OrderSummary` on the home page, `AddressFields` (a nested namespace) on the checkout.
- `head` with a localized title, canonical, `hreflang`/`x-default` and `og:locale` from `getSeoMetadata`; `<html lang dir>` from `getLocaleInfo`.

## Files

```text
typedintl.config.ts
vite.config.ts
src/{start.ts,server.ts,server-fns.ts,router.tsx,routeTree.gen.ts}
src/i18n/{index.ts,seo.ts,locales/<locale>/<namespace>.ts}
src/routes/{__root.tsx,$locale/route.tsx,$locale/index.tsx,$locale/checkout.tsx}
src/components/{nav,locale-switcher}.tsx
scripts/check-preload-hints.mjs
```

| i18n setup | Before                                                                                           | After                                                  |
| ---------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Files      | 5 (`start.ts`, `i18n/messages.ts`, `i18n/catalogs.ts`, `i18n/index.ts`, `typedintl.config.json`) | 3 (`start.ts`, `i18n/index.ts`, `typedintl.config.ts`) |
| Lines      | 116                                                                                              | 40                                                     |

## Run

```bash
pnpm install
pnpm build                      # builds the workspace packages (from the repo root)
pnpm --filter @typedintl-examples/tanstack-start dev
```

Open <http://localhost:3000>, or `curl -si -H "Accept-Language: de" localhost:3000/`. `pnpm check` runs the typecheck and `typedintl check`; `pnpm build` builds the app; `pnpm test` builds it, checks the preload hints, then runs the browser tests in `e2e/` (Playwright) against `vite dev` and the built app: server-rendered words and hydration without warnings, German pages loading German words only, a client navigation loading the route's words beside its code, a route's `head` and `loader` reading their words with no preload, the server function, the hints of a cold server, and hot updates of edited language files. `src/routeTree.gen.ts` is generated by the Vite plugin and committed.

## What to copy

`vite.config.ts`, `src/start.ts`, `src/i18n/index.ts` and `typedintl.config.ts`, `src/router.tsx` (the namespace set and hydration) and `src/routes/$locale/route.tsx` (validation, provider, preload hints). For small catalogs, a whole catalog (`defineI18n({ messages })` with `glob(import.meta.glob(..., { eager: true }))`) bundles every locale instead.
