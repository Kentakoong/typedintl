# typedintl

Type-safe, lightweight internationalization for TypeScript, React and Next.js, with no code generation step.

Your catalogs are plain `as const` objects. TypeScript infers every key and every parameter from them, so a misspelled key, a missing parameter or a wrong argument type fails `tsc` instead of reaching production.

```text
error TS2769: No overload matches this call.
  Argument of type '"nav.hom"' is not assignable to parameter of type '"cart" | "greeting" | "nav.home"'.
```

- **No codegen.** No `.d.ts` generation, no build plugin, no watch process. Types come from your catalog objects.
- **Pluggable message syntax.** Simple `{name}` placeholders by default, ICU MessageFormat 1.0 through `typedintl/syntax/icu`, or i18next-style `{{name}}` and plural suffixes through `typedintl/syntax/i18next`.
- **Rich text** with typed tag renderers: `"Read the <a>terms</a>"` requires an `a` renderer.
- **Small.** The core is about 2.8 KB gzipped, and every feature is a separate subpath import.
- **Framework providers.** React hooks, a Next.js App Router integration with a server and a client entry, localized `Link` and navigation.
- **Server utilities.** Locale detection from the path, cookie and `Accept-Language`, `Vary` headers, localized routes, `hreflang` metadata and sitemap entries.
- **Typed errors.** Turn RFC 9457, GraphQL, gRPC-Web, tRPC/Zod and plain `{ code }` API errors into translated messages and form errors.
- **A CLI and a GitHub Action** (`@typedintl/cli`) that check catalogs for missing, unused and inconsistent keys, and migrate from i18next and next-intl.

## Install

```bash
pnpm add typedintl
# optional: the CI checker and migrator
pnpm add -D @typedintl/cli
```

`react`, `next` and `zod` are optional peer dependencies. Install them only if you use the matching subpath.

### Requirements

| Requirement | Version                                                           |
| ----------- | ----------------------------------------------------------------- |
| Node.js     | 22.12 or newer                                                    |
| TypeScript  | 5.0 or newer (verified on 5.6 to 7.0); `lib` of `es2022` or newer |
| Modules     | ESM only (`"type": "module"` or a bundler); no CommonJS build     |
| React       | 18 or 19 (optional)                                               |
| Next.js     | 14, 15 or 16 (optional)                                           |
| Zod         | 4 (optional, only for the Zod error maps)                         |

## Quick example

<!-- prettier-ignore -->
```tsx
// i18n.ts
import { defineI18n } from "typedintl/providers/react";
export const { IntlProvider, useTranslations, useLocale } = defineI18n({
  messages: { hello: "Hello, {name}!" }, // default locale "en", built-in simple syntax
  load: { de: { hello: "Hallo, {name}!" } },
});
// App.tsx
import { IntlProvider, useTranslations } from "./i18n";
function Hello() { const t = useTranslations(); return <p>{t("hello", { name: "Ada" })}</p>; }
export const App = () => <IntlProvider><Hello /></IntlProvider>;
```

