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
- **A CLI** (`@typedintl/cli`) that checks catalogs for missing, unused and inconsistent keys and migrates from i18next and next-intl, plus a [GitHub Action](https://github.com/Kentakoong/typedintl-action) that turns its findings into pull request annotations.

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

That is the whole setup: `t("hello")` without `name` is a compile error, and so is a misspelled key. Add a `typedintl.config.ts` for more locales (the CLI reads it too), `syntax: icuSyntax` for ICU plurals, and `errors: bindErrors(apiErrors)` for a typed error contract shared by your server and client. See [Getting started](https://github.com/Kentakoong/typedintl/wiki/Getting-Started), the [error contract guide](https://github.com/Kentakoong/typedintl/wiki/Error-Contract) and the [examples](examples), and the [FAQ](https://github.com/Kentakoong/typedintl/wiki/FAQ#why-do-i-have-to-write-as-const).

An ICU app can import `defineI18n` (or `createIntl`) from `@typedintl/core/syntax/icu` instead: its `syntax` defaults to `icuSyntax`, so the built-in simple syntax stays out of the bundle (about 0.6 KB gzip less). With React, `createReactI18n` adds the bound hooks that `defineI18n` from `@typedintl/core/providers/react` returns:

```tsx
import { createReactI18n } from "@typedintl/core/providers/react";
import { defineI18n } from "@typedintl/core/syntax/icu";

export const i18n = createReactI18n(
  defineI18n({ messages: { items: "{count, plural, one {# item} other {# items}}" } }),
);
export const { IntlProvider, useTranslations } = i18n;
```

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

## How it compares

<!-- comparison:start -->

Measured on 2026-12-19 at `aa65ece` with Node v24.22.0 (5 rounds). Compare rows within this run. A dash means the benchmark has no result for that cell.

| Library                           | Plural calls/s | Interpolation calls/s | Runtime gzip | Extra tsc time, 2,000 keys |
| --------------------------------- | -------------: | --------------------: | -----------: | -------------------------: |
| typedintl (namespace modules)     |          9.31M |                 10.8M |      21.6 kB |                     210 ms |
| typedintl (simple syntax)         |          8.37M |                 6.77M |       4.9 kB |                     142 ms |
| typedintl (ICU, runtime parser)   |          8.91M |                 10.2M |      16.0 kB |                     226 ms |
| typedintl (ICU, precompiled)      |          8.31M |                 9.97M |       8.1 kB |                          — |
| i18next                           |           646K |                 1.04M |      16.6 kB |                     626 ms |
| use-intl (next-intl core)         |          1.04M |                 2.70M |      14.8 kB |                     567 ms |
| Paraglide JS (compiled functions) |          2.15M |                 35.9M |       4.6 kB |                     108 ms |
| typesafe-i18n                     |          3.92M |                 8.35M |       1.3 kB |                      78 ms |

<!-- comparison:end -->

The runtime size includes a minimal catalog. The [full results](benchmarks/README.md) also measure 200 messages in two locales, memory use and cold starts. See [How typedintl compares](https://github.com/Kentakoong/typedintl/wiki/How-typedintl-Compares) for guidance on choosing a library.

## Benchmarks

typedintl is compared with i18next, @formatjs/intl, use-intl, Lingui, Paraglide JS, typesafe-i18n and rosetta on runtime speed, bundle size, memory and type-checking cost. Every library must produce identical output before it is timed. The [benchmarks](benchmarks/README.md) page has the bundle, memory and type-checking charts, the methodology, and the limits of each measurement.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="benchmarks/charts/runtime-dark.svg">
  <img alt="Runtime speed of each library in each scenario, as a heatmap labelled with calls per second" src="benchmarks/charts/runtime-light.svg" width="100%">
</picture>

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

| Example                                                    | What it shows                                                                                                                      |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| [`examples/nextjs-app-router`](examples/nextjs-app-router) | Next.js App Router with localized routes, a `proxy.ts`, namespaces in server and client components, and a sitemap                  |
| [`examples/tanstack-start`](examples/tanstack-start)       | TanStack Start with SSR, namespaces hydrated with the page and their preload hints, locale-aware server functions and typed routes |
| [`examples/react-vite`](examples/react-vite)               | A client-rendered React app with namespaces loaded per locale, a lazy component and its words, and forms                           |
| [`examples/node-hono`](examples/node-hono)                 | A Hono API with locale detection, namespaces on Node and translated errors                                                         |

## Packages

| Package                                 | Description                                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [`@typedintl/core`](packages/typedintl) | The library                                                                                                                                |
| [`@typedintl/cli`](packages/cli)        | `typedintl check`, `compile`, `migrate`, `export`, `import`, `gen errors`, `contract`, `import-registry`, and the Vite and Next.js plugins |

`@typedintl/shared` is an internal package that is bundled into both and is never published.

## Development

```bash
corepack enable   # uses the pnpm version pinned in package.json
pnpm install
pnpm verify       # format, build, lint, typecheck, tests, type tests, size budgets
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full workflow and [SECURITY.md](SECURITY.md) to report a vulnerability.

## License

[MIT](LICENSE)
