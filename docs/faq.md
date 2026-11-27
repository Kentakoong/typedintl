# FAQ

Short answers, with a link to where the detail lives. For error messages and setup problems see [Troubleshooting](troubleshooting.md).

## Design

### Why do I have to write `as const`?

TypeScript only keeps the exact text of a string when the object is `as const` (or otherwise literal). Without it `{ greeting: "Hello {name}" }` has the type `{ greeting: string }`, so the compiler cannot see the `{name}` placeholder. Keys are still checked; parameters are not. Write the default catalog with `as const` and type every other locale with `LocaleShape<typeof en>`; the second rule makes a missing or extra key a compile error. See [Getting started](getting-started.md#typing-rules-for-catalogs) and the [decision record](adr/0001-no-codegen-types-from-as-const-catalogs.md).

### Do I need code generation or a build plugin?

No. There is no generator, watch process, plugin or generated `.d.ts`. TypeScript computes keys and parameters from your catalog objects, so it works with any bundler and runtime.

### JSON or TypeScript catalogs?

Use `.ts` modules with `as const` when you want parameter types: that is where the compiler can read the message text. JSON imports widen every message to `string`, so keys are checked but params are not. If your translators or tooling need JSON, keep it and let `typedintl check` validate placeholders, ICU syntax and plural categories in CI, or convert with `typedintl migrate --from json --to ts`. See [Organizing translations](guides/organizing-translations.md).

### Which message syntax should I use?

Start with the default **simple** syntax (`{name}` placeholders and `<tag>` rich text) if you have no plurals beyond a few `t.match` cases. Use **ICU** (`typedintl/syntax/icu`) for plurals, selects and formatted numbers and dates; precompile it with `typedintl compile` to keep the parser out of the bundle. Use **i18next** syntax (`{{name}}`, `_one`/`_other` keys) when migrating an i18next catalog. See [Message syntax](guides/message-syntax.md).

### Why does `t()` return the key for a missing translation?

Because a missing message at runtime means the catalog and the code drifted, and a blank or a crash is worse than a visible key: the key is searchable, obvious to testers and safe to render. Set `missing: "empty"` or a function to change it, and use `onMissing` to log. Types and `typedintl check` catch most misses long before runtime. See the [decision record](adr/0004-missing-key-returns-the-key.md) and [Defaults at a glance](getting-started.md#defaults-at-a-glance).

### How deep can keys nest?

Eight levels are typed. Below that, the key union contains a visible `[typedintl] nesting deeper than 8 levels is not typed` marker instead of silently losing keys. Most catalogs stay within three or four levels. See [Troubleshooting](troubleshooting.md#nesting-deeper-than-8-levels-is-not-typed).

### Can I build keys dynamically?

Yes, with a cast or by narrowing to a union of literal keys (``t(`language.${locale}`)`` type-checks when `locale` is a union of literals). Fully dynamic keys cannot be checked by the compiler; use `intl.has(key)` to test existence, and list the prefixes in `dynamicPrefixes` so `typedintl check` does not report them as unused. See [Organizing translations](guides/organizing-translations.md#dynamic-keys).

### Is it ESM only?

Yes. There is no CommonJS build. Use `"type": "module"` or a bundler. Node 22.12 or newer is required. See the [decision record](adr/0005-esm-only-node-22.md).

## Size and performance

### How big is it?

The core `createIntl` is about 2.8 KB gzipped, and every feature is a separate subpath import that you only pay for when you import it. Examples: the React bindings add about 1.2 KB, the ICU parser about 11 KB, the precompiled ICU runtime (no parser) about 2.9 KB. The full table is in the [README](../README.md#subpath-exports), and CI enforces a budget per entry with `pnpm check:sizes`.

### Is ICU too heavy for the browser?

Most of the ICU entry is the message parser. If your catalogs are known at build time, run `typedintl compile` and use `createICURuntimeSyntax` from `typedintl/syntax/icu/runtime`: the parser stays out of the bundle and messages format identically. See [Precompiling ICU messages](guides/message-syntax.md#precompiling-icu-messages).

### Type-checking got slow. What do I do?

Scope `t` (`t.scope("checkout")`, `useTranslations("checkout")`) so keys are checked against one subtree, keep messages simple, and split catalogs by feature with `composeCatalogs`. [Troubleshooting](troubleshooting.md#type-checking-is-slow) has the measurement steps.

## Rendering

### Does it work with server rendering and hydration?

Yes. The locale must be the same on the server and the client for the first render: take it from the URL (or a cookie read on the server) and pass it to the provider. Relative times need a shared `now`. See [SSR and hydration](integrations/nextjs.md#ssr-and-hydration) and [Formatting](guides/formatting.md#server-rendering-and-hydration).

### Does it support React Server Components and the Next.js App Router?

Yes: `typedintl/providers/next` resolves to a server build in Server Components (`getTranslations`, `getLocale`, `setRequestLocale`) and to a client build elsewhere (`useTranslations`, `IntlProvider`), with the same export names. See [Next.js](integrations/nextjs.md).

### Do I have to put the locale in the URL?

No. `prefixMode: "never"` plus a cookie or header is supported; the trade-offs are explained in [Without locale-prefixed routing](integrations/nextjs.md#without-locale-prefixed-routing). For public sites, a locale in the URL is better for SEO.

### Which frameworks and runtimes work?

The core, `intl`, `errors`, `forms`, `seo` and the syntaxes are framework independent and use standard `Intl` and Web APIs. Providers exist for React and Next.js; TanStack Start, Vite, Hono, Express and Fastify have [guides](README.md#integrations). `runWithLocale` and `createLocaleMiddleware` use `AsyncLocalStorage`, so they need a runtime that provides it (Node, Bun, Deno with Node compatibility, Cloudflare Workers with `nodejs_compat`). The rest of `typedintl/server` is plain `Request`/`Headers` code.

### How do I load locales lazily?

Pass `load` to `createIntl` and call `intl.setLocale(locale)` or `intl.preloadLocale(locale)`; namespaces load with `loadNamespace`. Make sure the locale is loaded before hydration. See [Organizing translations](guides/organizing-translations.md#lazy-loading-locales-and-namespaces).

## Workflow

### How do I add a locale?

Add a catalog typed with `LocaleShape<typeof en>` (the compiler lists every missing key), register it in `locales`, and add it to the `locales` of your route and detection configuration. `typedintl check` reports missing keys, placeholder mismatches and missing plural categories for it.

### How do translators work with typedintl?

Export a catalog to PO or XLIFF with `typedintl export`, translate it in your tool, and import it back with `typedintl import`. The round trip keeps keys and nesting intact. See [Working with translators](guides/organizing-translations.md#working-with-translators) and the [CLI reference](reference/cli.md#typedintl-export-and-import).

### How do I test components that use translations?

Use `createTestIntl` and wrap the component in an `IntlProvider`; assert on `intl.missing` to catch missing keys. See [Testing](guides/testing.md).

### How do I translate API errors and form validation?

`typedintl/errors` turns RFC 9457, GraphQL, gRPC-Web, tRPC/Zod and plain `{ code }` errors into translated messages; `typedintl/forms` does the same for Zod, Valibot, React Hook Form, TanStack Form and Conform. See [API errors](integrations/api-errors.md) and [Forms](integrations/forms.md).

## Comparisons

These are summaries of design differences, not feature checklists: each library evolves, so check its own docs for the current state.

### How is it different from i18next and react-i18next?

i18next is a runtime-first framework with a large plugin ecosystem; typing it is an opt-in layer on top (resource type augmentation). typedintl is type-first: keys and parameters come from your catalog objects with no augmentation, there are no plugins to configure, and the runtime is small. You can keep i18next-style catalogs (`{{name}}`, `_one`/`_other`) through `typedintl/syntax/i18next`, or convert them to ICU with `typedintl migrate`. See [Migrating](migrating.md#from-i18next-and-react-i18next).

### How is it different from next-intl?

Both use ICU messages and both support the App Router. next-intl is Next.js specific and gets its types from a global message declaration; typedintl derives them from the instance you create, is usable outside Next.js (React, Node, any framework), and adds a CLI that checks catalogs in CI. API names are close (`useTranslations`, `getTranslations`, `setRequestLocale`). See [Migrating](migrating.md#from-next-intl).

### How is it different from react-intl (FormatJS) and Lingui?

react-intl and Lingui extract messages from source code at build time (a CLI plus a compiler or babel/SWC plugin), so the source text (or an id generated from it) is the key. typedintl goes the other way: the catalog is the source of truth, there is no extraction or plugin step, and the compiler checks every call. If you prefer messages written inline in components, an extraction-based library fits that style better. See [Migrating](migrating.md#from-react-intl-formatjs).

### Can I use it alongside another i18n library while I migrate?

Yes. Convert one namespace at a time: both libraries can run side by side because each typedintl instance is isolated and holds its own locale state. See [Migrating](migrating.md).
