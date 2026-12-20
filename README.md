# typedintl

Type-safe internationalization for TypeScript, React and Next.js. No code generation.

## Why typedintl

- **Typos fail the build.** Your messages are plain objects. TypeScript infers every key and every param from them, so a wrong key or a missing param fails `tsc`.
- **No codegen.** No generated `.d.ts` files and no watch process. Types come from your code, never from the optional build plugins.
- **Small.** The core (`createIntl`) is <!-- size:core -->4.6 KB<!-- /size:core --> gzipped, and every feature is a separate import.
- **Pluggable syntax.** Simple `{name}` placeholders by default, or ICU MessageFormat, or i18next style.

```text
error TS2769: No overload matches this call.
  Argument of type '"nav.hom"' is not assignable to parameter of type '"cart" | "greeting" | "nav.home"'.
```

## Install

```bash
pnpm add @typedintl/core
pnpm add -D @typedintl/cli # optional: the checker, migrator and build plugins
```

It needs Node.js 22.12+ and TypeScript 5.4+, and it is ESM only. `react`, `next` and `zod` are optional peers. See [all requirements](packages/typedintl/README.md#requirements).

## Quick example

```tsx
// i18n.ts
import { defineI18n } from "@typedintl/core/providers/react";
export const { IntlProvider, useTranslations, useLocale } = defineI18n({
  messages: { hello: "Hello, {name}!" }, // the default locale, "en"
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

That is the whole setup. `t("hello")` without `name` is a compile error, and so is a misspelled key. Next, read [Getting started](https://github.com/Kentakoong/typedintl/wiki/Getting-Started).

## Features

- **React** hooks, a provider and a `<T>` component.
- **Next.js App Router** with server and client entries, a localized `Link` and a `proxy.ts`.
- **TanStack Start and Node servers**, with locale detection and SEO helpers.
- **Namespaces**, so each page loads only the words it renders.
- **Rich text with typed tags**: `"Read the <a>terms</a>"` requires an `a` renderer.
- **Formatters** for numbers, dates, relative time and lists.
- **Typed API errors and form errors** for RFC 9457, GraphQL, gRPC-Web, tRPC, Zod and more.
- **Runtime safety nets** for data the types can't vouch for: params are checked in development and tests, and production never shows a raw key.
- **Test helpers**: translation mocks and a test instance that records misses.
- **A CLI** that checks catalogs in CI, migrates from i18next and next-intl, and precompiles ICU, plus a [GitHub Action](https://github.com/Kentakoong/typedintl-action).

## Documentation

The [wiki](https://github.com/Kentakoong/typedintl/wiki) has every guide and reference.

- **Start:** [Getting started](https://github.com/Kentakoong/typedintl/wiki/Getting-Started), [FAQ](https://github.com/Kentakoong/typedintl/wiki/FAQ), [Troubleshooting](https://github.com/Kentakoong/typedintl/wiki/Troubleshooting), [Migrating](https://github.com/Kentakoong/typedintl/wiki/Migrating-to-typedintl) from next-intl, i18next, react-i18next and react-intl
- **Guides:** [Organizing translations](https://github.com/Kentakoong/typedintl/wiki/Organizing-Translations), [Message syntax](https://github.com/Kentakoong/typedintl/wiki/Message-Syntax), [Type safety](https://github.com/Kentakoong/typedintl/wiki/Type-Safety), [Formatting](https://github.com/Kentakoong/typedintl/wiki/Formatting), [Locale detection and routing](https://github.com/Kentakoong/typedintl/wiki/Locale-Detection-and-Routing), [Testing](https://github.com/Kentakoong/typedintl/wiki/Testing), [Error contract](https://github.com/Kentakoong/typedintl/wiki/Error-Contract), [CI](https://github.com/Kentakoong/typedintl/wiki/CI)
- **Integrations:** [React](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-React), [React with Vite](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-React-and-Vite), [Next.js](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Next.js), [TanStack Start](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-TanStack-Start), [Node servers](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Node-Servers), [Forms](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Forms), [API errors](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-API-Errors)
- **Reference:** [Core](https://github.com/Kentakoong/typedintl/wiki/Core-Reference), [Formatters](https://github.com/Kentakoong/typedintl/wiki/Formatters-Reference), [Server](https://github.com/Kentakoong/typedintl/wiki/Server-Reference), [SEO](https://github.com/Kentakoong/typedintl/wiki/SEO-Reference), [Syntaxes](https://github.com/Kentakoong/typedintl/wiki/Syntax-Reference), [React](https://github.com/Kentakoong/typedintl/wiki/React-Reference), [Next.js](https://github.com/Kentakoong/typedintl/wiki/Next.js-Reference), [Errors](https://github.com/Kentakoong/typedintl/wiki/Errors-Reference), [Forms](https://github.com/Kentakoong/typedintl/wiki/Forms-Reference), [CLI](https://github.com/Kentakoong/typedintl/wiki/CLI-Reference)

## Packages

| Package                                 | What it is                                                               |
| --------------------------------------- | ------------------------------------------------------------------------ |
| [`@typedintl/core`](packages/typedintl) | The library. Its README lists every import with its size.                |
| [`@typedintl/cli`](packages/cli)        | The `typedintl` command (check, migrate, and more) and the build plugins |

`@typedintl/shared` is an internal package. It is bundled into both and never published.

## Examples

Runnable apps: [Next.js App Router](examples/nextjs-app-router), [TanStack Start](examples/tanstack-start), [React with Vite](examples/react-vite) and a [Hono API](examples/node-hono).

## Subpath exports

Every feature is its own import, with a size budget that CI enforces.

<details>
<summary>Every import and its size</summary>

Minified and gzipped, measured on the built output. A dash means the import adds no runtime code.

<!-- sizes:start -->

| Import                                     | What it gives you                                                                                                                                                                                                                                                                                                          | Gzip                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `@typedintl/core`                          | `defineI18n` (7.8 KB with `glob`), `createIntl` (4.6 KB alone), `messagesOf`, `msg`, `composeCatalogs`, `simpleSyntax`, `createMissingReporter` (0.5 KB), `escapingSyntax` (0.3 KB), the locale cookie for the browser or a cookie collector (`serializeLocaleCookie`, `clearLocaleCookie`, `localeCookie`: 0.8 KB), types | 9.6 KB                         |
| `@typedintl/core/config`                   | `defineConfig` for a `typedintl.config.ts` that the app and the CLI share                                                                                                                                                                                                                                                  | 0.2 KB                         |
| `@typedintl/core/intl`                     | Locale-bound formatters (numbers, dates, relative time, lists, collation, graphemes) and `selectPlural`                                                                                                                                                                                                                    | 2.5 KB                         |
| `@typedintl/core/server`                   | `detectLocale`, `resolveLocaleRoute`, `createLocaleMiddleware`, `runWithLocale`, `Vary` and cookie helpers                                                                                                                                                                                                                 | 5.1 KB                         |
| `@typedintl/core/server/hono`              | Hono `i18nMiddleware` and `problemHandler` (0.8 KB alone) for `createProblems` errors                                                                                                                                                                                                                                      | 4.7 KB                         |
| `@typedintl/core/seo`                      | `defineLocalizedRoutes`, `getSeoMetadata`, `getSitemapEntries`, `getLocaleInfo`, `getLocaleName`, `pathLocale` (the locale of a pathname, browser-safe: 0.4 KB alone)                                                                                                                                                      | 4.4 KB                         |
| `@typedintl/core/tabs`                     | `syncTabs`: a locale the user picks in one tab applies to the site's other tabs                                                                                                                                                                                                                                            | 0.6 KB                         |
| `@typedintl/core/syntax/icu`               | `icuSyntax`, `createICUSyntax`, `parseICU`, `formatMessage` (one message, outside an instance); `createIntl` and `defineI18n` defaulting to `icuSyntax`, without the simple syntax (`createIntl` precompiled: 7.2 KB, vs 7.8 KB from `@typedintl/core`)                                                                    | 11.6 KB                        |
| `@typedintl/core/syntax/icu/runtime`       | `registerCompiled`, the registry the Vite and Next.js plugins' catalog modules fill (no ICU parser)                                                                                                                                                                                                                        | 0.8 KB                         |
| `@typedintl/core/syntax/icu/precompiled`   | What the Vite and Next.js plugins alias `@typedintl/core/syntax/icu` to: the same API, reading messages they precompiled (no ICU parser); `formatMessage` (3.8 KB with the adapter)                                                                                                                                        | 3.8 KB                         |
| `@typedintl/core/syntax/icu/build`         | `packCompiled` and `ICU_PACKED_VERSION` for build tools (build time only)                                                                                                                                                                                                                                                  | –                              |
| `@typedintl/core/syntax/i18next`           | `i18nextSyntax`, `createI18nextSyntax`                                                                                                                                                                                                                                                                                     | 1.2 KB                         |
| `@typedintl/core/providers/react`          | `createReactIntl`, `createReactI18n`, `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useNow`; `defineI18n` (8.2 KB)                                                                                                                                                                                                 | 1.6 KB                         |
| `@typedintl/core/providers/next`           | `createNextIntl`, localized `Link` and navigation (server and client entries)                                                                                                                                                                                                                                              | 10.7 KB client, 11.6 KB server |
| `@typedintl/core/providers/tanstack-start` | `localeMiddleware` and `localeFunctionMiddleware` for TanStack Start requests and server functions, `localeStep` (the same decision as a step between an app's own); `setupNamespaceHydration` and `routeChunks` for namespaces                                                                                            | 7.2 KB                         |
| `@typedintl/core/namespace`                | `namespaces()` (namespaces imported from their catalog modules, each loading per locale), `createNamespaceSet`, `hydrateNamespaces`, `namespacePreloadLinks`: SSR hydration and preload hints; `readWordsWith`, `wordsFromAssets`, `wordsFromDirectory`: a server that reads the client build's words files                | 10.7 KB with `defineI18n`      |
| `@typedintl/core/namespace/chunks`         | `namespacePreloadLinks(namespaces)` bound to the build's chunk map, for the server's `<head>`; a stub that returns no links in the browser                                                                                                                                                                                 | 0.1 KB                         |
| `@typedintl/core/providers/next/proxy`     | `createProxy`: locale detection and redirects for a Next.js `proxy.ts` (or `middleware.ts`)                                                                                                                                                                                                                                | 4.2 KB                         |
| `@typedintl/core/errors`                   | Error contract: `defineErrors` (1.4 KB), `createProblems` (5.5 KB with the contract), `createErrorClient` (7.7 KB); `createErrorResolver` with one wire adapter (2.6 KB)                                                                                                                                                   | 1.4 to 7.7 KB                  |
| `@typedintl/core/forms`                    | Error maps and helpers for Zod, Valibot, TanStack Form, React Hook Form, Conform (core helpers)                                                                                                                                                                                                                            | 2.2 KB                         |
| `@typedintl/core/testing`                  | `createTranslationMock` / `createTypedTranslationMock` for component tests: echoes keys or fixture messages, renders tags, answers every translator member; `createTestIntl` (5.3 KB), an instance that records misses                                                                                                     | 1.9 KB                         |
| `@typedintl/core/schema/*`                 | JSON Schema for error registry files (`errors-registry-1.json`), for editors                                                                                                                                                                                                                                               | –                              |

<!-- sizes:end -->

</details>

## Benchmarks

The [benchmarks](benchmarks/README.md) compare typedintl with i18next, @formatjs/intl, use-intl, Lingui, Paraglide JS, typesafe-i18n and rosetta. Every library must produce the same output before it is timed. For help choosing, read [How typedintl compares](https://github.com/Kentakoong/typedintl/wiki/How-typedintl-Compares).

<details>
<summary>Summary table</summary>

<!-- comparison:start -->

Measured on 2026-12-20 at `a01bdf8` with Node v24.24.0 (5 rounds). Compare rows within a column: each column comes from one machine. A dash means the benchmark has no result for that cell.

| Library                           | Plural calls/s | Interpolation calls/s | Runtime gzip | Extra tsc time, 2,000 keys |
| --------------------------------- | -------------: | --------------------: | -----------: | -------------------------: |
| typedintl (namespace modules)     |          6.57M |                 7.56M |      21.6 kB |                     421 ms |
| typedintl (simple syntax)         |          6.76M |                 5.29M |       4.9 kB |                     249 ms |
| typedintl (ICU, runtime parser)   |          6.61M |                 7.36M |      16.0 kB |                     432 ms |
| typedintl (ICU, precompiled)      |          6.25M |                 6.96M |       8.1 kB |                          — |
| i18next                           |           294K |                  432K |      16.6 kB |                    1270 ms |
| use-intl (next-intl core)         |           544K |                 1.59M |      14.8 kB |                     901 ms |
| Paraglide JS (compiled functions) |          1.06M |                 26.2M |       4.6 kB |                     274 ms |
| typesafe-i18n                     |          1.82M |                 5.83M |       1.3 kB |                     154 ms |

<!-- comparison:end -->

The runtime size includes a minimal catalog. The [full results](benchmarks/README.md) also cover 200 messages in two locales, memory and cold starts.

</details>

## Security

Read the [security notes](packages/typedintl/README.md#security) before you put params into HTML or serve many requests from one instance. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Contributing

```bash
corepack enable # uses the pnpm version pinned in package.json
pnpm install
pnpm verify # format, build, lint, typecheck, tests, type tests, size budgets
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full workflow.

## License

[MIT](LICENSE)