That is the whole setup: `t("hello")` without `name` is a compile error, and so is a misspelled key. Add a `typedintl.config.ts` for more locales (the CLI reads it too), `syntax: icuSyntax` for ICU plurals, and `errors: bindErrors(apiErrors)` for a typed error contract shared by your server and client. See [Getting started](https://github.com/Kentakoong/typedintl/blob/main/docs/getting-started.md), the [error contract guide](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/error-contract.md) and the [examples](https://github.com/Kentakoong/typedintl/blob/main/examples), and the [FAQ](https://github.com/Kentakoong/typedintl/blob/main/docs/faq.md#why-do-i-have-to-write-as-const).

## Subpath exports

Sizes are minified plus gzip, measured by `pnpm check:sizes` on the built output, and enforced as budgets in CI. A dash means the entry is not part of the size budget.

| Import                         | What it gives you                                                                                                                                                        | Gzip                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `typedintl`                    | `defineI18n` (5.6 KB with `glob`), `createIntl` (2.8 KB alone), `createTestIntl`, `msg`, `composeCatalogs`, `simpleSyntax`, types                                        | 5.8 KB                       |
| `typedintl/intl`               | Locale-bound formatters (numbers, dates, relative time, lists, collation, graphemes)                                                                                     | 2.0 KB                       |
| `typedintl/server`             | `detectLocale`, `createLocaleMiddleware`, `runWithLocale`, `Vary` and cookie helpers                                                                                     | 3.4 KB                       |
| `typedintl/seo`                | `defineLocalizedRoutes`, `getSeoMetadata`, `getSitemapEntries`, `getLocaleInfo`                                                                                          | 2.8 KB                       |
| `typedintl/syntax/icu`         | `icuSyntax`, `createICUSyntax`, `parseICU`                                                                                                                               | 11.2 KB                      |
| `typedintl/syntax/icu/runtime` | `createICURuntimeSyntax` for messages precompiled by `typedintl compile` (no ICU parser)                                                                                 | 2.9 KB                       |
| `typedintl/syntax/i18next`     | `i18nextSyntax`                                                                                                                                                          | 0.6 KB                       |
| `typedintl/providers/react`    | `createReactIntl`, `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useNow`                                                                                         | 1.2 KB                       |
| `typedintl/providers/next`     | `createNextIntl`, localized `Link` and navigation (server and client entries)                                                                                            | 6.7 KB client, 6.3 KB server |
| `typedintl/errors`             | Error contract: `defineErrors` (1.3 KB), `createProblems` (4.5 KB with the contract), `createErrorClient` (5.9 KB); `createErrorResolver` with one wire adapter (2.4 KB) | 1.3 to 5.9 KB                |
| `typedintl/forms`              | Error maps and helpers for Zod, Valibot, TanStack Form, React Hook Form, Conform (core helpers)                                                                          | 1.8 KB                       |

`typedintl/providers/next` resolves to a server build under the `react-server` export condition and to a client build everywhere else. Both return the same shape, so one shared `i18n.ts` works in both module graphs.

## Documentation

Start with [Getting started](https://github.com/Kentakoong/typedintl/blob/main/docs/getting-started.md). The full index is [docs/README.md](https://github.com/Kentakoong/typedintl/blob/main/docs/README.md).

- **Guides:** [Organizing translations](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/organizing-translations.md), [Message syntax](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/message-syntax.md), [Type safety](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/type-safety.md), [Formatting](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/formatting.md), [Locale detection and routing](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/locale-detection-and-routing.md), [Testing](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/testing.md), [Error contract](https://github.com/Kentakoong/typedintl/blob/main/docs/guides/error-contract.md)
- **Integrations:** [React](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/react.md), [React with Vite](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/react-vite.md), [Next.js](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/nextjs.md), [TanStack Start](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/tanstack-start.md), [Node servers](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/node-servers.md), [Forms](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/forms.md), [API errors](https://github.com/Kentakoong/typedintl/blob/main/docs/integrations/api-errors.md)
- **Reference:** [Core](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/typedintl.md), [Formatters](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/intl.md), [Server](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/server.md), [SEO](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/seo.md), [Syntaxes](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/syntax.md), [React](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/react.md), [Next.js](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/next.md), [Errors](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/errors.md), [Forms](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/forms.md), [CLI](https://github.com/Kentakoong/typedintl/blob/main/docs/reference/cli.md)
- **Tooling:** [CI](https://github.com/Kentakoong/typedintl/blob/main/docs/tooling/ci.md) and the [GitHub Action](https://github.com/Kentakoong/typedintl-action)
- **Help:** [FAQ](https://github.com/Kentakoong/typedintl/blob/main/docs/faq.md), [Troubleshooting](https://github.com/Kentakoong/typedintl/blob/main/docs/troubleshooting.md), [Migrating](https://github.com/Kentakoong/typedintl/blob/main/docs/migrating.md) from next-intl, i18next and react-i18next, react-intl

## Examples

| Example                                                                                                      | What it shows                                                                         |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| [`examples/nextjs-app-router`](https://github.com/Kentakoong/typedintl/tree/main/examples/nextjs-app-router) | Next.js App Router with localized routes, middleware and server and client components |
| [`examples/tanstack-start`](https://github.com/Kentakoong/typedintl/tree/main/examples/tanstack-start)       | TanStack Start with SSR, server functions and typed routes                            |
| [`examples/react-vite`](https://github.com/Kentakoong/typedintl/tree/main/examples/react-vite)               | A client-rendered React app with lazy-loaded locales                                  |
| [`examples/node-hono`](https://github.com/Kentakoong/typedintl/tree/main/examples/node-hono)                 | A Hono API with locale detection and translated errors                                |

## Related packages

| Package                                                                            | Description                                                                     |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [`@typedintl/cli`](https://github.com/Kentakoong/typedintl/tree/main/packages/cli) | `typedintl check`, `compile`, `migrate`, `export`, `import` and a GitHub Action |

## License

MIT
