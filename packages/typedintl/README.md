# typedintl

Type-safe, lightweight internationalization for TypeScript, React and Next.js, with no code generation step.

Your catalogs are plain `as const` objects. TypeScript infers every key and every parameter from them, so a misspelled key, a missing parameter or a wrong argument type fails `tsc` instead of reaching production.

```text
error TS2769: No overload matches this call.
  Argument of type '"nav.hom"' is not assignable to parameter of type '"cart" | "greeting" | "nav.home"'.
```

- **No codegen.** No `.d.ts` generation and no watch process: types come from your catalog objects. The optional Vite and Next.js plugins precompile ICU messages and load each namespace in the page's locale; types never depend on them.
- **Pluggable message syntax.** Simple `{name}` placeholders by default, ICU MessageFormat 1.0 through `@typedintl/core/syntax/icu`, or i18next-style `{{name}}` and plural suffixes through `@typedintl/core/syntax/i18next`.
- **Rich text** with typed tag renderers: `"Read the <a>terms</a>"` requires an `a` renderer.
- **Small.** The core (`createIntl`) is <!-- size:core -->4.3 KB<!-- /size:core --> gzipped, and every feature is a separate subpath import.
- **Framework providers.** React hooks, a Next.js App Router integration with a server and a client entry, localized `Link` and navigation.
- **Server utilities.** Locale detection from the path, cookie and `Accept-Language`, `Vary` headers, localized routes, `hreflang` metadata and sitemap entries.
- **Typed errors.** Turn RFC 9457, GraphQL, gRPC-Web, tRPC/Zod and plain `{ code }` API errors into translated messages and form errors.
- **A CLI and a GitHub Action** (`@typedintl/cli`) that check catalogs for missing, unused and inconsistent keys, and migrate from i18next and next-intl.

## Install

```bash
pnpm add @typedintl/core
# optional: the CI checker and migrator
pnpm add -D @typedintl/cli
```

`react`, `next` and `zod` are optional peer dependencies. Install them only if you use the matching subpath.

### Requirements

| Requirement        | Version                                                                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js            | 22.12 or newer (22.18+ for the CLI to load `typedintl.config.ts`). CommonJS code can `require()` the packages on these versions                    |
| TypeScript         | 5.4 or newer (the published types use `NoInfer`); CI type-checks them with 5.4 and 7.0. `lib` of `es2022` or newer                                 |
| `moduleResolution` | `bundler`, `node16` or `nodenext`. The legacy `node` (`node10`) resolver cannot resolve subpath imports such as `@typedintl/core/providers/react`  |
| Modules            | ESM only (`"type": "module"` or a bundler); no CommonJS build                                                                                      |
| React              | 18 or 19 (optional). The types are checked with 18 and 19; the tests and examples run on 19. `useTranslations(promise)` needs React 19 (`use`)     |
| Next.js            | 14, 15 or 16 (optional); the example builds with 16.5 on both webpack and Turbopack. The CLI's `withTypedintl()` build plugin needs 15.5+ or 16.4+ |
| Zod                | 4 (optional, only for the Zod error maps)                                                                                                          |

## Quick example

```tsx
// i18n.ts
import { defineI18n } from "@typedintl/core/providers/react";
export const { IntlProvider, useTranslations, useLocale } = defineI18n({
  messages: { hello: "Hello, {name}!" }, // default locale "en", built-in simple syntax
  load: { de: { hello: "Hallo, {name}!" } },
});

// App.tsx
import { IntlProvider, useTranslations } from "./i18n";
function Hello() {
  const t = useTranslations();
  return <p>{t("hello", { name: "Ada" })}</p>;
}
export const App = () => (
  <IntlProvider>
    <Hello />
  </IntlProvider>
);
```

