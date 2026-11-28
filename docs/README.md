# typedintl documentation

typedintl is a type-safe i18n library for TypeScript with no code generation: your catalogs are plain objects and TypeScript infers every key and parameter from them. These docs are for developers adding typedintl to an application (React, Next.js, TanStack Start or a Node server) and for teams that keep translations in files and work with translators.

New here? Read [Getting started](getting-started.md), then the guide for the thing you are building. Coming from another library? Start with [Migrating](migrating.md).

## Getting started

- [Getting started](getting-started.md): install, first catalog, first `t()`, the `as const` rule and the runtime defaults

## Guides

- [Organizing translations](guides/organizing-translations.md): file layouts, JSON versus TypeScript catalogs, nesting depth, key naming, plurals, namespaces, `composeCatalogs`, locale parity, lazy loading, dynamic keys, TMS workflow, ICU precompilation
- [Message syntax](guides/message-syntax.md): simple, ICU and i18next syntax, parameter inference, plurals per locale, rich text
- [Type safety](guides/type-safety.md): exact params, `Register`, typed routes, `msg` descriptors, reading type errors
- [Formatting](guides/formatting.md): dates, numbers, currency, relative time, lists, plurals per locale and rich text
- [Locale detection and routing](guides/locale-detection-and-routing.md): detecting the locale, cookies and `Vary`, localized routes, `hreflang`, sitemaps
- [Testing](guides/testing.md): `createTestIntl`, components with providers, missing-key assertions, snapshots, the CLI in CI
- [Error contract](guides/error-contract.md): one typed registry of API error codes for the server (`createProblems`, RFC 9457) and the client (`createErrorClient`, `useErrorClient`), with messages checked at definition time

## Integrations

Frameworks:

- [React](integrations/react.md): `createReactIntl`, hooks, `T`, Suspense (framework independent)
- [React with Vite](integrations/react-vite.md): a client-rendered SPA
- [Next.js](integrations/nextjs.md): the App Router with server and client components, a proxy, localized `Link`, and routing without a locale prefix
- [TanStack Start](integrations/tanstack-start.md): SSR, server functions and routing
- [Node servers](integrations/node-servers.md): Hono, Express and plain Node

Libraries and protocols:

- [Forms](integrations/forms.md): React Hook Form, TanStack Form, Conform, Zod and Valibot
- [API errors](integrations/api-errors.md): RFC 9457, tRPC, GraphQL, gRPC-Web and the message-key convention

Other backend languages (code generated from the error contract):

- [Go](integrations/go.md): `gen errors --lang go`, typed constructors and `WriteProblem` for `net/http`, Gin and Echo
- [Python](integrations/python.md): `gen errors --lang py`, stdlib-only constructors and `problem_response` for FastAPI

## Reference

One page per entry point: signatures, option tables with defaults and short examples.

| Import                                                   | Page                                                                                                             |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `typedintl`                                              | [Core](reference/typedintl.md): `defineI18n`, `glob`, `createIntl`, `IntlInstance`, `t`, `msg`, `createTestIntl` |
| `typedintl/config`                                       | [Core](reference/typedintl.md#typedintlconfig): `defineConfig` for `typedintl.config.ts`                         |
| `typedintl/intl`                                         | [Formatters](reference/intl.md)                                                                                  |
| `typedintl/server`                                       | [Server](reference/server.md): locale detection, request scope, `Vary`                                           |
| `typedintl/server/hono`                                  | [Server](reference/server.md#typedintlserverhono): Hono `i18nMiddleware`                                         |
| `typedintl/seo`                                          | [SEO](reference/seo.md): localized routes, `hreflang`, sitemaps, `lang` and `dir`                                |
| `typedintl/syntax/icu`, `.../icu/runtime`, `.../i18next` | [Syntaxes](reference/syntax.md)                                                                                  |
| `typedintl/providers/react`                              | [React](reference/react.md)                                                                                      |
| `typedintl/providers/tanstack-start`                     | [React](reference/react.md#tanstack-start): `localeMiddleware`                                                   |
| `typedintl/providers/next`                               | [Next.js](reference/next.md): client and server entries                                                          |
| `typedintl/next`                                         | [Next.js](reference/next.md#createproxyi18n-options): `createProxy`                                              |
| `typedintl/errors`                                       | [Errors](reference/errors.md)                                                                                    |
| `typedintl/forms`                                        | [Forms](reference/forms.md)                                                                                      |
| `@typedintl/cli`                                         | [CLI](reference/cli.md): commands, flags, config schema, rules, exit codes                                       |

### Framework presets

Each preset takes the `defineI18n()` result. These are the canonical imports; there are no aliases.

| Framework      | Import                               | What it adds                                                                                                        |
| -------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Hono           | `typedintl/server/hono`              | `i18nMiddleware(i18n)` (locale per request, `Vary`, `Content-Language`) and `problemHandler(problems)`.             |
| Next.js        | `typedintl/providers/next`           | `createNextIntl(i18n, options)`: server and client builds, `Link`, routes, `getErrorClient` / `useErrorClient`.     |
| Next.js proxy  | `typedintl/next`                     | `createProxy(i18n, { routes })` for `proxy.ts`. A separate entry so the proxy bundle has no React or `next/*` code. |
| TanStack Start | `typedintl/providers/tanstack-start` | `localeMiddleware(i18n)` for `start.ts`.                                                                            |
| React (SPA)    | `typedintl/providers/react`          | `defineI18n` with bound hooks and `useErrorClient`.                                                                 |

## Tooling

- [CI](tooling/ci.md): running the checker in CI, SARIF and `compile --check`
- [CLI reference](reference/cli.md): `check`, `compile`, `migrate`, `export`, `import`

## Examples

Runnable apps live in the repository's `examples/` folder: `nextjs-app-router`, `tanstack-start`, `react-vite` and `node-hono`. See the [repository README](../README.md#examples). The integration guides above are generated from them, so every snippet is type-checked. `go-api` serves the same error contract from Go with generated code.

## Help and background

- [FAQ](faq.md): why `as const`, JSON versus TypeScript, bundle size, SSR, comparisons with other libraries
- [Troubleshooting](troubleshooting.md): limits, runtime messages, slow type-checking, module setup
- [Migrating](migrating.md): from next-intl, i18next and react-i18next, react-intl
- Decision records: [no codegen](adr/0001-no-codegen-types-from-as-const-catalogs.md), [bundled shared package](adr/0002-bundle-shared-internal-package.md), [in-house locale matcher](adr/0003-in-house-locale-matcher.md), [a missing key returns the key](adr/0004-missing-key-returns-the-key.md), [ESM only, Node 22](adr/0005-esm-only-node-22.md), [errors and forms as subpaths](adr/0006-keep-errors-and-forms-as-subpaths.md)
