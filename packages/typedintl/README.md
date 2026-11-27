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
- **Small.** The core is about 2.5 KB gzipped, and every feature is a separate subpath import.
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

## Quickstart

```ts
import { createIntl, type LocaleShape } from "typedintl";
import {
  createErrorResolver,
  structuredCodeAdapter,
  type VerifyErrorMessages,
} from "typedintl/errors";
import { icuSyntax } from "typedintl/syntax/icu";

const en = {
  inbox: "{count, plural, =0 {No messages} one {# message} other {# messages}}",
  errors: {
    auth: { expired: "Your session expired {minutes} minutes ago." },
    unknown: "Something went wrong.",
  },
} as const;
const fr: LocaleShape<typeof en> = {
  inbox: "{count, plural, =0 {Aucun message} one {# message} other {# messages}}",
  errors: {
    auth: { expired: "Votre session a expiré il y a {minutes} minutes." },
    unknown: "Une erreur est survenue.",
  },
};

const intl = createIntl({ defaultLocale: "en", locales: { en, fr }, syntax: icuSyntax });
intl.t("inbox", { count: 3 }); // "3 messages"
// @ts-expect-error count must be a number
intl.t("inbox", { count: "3" });
await intl.setLocale("fr");
intl.t("inbox", { count: 1 }); // "1 message"

// Compile-time check: the catalog translates every error code the API can return.
const covered: VerifyErrorMessages<typeof en, { "auth.expired": { minutes: number } }> = true;
const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });
resolver.resolve({ code: "auth.expired", params: { minutes: 5 } }).message; // "Votre session a expiré il y a 5 minutes."
```

Two rules make the types work: write the default catalog with `as const`, and type every other locale with `LocaleShape<typeof en>`. See Getting started ([docs/getting-started.md](https://github.com/Kentakoong/typedintl/blob/main/docs/getting-started.md)).

## Subpath exports

Sizes are minified plus gzip, measured by `pnpm check:sizes` on the built output, and enforced as budgets in CI. A dash means the entry is not part of the size budget.

| Import                      | What it gives you                                                                                              | Gzip                         |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `typedintl`                 | `createIntl` (2.5 KB alone), `createTestIntl`, `msg`, `composeCatalogs`, `variableList`, `simpleSyntax`, types | 2.8 KB                       |
| `typedintl/intl`            | Locale-bound formatters (numbers, dates, relative time, lists, collation, graphemes)                           | 1.9 KB                       |
| `typedintl/server`          | `detectLocale`, `createLocaleMiddleware`, `runWithLocale`, `Vary` and cookie helpers                           | 3.4 KB                       |
| `typedintl/seo`             | `defineLocalizedRoutes`, `getSeoMetadata`, `getSitemapEntries`, `getLocaleInfo`                                | 2.6 KB                       |
| `typedintl/syntax/icu`      | `icuSyntax`, `createICUSyntax`, `parseICU`                                                                     | 11.2 KB                      |
| `typedintl/syntax/i18next`  | `i18nextSyntax`                                                                                                | 0.7 KB                       |
| `typedintl/providers/react` | `createReactIntl`, `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useNow`                               | 1.1 KB                       |
| `typedintl/providers/next`  | `createNextIntl`, localized `Link` and navigation (server and client entries)                                  | 6.1 KB client, 5.7 KB server |
| `typedintl/errors`          | `createErrorResolver` and the five wire adapters (2.2 KB with one adapter)                                     | 2.2 KB                       |
| `typedintl/forms`           | Error maps and helpers for Zod, Valibot, TanStack Form, React Hook Form, Conform (core helpers)                | 1.7 KB                       |

`typedintl/providers/next` resolves to a server build under the `react-server` export condition and to a client build everywhere else. Both return the same shape, so one shared `i18n.ts` works in both module graphs.

## Documentation

- Getting started ([docs/getting-started.md](https://github.com/Kentakoong/typedintl/blob/main/docs/getting-started.md)): catalogs, `as const` and `LocaleShape`, defaults, lazy loading, testing
- Message syntax ([docs/syntax.md](https://github.com/Kentakoong/typedintl/blob/main/docs/syntax.md)): simple, ICU and i18next syntax, parameter inference, rich text
- React ([docs/react.md](https://github.com/Kentakoong/typedintl/blob/main/docs/react.md)): `createReactIntl`, hooks, `T`, Suspense
- Next.js ([docs/nextjs.md](https://github.com/Kentakoong/typedintl/blob/main/docs/nextjs.md)): App Router server and client split, middleware, `setRequestLocale`, root params, `Link`
- Server and SEO ([docs/server-and-seo.md](https://github.com/Kentakoong/typedintl/blob/main/docs/server-and-seo.md)): locale detection, cookies, `Vary`, localized routes, `hreflang`, sitemaps
- Typed errors ([docs/errors.md](https://github.com/Kentakoong/typedintl/blob/main/docs/errors.md)): adapters and the message-key convention
- Forms ([docs/forms.md](https://github.com/Kentakoong/typedintl/blob/main/docs/forms.md)): Zod, Valibot, TanStack Form, React Hook Form, Conform
- CLI ([docs/cli.md](https://github.com/Kentakoong/typedintl/blob/main/docs/cli.md)) and CI ([docs/ci.md](https://github.com/Kentakoong/typedintl/blob/main/docs/ci.md)): `typedintl check`, `migrate`, `export`, `import`, and the GitHub Action
- Migrating ([docs/migrating.md](https://github.com/Kentakoong/typedintl/blob/main/docs/migrating.md)): from next-intl, i18next and react-i18next, react-intl
- Troubleshooting ([docs/troubleshooting.md](https://github.com/Kentakoong/typedintl/blob/main/docs/troubleshooting.md)): type errors, the depth limit, slow type-checking
- [Glossary](https://github.com/Kentakoong/typedintl/blob/main/GLOSSARY.md) and [architecture decisions](https://github.com/Kentakoong/typedintl/tree/main/docs/adr)

## Related packages

| Package                    | Description                                                          |
| -------------------------- | -------------------------------------------------------------------- |
| [`@typedintl/cli`](../cli) | `typedintl check`, `migrate`, `export`, `import` and a GitHub Action |

## License

MIT