That is the whole setup: `t("hello")` without `name` is a compile error, and so is a misspelled key. Add a `typedintl.config.ts` for more locales (the CLI reads it too), `syntax: icuSyntax` for ICU plurals, and `errors: bindErrors(apiErrors)` for a typed error contract shared by your server and client. See [Getting started](https://github.com/Kentakoong/typedintl/wiki/Getting-Started), the [error contract guide](https://github.com/Kentakoong/typedintl/wiki/Error-Contract) and the [examples](https://github.com/Kentakoong/typedintl/blob/main/examples), and the [FAQ](https://github.com/Kentakoong/typedintl/wiki/FAQ#why-do-i-have-to-write-as-const).

The default locale's `messages` is bundled so `t()` works on first render. When every locale loads with its route, pass `messages: lazyMessages<typeof en>()` instead: it types `t()` the same way, and `load` supplies English like any other locale (`await i18n.preload("en")` before a server render).

An ICU app can import `defineI18n` (or `createIntl`) from `@typedintl/core/syntax/icu` instead: its `syntax` defaults to `icuSyntax`, so the built-in simple syntax stays out of the bundle (about 0.6 KB gzip less). With React, `createReactI18n` adds the bound hooks that `defineI18n` from `@typedintl/core/providers/react` returns:

```tsx
import { createReactI18n } from "@typedintl/core/providers/react";
import { defineI18n } from "@typedintl/core/syntax/icu";

export const i18n = createReactI18n(
  defineI18n({ messages: { items: "{count, plural, one {# item} other {# items}}" } }),
);
export const { IntlProvider, useTranslations } = i18n;
```

For large apps, a namespace can be its catalog module, so a page loads only the words it renders. The default locale's module wraps its words in `defineMessages` (no `as const`), every other locale's module default-exports its words as a plain object checked with `satisfies TranslationOf<typeof checkout>` (same keys; each placeholder and tag of the main language's message, by its whole name, a tag with its end; `typedintl check` also finds extra or escaped placeholders), code imports the namespace by a name with no language (`#locales/checkout`, one `imports` entry in `package.json`), and `load: namespaces()` from `@typedintl/core/namespace` turns the namespace runtime on (an app with a whole catalog does not bundle it):

```json
{ "imports": { "#locales/*": "./src/locales/en/*.ts" } }
```

```tsx
// src/locales/en/checkout.ts
import { defineMessages } from "@typedintl/core";
export default defineMessages({ title: "Checkout", payment: { title: "Pay by card" } });

// src/locales/de/checkout.ts
import type { TranslationOf } from "@typedintl/core";
import type checkout from "#locales/checkout";
export default {
  title: "Kasse",
  payment: { title: "Mit Karte zahlen" },
} satisfies TranslationOf<typeof checkout>;

// i18n.ts
import { namespaces } from "@typedintl/core/namespace";
import { defineI18n } from "@typedintl/core/providers/react";
export const { IntlProvider, useTranslations } = defineI18n({
  locales: ["en", "de"],
  load: namespaces(),
});

// checkout.tsx
import checkout from "#locales/checkout";
import { useTranslations } from "./i18n";
export function Checkout() {
  const t = useTranslations(checkout); // typed from the import
  const tPayment = useTranslations(checkout, "payment"); // a subtree
  return (
    <section>
      <h1>{t("title")}</h1>
      <h2>{tPayment("title")}</h2>
    </section>
  );
}
```

The import is a handle, not the words: reading `checkout.title` is a type error. `useTranslations(checkout)` suspends until the namespace has loaded in the rendered locale (React 19); outside React, `await intl.loadNamespace(checkout)` loads it and returns its `t`, and `t.scope(checkout)` reads it at once (a namespace that has not loaded is reported through `onMissing` with `reason: "not-loaded"` and starts loading). The `typedintl()` Vite plugin (`@typedintl/cli/vite`) resolves each such import to a handle that loads the namespace per locale, starts the namespaces of a lazy component's module graph beside its `import()` (the words are requested with the chunk, not after it ran), and writes the words that the same entry and lazy chunks use into one JSON file per locale, which the browser fetches (no words are code; library builds keep them as modules). With `typedintl({ serverWords: "client" })` the server's code holds no words either: it reads the same files through the reader the app sets once, `readWordsWith(wordsFromAssets(env.ASSETS))` on Cloudflare Workers or `readWordsWith(wordsFromDirectory("dist/client"))` in Node (all three from `@typedintl/core/namespace`), each file once per process or isolate. With Next.js, `withTypedintl` does the resolution for webpack and Turbopack (Next 16), and each App Router page or layout sends the words its Client Components import with its RSC payload, so they render before hydration and after a client navigation with no request of their own; a Node server runs with `node --import @typedintl/cli/register`. Without any of them (tests, plain Node), a handle carries the default locale's words only. TypeScript types a JSON import as its data, so it cannot be a handle: a namespace's default locale is a `.ts` module wrapping its words in `defineMessages`, and its other locales may stay JSON ([`@typedintl/cli`](https://github.com/Kentakoong/typedintl/tree/main/packages/cli#build-plugins)).

For server rendering, `createNamespaceSet(i18n)` records what a request preloaded (`context.namespaces.preload(locale, [checkout])` in a route loader) and, passed to `<IntlProvider namespaceSet={set}>`, what its `useTranslations` calls rendered; `hydrateNamespaces(i18n, state)` loads the same namespaces before the browser hydrates. With TanStack Start, `setupNamespaceHydration(router, { i18n, namespaces: set })` from `@typedintl/core/providers/tanstack-start` does both, including what the render records after Start has serialized the page state, and reports a namespace that fails to load in the browser (`onLoadError`, `reportError` by default) instead of stopping hydration ([`examples/tanstack-start`](https://github.com/Kentakoong/typedintl/tree/main/examples/tanstack-start)). In the browser a fallback locale's namespace loads only when the page needs it: the server sends the ones it rendered with, so a `th` page whose catalog is complete (`satisfies TranslationOf<typeof checkout>`) never downloads English; `namespaces({ preloadFallbacks: true })` loads them with every namespace for catalogs that are not complete. A namespace that a render has to wait for, with nothing loading it yet, is reported to `namespaces({ onRenderLoad })` (a console warning in development by default); a hook that throws fails the render, so tests catch a page that does not load what it renders. `set.isLoaded(locale, [checkout])` asks, without starting a load or recording anything, whether they have loaded already. A locale switch (`setLocale`) loads, in the new locale, the namespaces mounted `useTranslations` calls read before it switches (`namespaces({ localeSwitch: "loaded" })` loads every namespace loaded so far instead). To have the browser request a page's words with the page, render `namespacePreloadLinks(set, { code, locale })` from `@typedintl/core/namespace/chunks` on the server: one link per words file of the namespaces the request used (`{ rel: "preload", as: "fetch", crossOrigin: "anonymous", href }`, to spread onto a `<link>`; `{ rel: "modulepreload", href }` for words that stayed code), read from the chunk map the client build hands the server build (never source, and never a served file). A cold server's first request has not recorded the words of a component that is still waiting for them, so pass the route's chunks too: `code: routeChunks(router)` from `@typedintl/core/providers/tanstack-start` hints the namespaces they import. A route's `head()` has no router, so pass the matched route ids instead: `namespacePreloadLinks(set, { routes: matches.map((match) => match.routeId), locale })` reads their chunks through the set that `setupNamespaceHydration` set up (pass the set, not its dehydrated state). In the browser and in development the module is a stub that returns no links.

Outside React, `await loadWithWords(() => import("./chart"))` from `@typedintl/core/namespace` resolves once the module and the namespaces the plugin starts beside that `import()` have loaded, in the page's locale (it waits for the locale when that is not known yet), so the code after it reads them at once. `defaultWords(checkout)` from `@typedintl/core` returns a namespace's default-locale words synchronously: always for a handle that carries them (no plugin: a Node script, or a service whose bundler has no typedintl plugin), and under the plugins once the default locale's words have loaded in any instance (`await i18n.preload(i18n.defaultLocale, { namespaces: [checkout] })`); before that it throws. Every instance in the process (each request of a server) reads the same loaded words, so in development they are deep-frozen and a write to them throws in strict mode; production leaves them unfrozen. For words that must be there when nothing could load (an error page outside the provider, a chunk that failed, a `missing` callback), bundle the namespace: `{ bundled: true }` in its main-language file builds every language's words into the code that imports it, and `bundledWords(ns)` reads them as plain data, with no instance, in any locale.

```ts nocheck
// src/locales/en/fatal.ts (the other languages' files stay plain words)
import { defineMessages } from "@typedintl/core";
export default defineMessages({ title: "Something broke", retry: "Try again" }, { bundled: true });

// error-page.ts: no provider, no load
import { bundledWords } from "@typedintl/core/namespace";
import fatal from "#locales/fatal";
const copy = bundledWords(fatal); // { en: { title, retry }, de: { title, retry } }
export const errorTitle = (locale: "en" | "de") => copy[locale].title;

// i18n.ts: the options are built before the instance exists
export const i18n = defineI18n({
  config,
  load: namespaces(),
  missing: (event) => bundledWords(fatal)[event.locale].title,
});
```

A language without a file has its parent's words (`de` for `de-CH`), then the main language's. Messages are as written, placeholders included; `useTranslations(fatal)` formats them, and neither it, `t.scope`, `loadNamespace` nor `defaultWords` ever waits for a bundled namespace. The cost: **every module that imports it ships every language's words**, so a page that reads one locale downloads them all. Keep such a namespace to the few messages that need it, and split one that a page also uses for its ordinary copy. `bundledWords` takes only a bundled namespace (another one is a type error), and it throws where the import was not compiled by the plugin or Node's register hook, rather than answer with the main language alone. The words it returns are frozen, in production too. A language file whose default export is not an object throws as it is imported, naming the namespace and the language; only a language with no file falls back. Keep a language file free of imports that lead back to a module that reads the namespace: in such an import cycle that module runs first, and `bundledWords` throws, naming the cycle (or the engine does, "before initialization").

`ParamFreeKeyOf<typeof checkout>` (from `@typedintl/core`) is the union of a namespace's keys whose message needs no params, the ones `t(key)` takes as they are. It types a prop that names a message; a message with a placeholder or a tag is left out. It reads params by the registered syntax; `ParamFreeKeyOf<typeof checkout, "icu">` names another.

```ts nocheck
import type { ParamFreeKeyOf } from "@typedintl/core";
import checkout from "#locales/checkout";

type CheckoutKey = ParamFreeKeyOf<typeof checkout>; // "title" | "payment.card.label" | ...

export function Label({ labelKey }: { labelKey: CheckoutKey }) {
  const t = useTranslations(checkout);
  return <span>{t(labelKey)}</span>;
}
```

In development, typedintl also warns once per message about:

- a message read before its namespace loaded in its own locale, which renders its key until the load ends;
- a key the locale lacks, which makes the browser download a fallback locale's whole namespace (translate it, or set `preloadFallbacks`);
- `i18n.preload(locale)` under `namespaces()` without `{ namespaces }`, which loads nothing.

Build scripts and test helpers that need one locale's words of a namespace read them from the files, with no parser: the main language is `defaultWords(checkout)`, and any other language's file default-exports its words as a plain object, so `import()` returns them. Plain Node 24 runs the `.ts` file as it is (the type-only imports are erased); a JSON file needs the import attribute.

```ts nocheck
// scripts/export-words.ts: node scripts/export-words.ts
import { defaultWords } from "@typedintl/core";
import checkout from "#locales/checkout";

const en = defaultWords(checkout); // the main language: { title: "Checkout", ... }
const { default: th } = await import("../src/locales/th/checkout.ts"); // another language's words
const { default: de } = await import("../src/locales/de/checkout.json", {
  with: { type: "json" },
});
```

A file holds only its own words: a key it leaves out, and a language with no file (that `import()` rejects), are the parent's or the main language's, so merge them in the script where that matters. There is no helper for this on purpose: the file's default export is the documented shape of a language file, and a function that found the file would have to know where each app keeps them.

In tests, `createTranslationMock({ namespace: checkout })`, `t.scope(checkout, "payment.card")` on a mock, and `createUseTranslationsMock()` with `useTranslations(checkout)` or `useTranslations(checkout, "payment.card")` accept namespace imports. The mock echoes keys relative to the namespace, or relative to the subtree when one is given (`useTranslations(checkout, "payment.card")("expired")` reads `expired`), and looks fixture `messages` up by that same path; a string scope, `t.scope("payment")`, keeps its prefix. With `{ intl }` it answers with the real messages. `createUseLocaleMock("en")` stands in for `useLocale`. Two limits of the types: where nothing names the locales (the unbound hook, or a mock stored first), an app that does not augment `Register` writes `createUseLocaleMock<Locale>("en")` to have the locale checked, and on TypeScript 5.9 and earlier `createUseTranslationsMock` in a `vi.mock` factory needs its type argument (`createUseTranslationsMock<typeof useTranslations>()`) or `{ intl }`. `createTypedTranslationMock<typeof checkout>()` is typed by the namespace's words. `echoNamespaces()` from `@typedintl/core/testing` is a `namespaces()` source whose messages are their own dotted paths, for a real `defineI18n` instance that renders keys. `formErrors(checkout, "payment.errors")` from `@typedintl/core/forms` encodes error codes relative to that subtree, for the translator `useTranslations(checkout, "payment.errors")` returns.

A test that changes the mocked locale while it runs gives `createUseLocaleMock` a function that answers it:

```ts
import { vi } from "vitest";

type Locale = "en" | "th";
const state = vi.hoisted((): { locale: Locale } => ({ locale: "en" }));

vi.mock(import("@typedintl/core/providers/react"), async (importOriginal) => {
  // Imported inside the factory: `vi.mock` runs before the file's own imports.
  const { createUseLocaleMock } = await import("@typedintl/core/testing");
  return {
    ...(await importOriginal()),
    useLocale: createUseLocaleMock<Locale>(() => state.locale),
  };
});

// In a test: state.locale = "th", then render again.
```

The function is called each time a component calls the hook. It fits the unbound `useLocale<TLocale>()` and a bound hook (`createReactIntl`, `defineI18n`, `createNextIntl`) alike, and `setLocale` stays the same function between renders. A getter (`get useLocale() { return createUseLocaleMock<Locale>(state.locale); }`) still works, but each read of it is a new mock.

A test that renders the real instance through `act` (Testing Library's `render`) with fake timers should load its words the way the app does. With the plugin in the Vitest config, each `import()` starts the words of the modules it loads, as in builds and in the browser, so a screen reached through `lazy(() => import("./screen"))` (at any depth) finds its words loading with its code. What a route would have loaded before rendering (its loader's preload, the page's list) the test loads itself: `await i18n.preload("en", { namespaces: [checkout] })` before it renders. The development warning "started loading during render" lists any namespace nothing started ahead. A namespace that loads while a component renders suspends it, and two things follow under fake timers. The load reads real files, so the fake clock runs on while the screen shows the Suspense fallback. Then `useTranslations` keeps passing that load's settled promise to React's `use()`, and under `act` React treats any promise passed to `use()` as one still waiting: a render that time slicing cut short (a transition or `useDeferredValue`, with the fake clock moved on) never finishes, and the screen stops updating. Browsers are not affected.

## Subpath exports

Sizes are minified plus gzip, measured by `pnpm check:sizes` on the built output and enforced as budgets in CI; the table is generated from those measurements. A dash means the entry adds no runtime code to an app bundle (a build-time helper or a JSON Schema).

<!-- sizes:start -->

| Import                                     | What it gives you                                                                                                                                                                                                                                                                                           | Gzip                           |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `@typedintl/core`                          | `defineI18n` (7.3 KB with `glob`), `createIntl` (4.3 KB alone), `messagesOf`, `msg`, `composeCatalogs`, `simpleSyntax`, types                                                                                                                                                                               | 8.0 KB                         |
| `@typedintl/core/config`                   | `defineConfig` for a `typedintl.config.ts` that the app and the CLI share                                                                                                                                                                                                                                   | 0.2 KB                         |
| `@typedintl/core/intl`                     | Locale-bound formatters (numbers, dates, relative time, lists, collation, graphemes) and `selectPlural`                                                                                                                                                                                                     | 2.5 KB                         |
| `@typedintl/core/server`                   | `detectLocale`, `createLocaleMiddleware`, `runWithLocale`, `Vary` and cookie helpers                                                                                                                                                                                                                        | 3.2 KB                         |
| `@typedintl/core/server/hono`              | Hono `i18nMiddleware` and `problemHandler` (0.8 KB alone) for `createProblems` errors                                                                                                                                                                                                                       | 3.0 KB                         |
| `@typedintl/core/seo`                      | `defineLocalizedRoutes`, `getSeoMetadata`, `getSitemapEntries`, `getLocaleInfo`                                                                                                                                                                                                                             | 3.7 KB                         |
| `@typedintl/core/syntax/icu`               | `icuSyntax`, `createICUSyntax`, `parseICU`; `createIntl` and `defineI18n` defaulting to `icuSyntax`, without the simple syntax (`createIntl` precompiled: 7.0 KB, vs 7.6 KB from `@typedintl/core`)                                                                                                         | 11.6 KB                        |
| `@typedintl/core/syntax/icu/runtime`       | `createICURuntimeSyntax` for messages precompiled by `typedintl compile` (no ICU parser)                                                                                                                                                                                                                    | 3.2 KB                         |
| `@typedintl/core/syntax/icu/precompiled`   | What the Vite and Next.js plugins alias `@typedintl/core/syntax/icu` to: the same API, reading messages they precompiled (no ICU parser)                                                                                                                                                                    | 3.8 KB                         |
| `@typedintl/core/syntax/icu/build`         | `packCompiled` and `ICU_PACKED_VERSION` for build tools (build time only)                                                                                                                                                                                                                                   | –                              |
| `@typedintl/core/syntax/i18next`           | `i18nextSyntax`, `createI18nextSyntax`                                                                                                                                                                                                                                                                      | 1.1 KB                         |
| `@typedintl/core/providers/react`          | `createReactIntl`, `createReactI18n`, `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useNow`; `defineI18n` (7.5 KB)                                                                                                                                                                                  | 1.5 KB                         |
| `@typedintl/core/providers/next`           | `createNextIntl`, localized `Link` and navigation (server and client entries)                                                                                                                                                                                                                               | 10.2 KB client, 11.1 KB server |
| `@typedintl/core/providers/tanstack-start` | `localeMiddleware` and `localeFunctionMiddleware` for TanStack Start requests and server functions; `setupNamespaceHydration` and `routeChunks` for namespaces                                                                                                                                              | 4.9 KB                         |
| `@typedintl/core/namespace`                | `namespaces()` (namespaces imported from their catalog modules, each loading per locale), `createNamespaceSet`, `hydrateNamespaces`, `namespacePreloadLinks`: SSR hydration and preload hints; `readWordsWith`, `wordsFromAssets`, `wordsFromDirectory`: a server that reads the client build's words files | 9.9 KB with `defineI18n`       |
| `@typedintl/core/namespace/chunks`         | `namespacePreloadLinks(namespaces)` bound to the build's chunk map, for the server's `<head>`; a stub that returns no links in the browser                                                                                                                                                                  | 0.1 KB                         |
| `@typedintl/core/providers/next/proxy`     | `createProxy`: locale detection and redirects for a Next.js `proxy.ts` (or `middleware.ts`)                                                                                                                                                                                                                 | 3.3 KB                         |
| `@typedintl/core/errors`                   | Error contract: `defineErrors` (1.3 KB), `createProblems` (5.5 KB with the contract), `createErrorClient` (6.3 KB); `createErrorResolver` with one wire adapter (2.6 KB)                                                                                                                                    | 1.3 to 6.3 KB                  |
| `@typedintl/core/forms`                    | Error maps and helpers for Zod, Valibot, TanStack Form, React Hook Form, Conform (core helpers)                                                                                                                                                                                                             | 2.2 KB                         |
| `@typedintl/core/testing`                  | `createTranslationMock` / `createTypedTranslationMock` for component tests: echoes keys or fixture messages, renders tags, answers every translator member; `createTestIntl` (4.4 KB), an instance that records misses                                                                                      | 1.9 KB                         |
| `@typedintl/core/schema/*`                 | JSON Schema for error registry files (`errors-registry-1.json`), for editors                                                                                                                                                                                                                                | –                              |

<!-- sizes:end -->

`@typedintl/core/providers/next` resolves to a server build under the `react-server` export condition and to a client build everywhere else. Both return the same shape, so one shared `i18n.ts` works in both module graphs.

## Security

- **Params are inserted verbatim.** `t("greeting", { name })` does not escape `name`. React escapes text it renders, but when you build HTML yourself (a string for `innerHTML`, an email template, server-rendered markup outside React), escape the params, or the result, for HTML.
- **Don't call `setLocale` per request on a server.** An intl instance is shared by every request in the process, so `setLocale` in one request changes the locale of the others. Use `i18n.forLocale(locale)` (immutable, cached views), an instance per request, or `<IntlProvider locale>`.
- **Never pass request input as a namespace to a custom `load`.** Namespaces name modules or files your loader imports or fetches; take them from your code, not from a URL, header or body.

## Documentation

Start with [Getting started](https://github.com/Kentakoong/typedintl/wiki/Getting-Started). The full index is [wiki home](https://github.com/Kentakoong/typedintl/wiki).

- **Guides:** [Organizing translations](https://github.com/Kentakoong/typedintl/wiki/Organizing-Translations), [Message syntax](https://github.com/Kentakoong/typedintl/wiki/Message-Syntax), [Type safety](https://github.com/Kentakoong/typedintl/wiki/Type-Safety), [Formatting](https://github.com/Kentakoong/typedintl/wiki/Formatting), [Locale detection and routing](https://github.com/Kentakoong/typedintl/wiki/Locale-Detection-and-Routing), [Testing](https://github.com/Kentakoong/typedintl/wiki/Testing), [Error contract](https://github.com/Kentakoong/typedintl/wiki/Error-Contract)
- **Integrations:** [React](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-React), [React with Vite](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-React-and-Vite), [Next.js](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Next.js), [TanStack Start](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-TanStack-Start), [Node servers](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Node-Servers), [Forms](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Forms), [API errors](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-API-Errors)
- **Reference:** [Core](https://github.com/Kentakoong/typedintl/wiki/Core-Reference), [Formatters](https://github.com/Kentakoong/typedintl/wiki/Formatters-Reference), [Server](https://github.com/Kentakoong/typedintl/wiki/Server-Reference), [SEO](https://github.com/Kentakoong/typedintl/wiki/SEO-Reference), [Syntaxes](https://github.com/Kentakoong/typedintl/wiki/Syntax-Reference), [React](https://github.com/Kentakoong/typedintl/wiki/React-Reference), [Next.js](https://github.com/Kentakoong/typedintl/wiki/Next.js-Reference), [Errors](https://github.com/Kentakoong/typedintl/wiki/Errors-Reference), [Forms](https://github.com/Kentakoong/typedintl/wiki/Forms-Reference), [CLI](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference)
- **Tooling:** [CI](https://github.com/Kentakoong/typedintl/wiki/CI) and the [GitHub Action](https://github.com/Kentakoong/typedintl-action)
- **Help:** [FAQ](https://github.com/Kentakoong/typedintl/wiki/FAQ), [Troubleshooting](https://github.com/Kentakoong/typedintl/wiki/Troubleshooting), [Migrating](https://github.com/Kentakoong/typedintl/wiki/Migrating-to-typedintl) from next-intl, i18next and react-i18next, react-intl

## Examples

| Example                                                                                                      | What it shows                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| [`examples/nextjs-app-router`](https://github.com/Kentakoong/typedintl/tree/main/examples/nextjs-app-router) | Next.js App Router with localized routes, a `proxy.ts`, namespaces in server and client components, and a sitemap                  |
| [`examples/tanstack-start`](https://github.com/Kentakoong/typedintl/tree/main/examples/tanstack-start)       | TanStack Start with SSR, namespaces hydrated with the page and their preload hints, locale-aware server functions and typed routes |
| [`examples/react-vite`](https://github.com/Kentakoong/typedintl/tree/main/examples/react-vite)               | A client-rendered React app with namespaces loaded per locale, a lazy component and its words, and forms                           |
| [`examples/node-hono`](https://github.com/Kentakoong/typedintl/tree/main/examples/node-hono)                 | A Hono API with locale detection, namespaces on Node and translated errors                                                         |

## Related packages

| Package                                                                            | Description                                                                     |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [`@typedintl/cli`](https://github.com/Kentakoong/typedintl/tree/main/packages/cli) | `typedintl check`, `compile`, `migrate`, `export`, `import` and a GitHub Action |

## License

MIT
