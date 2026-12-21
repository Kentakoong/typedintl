# @typedintl/core

Type-safe internationalization for TypeScript, React and Next.js. No code generation.

- **Typos fail the build.** TypeScript infers every key and every param from your messages, so a wrong key or a missing param fails `tsc`.
- **No codegen.** No generated `.d.ts` files and no watch process.
- **Small.** The core (`createIntl`) is <!-- size:core -->5.2 KB<!-- /size:core --> gzipped, and every feature is a separate import.
- **Pluggable syntax.** Simple `{name}` placeholders by default, or ICU MessageFormat, or i18next style.

## Install

```bash
pnpm add @typedintl/core
pnpm add -D @typedintl/cli # optional: the checker, migrator and build plugins
```

`react`, `next` and `zod` are optional peer dependencies. Install them only if you use the matching import.

### Requirements

| Requirement        | Version                                                                               |
| ------------------ | ------------------------------------------------------------------------------------- |
| Node.js            | 22.12 or newer (22.18 or newer for the CLI to load `typedintl.config.ts`)             |
| TypeScript         | 5.4 or newer, with a `lib` of `es2022` or newer                                       |
| `moduleResolution` | `bundler`, `node16` or `nodenext`                                                     |
| Modules            | ESM only. CommonJS code can still `require()` the packages on these Node versions     |
| React              | 18 or 19 (optional). `useTranslations(promise)` needs React 19                        |
| Next.js            | 14, 15 or 16 (optional). The CLI's `withTypedintl()` plugin needs Next 15.5+ or 16.4+ |
| Zod                | 4 (optional, only for the Zod error maps)                                             |

## Quick start

Write your messages as a plain object, create an instance, and call `t`.

```ts
import { createIntl } from "@typedintl/core";

const en = { greeting: "Hello, {name}!", nav: { home: "Home" } } as const;
const de = { greeting: "Hallo, {name}!", nav: { home: "Start" } };

const intl = createIntl({ defaultLocale: "en", locales: { en, de } });

intl.t("greeting", { name: "Ada" }); // "Hello, Ada!"
intl.t("nav.home"); // "Home"
// @ts-expect-error: "nav.hom" is not a key
intl.t("nav.hom");

await intl.setLocale("de");
```

Next, read [Getting started](https://github.com/Kentakoong/typedintl/wiki/Getting-Started).

## ICU and other syntaxes

Pass a syntax to use ICU plurals or i18next-style messages. To keep the simple syntax out of the bundle, import `defineI18n` from `@typedintl/core/syntax/icu`.

```ts
import { defineI18n } from "@typedintl/core/syntax/icu";

export const i18n = defineI18n({
  messages: { inbox: "{count, plural, one {# message} other {# messages}}" },
});
i18n.intl.t("inbox", { count: 2 }); // "2 messages"
```

The CLI's build plugins precompile ICU, so the parser stays out of the browser bundle. See [Message syntax](https://github.com/Kentakoong/typedintl/wiki/Message-Syntax).

### What each param takes

A call's params are typed from the message, so a value of the wrong type fails the type check:

| In the message                                           | The param is                                   |
| -------------------------------------------------------- | ---------------------------------------------- |
| `{name}`                                                 | a `string`                                     |
| `{n, number}`, `{n, plural, …}`, `{n, selectordinal, …}` | a `number`                                     |
| `{d, date}`, `{d, time}`                                 | a `Date` or a `number` (epoch milliseconds)    |
| `{kind, select, …}`                                      | one of its cases; any `string` with an `other` |
| `<tag>…</tag>`, `<tag/>`                                 | a function that renders the tag                |

A plain `{name}` takes a string only, so `t("chapterCompleted", { title: 1 })` is an error for `"Completed {title}"`. Write a number as `{n, number}` or a plural, which format it for the reader's language (`1,234.5` in English, `1.234,5` in German). For a number that must print as it is (a year, an order number), pass `String(n)`. The simple syntax has no number format: pass a number already formatted (`createIntlFormatters` from `@typedintl/core/intl`) or `String(n)`.

```ts
import { createIntl } from "@typedintl/core";
import { icuSyntax } from "@typedintl/core/syntax/icu";

const en = {
  chapterCompleted: "Completed {title}",
  points: "You have {points, number} points",
  order: "Order {id}",
} as const;
const { t } = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });

t("chapterCompleted", { title: "Chapter 1" });
// @ts-expect-error -- a plain {title} takes a string
t("chapterCompleted", { title: 1 });
t("points", { points: 12500 }); // "You have 12,500 points"
t("order", { id: String(20481) }); // "Order 20481"
```

An argument a message both formats and prints plain keeps the formatted type: `count` is a `number` in `{count, plural, one {{count} item} other {{count} items}}`. In i18next style a plain `{{name}}` takes a string; `{{count}}` takes a string or a number, and a number through a plural key. Messages of an error registry are checked against each param's declared type instead, and there `{n}` still prints a number param.

These are the types only. At run time a number passed to `{name}` still prints (ICU formats it as `{name, number}` does, the other syntaxes print it as it is), as [the run-time check](#missing-messages-and-bad-params) describes.

Text outside any instance, such as an error page, a Worker or an email, can still use plurals and quoting: `formatMessage` formats one catalog message in one locale, with values typed from the message. Pass `{ escape: true }` when the result becomes HTML. Tag renderers must return strings. It never throws: a message it cannot format comes back as it is.

```ts
// src/locales/en/errors.ts
import { defineMessages } from "@typedintl/core";
export default defineMessages({
  fatal: "{count, plural, one {# error} other {# errors}} stopped {app}",
});

// fatal-page.ts
import { defaultWords } from "@typedintl/core";
import { formatMessage } from "@typedintl/core/syntax/icu";
import errors from "#locales/errors";

// Under the build plugins, load the words first: `await i18n.preload("en", { namespaces: [errors] })`.
const words = defaultWords(errors);
formatMessage(words.fatal, { count: 2, app: "Checkout" }, "en"); // "2 errors stopped Checkout"
```

Pass catalog text, not text written inline: the build plugins compile only catalog messages and leave the parser out, so an inline ICU message comes back unformatted (with a development warning). Without the plugins, as in a plain Node script, an inline message works too: `formatMessage("{n, plural, one {# file} other {# files}}", { n: 3 }, "en")`.

## React

`defineI18n` from `@typedintl/core/providers/react` returns a provider and hooks already bound to your messages.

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

With ICU, wrap the instance yourself: `createReactI18n(defineI18n(...))`, with `defineI18n` from `@typedintl/core/syntax/icu`. See [React](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-React).

## Next.js

`createNextIntl` gives you `getTranslations` for Server Components and `useTranslations` for Client Components. One shared `i18n.ts` works in both.

```tsx
// i18n.ts
import { defineI18n } from "@typedintl/core";
import { createNextIntl } from "@typedintl/core/providers/next";

export const i18n = defineI18n({
  messages: { title: "Welcome" },
  load: { de: { title: "Willkommen" } },
});
export const { getTranslations, useTranslations, IntlProvider, Link } = createNextIntl(i18n);

// app/[locale]/page.tsx
import { getTranslations } from "../../i18n";
export default async function Page() {
  const t = await getTranslations();
  return <h1>{t("title")}</h1>;
}
```

`createProxy` from `@typedintl/core/providers/next/proxy` detects the locale and redirects in a `proxy.ts`. See [Next.js](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Next.js).

## Servers

One instance serves every request. Use `i18n.forLocale(locale)` for a view fixed to the request's locale.

```ts
import { defineI18n } from "@typedintl/core";
import { detectLocale } from "@typedintl/core/server";

const i18n = defineI18n({
  messages: { hello: "Hello, {name}!" },
  load: { de: { hello: "Hallo, {name}!" } },
});

export function handle(request: Request): Response {
  // Reads the path, then the cookie, then Accept-Language.
  const locale = detectLocale(request, {
    locales: i18n.locales,
    defaultLocale: i18n.defaultLocale,
  });
  const { t } = i18n.forLocale(locale);
  return new Response(t("hello", { name: "Ada" }));
}
```

With Hono, `i18nMiddleware(i18n)` from `@typedintl/core/server/hono` does this for you and sets `c.var.t`.

When every page URL starts with the locale, the middleware can route too: pass `redirect: true` (and `basePath` for an app served under a path) to `createLocaleMiddleware`, Hono's `i18nMiddleware` or TanStack Start's `localeMiddleware`. `/admin/courses` then redirects to `/admin/th/courses` for a Thai reader, while `ignoredPaths` such as `/api` are left alone. A `preferred` function of the request (an account's language) wins over the path, the cookie and `Accept-Language`; one that throws, rejects or answers something other than a locale string is logged and ignored, so detection decides.

```ts
import { createLocaleMiddleware } from "@typedintl/core/server";

export const withLocale = createLocaleMiddleware({
  locales: ["en", "th"],
  defaultLocale: "en",
  basePath: "/admin",
  redirect: true,
  ignoredPaths: ["/api"], // files (`/favicon.ico`, `/assets/app.js`) are skipped anyway
  preferred: (request) => request.headers.get("x-account-locale"),
});
```

Files are told by extension: images, fonts, audio and video, archives, documents (`.pdf`, `.docx`, `.md`), data and feeds (`.json`, `.csv`, `.xml`, `.yaml`, `.rss`, `.ics`), `.map`, `.webmanifest`, and `/.well-known/...` are skipped. Any other dot belongs to a page.

**Known limits.** A page path that ends in one of those extensions (`/tags/vue.js`) is treated as a file and never redirected: pass a function as `ignoredPaths` to decide for yourself. The cookie's `sameSite` is case-sensitive: `Lax`, `Strict` or `None`.

See [Node servers](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-Node-Servers) and [TanStack Start](https://github.com/Kentakoong/typedintl/wiki/Integrating-with-TanStack-Start).

## Localizing a stored link

A link stored without a locale (`/explore`) in an app whose page routes start with the locale reads as a page in the locale "explore". `localizeSiteHref` from `@typedintl/core/seo` gives the address the locale redirect would send it to, so the link goes there in one step. It gives the path `resolveLocaleRoute` would redirect to for the same `basePath`, `ignoredPaths` and `trailingSlash` (the path is read as a URL reads it, so a space or non-ASCII character comes back percent-encoded; the `?query#hash` keeps its spelling), and needs routes with `prefixMode: "always"` (the redirect has no other mode; any other throws at run time). `locale` must be one of the routes' locales: the type rejects any other string, and at run time any other returns the href unchanged.

```ts
import { defineLocalizedRoutes, localizeSiteHref } from "@typedintl/core/seo";

const routes = defineLocalizedRoutes({
  locales: ["en", "th"],
  defaultLocale: "en",
  prefixMode: "always",
});
const options = { basePath: "/app", ignoredPaths: ["/api"] };

localizeSiteHref(routes, "/app/explore?tab=new#top", "th", options); // "/app/th/explore?tab=new#top"
localizeSiteHref(routes, "/app/en/explore", "th", options); // "/app/en/explore": a named locale stays
localizeSiteHref(routes, "/app/api/health", "th", options); // "/app/api/health": ignored paths and files stay
localizeSiteHref(routes, "https://docs.example.com", "th", options); // not a path of this site: as given
```

A path that names a locale in its plain spelling comes back exactly as given; one in another case or with escapes gets the redirect's spelling (`/TH/x` is `/th/x`). It does not translate `pathnames` (use `withLocale` for a typed route) and it does not sanitize: what is not a path of this site (`//host`, `/\host`, `javascript:`, a value with a leading space or control character) is returned unchanged, so validate untrusted hrefs before you render them.

## Matching a stored locale in the browser

`matchLocale` and `canonicalizeLocale` come from `@typedintl/core` as well as `@typedintl/core/server`, so browser code can normalize a stored or typed locale without importing a server entry. Both are the same functions with the same results; the entry reads no cookie, header or `node:` module.

```ts
import { matchLocale } from "@typedintl/core";

// `{ strict: true }` validates one stored value: `tha`, `en-x-foo` and `zh-Hans-TW` match nothing.
// A tag that is exactly one of `locales` always matches, so `sr-Latn-RS` passes when it is listed.
matchLocale([localStorage.getItem("locale") ?? ""], ["en", "th"], "en", { strict: true }); // "en" | "th" | undefined
matchLocale(navigator.languages, ["en", "th"], "en"); // negotiates, best first
```

## Namespaces

In a large app, split messages into namespaces so each page loads only the words it renders.

1. The main language's file wraps its words in `defineMessages`.
2. Every other language's file exports plain words, checked with `satisfies TranslationOf<typeof ns>`.
3. Code imports the namespace by a name with no language, `#locales/checkout`. Add one `imports` entry to `package.json`:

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

The import is a handle, not the words: reading `checkout.title` is a type error. To load each language on demand, use the CLI's Vite or Next.js plugin, or `node --import @typedintl/cli/register` on Node. Without them, a handle carries only the main language. See [`@typedintl/cli`](https://github.com/Kentakoong/typedintl/tree/main/packages/cli#build-plugins).

| To do this                                    | Use                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read a namespace in React                     | `useTranslations(checkout)`. It suspends until the words load (React 19)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Read it in a route's `head`, loader or action | Nothing: with the Vite plugin, the route loads it first (see below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Read it outside React                         | `await intl.loadNamespace(checkout)`, or `t.scope(checkout)` once loaded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Server render, then hydrate                   | `createNamespaceSet(i18n)` and `hydrateNamespaces(i18n, state)`. TanStack Start: `setupNamespaceHydration`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Send a page's words with the page             | `namespacePreloadLinks(set, { code, locale })` from `@typedintl/core/namespace/chunks`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Wait for a lazy module and its words          | `await loadWithWords(() => import("./chart"))` from `@typedintl/core/namespace`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Read the main language's words now            | `defaultWords(checkout)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Words that are there when nothing can load    | `defineMessages(words, { bundled: true })`. A server holds every language. A browser holds the main one in its code, and a server-rendered page carries its own language's words in its HTML (`set.dehydrate()`, then `hydrateNamespaces`), so it hydrates with no request for them. Where the page carried none (a client-only app, a link to another language), `useTranslations(fatal)` waits for the language's file like any namespace, and `setLocale` waits for the ones on screen before it switches. The main language shows only when that file could not be fetched (offline), until the browser is back online. `bundledWords(fatal)[locale]` is plain data and never waits: a language that has not loaded reads as the main one. A switch starts the load of every bundled namespace in the new language without waiting for it (`await intl.loadNamespace(fatal)` waits) |
| Type a prop that names a message              | `ParamFreeKeyOf<typeof checkout>`: keys whose message takes no params; `ParamFreeKeyOf<typeof checkout, "summary">` for the keys under `summary`, relative to it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Load fallback languages or tune locale switch | `namespaces({ preloadFallbacks: true })`, `namespaces({ localeSwitch: "loaded" })`, `namespaces({ onRenderLoad })`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Move an existing app to namespaces            | `typedintl migrate --to namespaces`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Start from i18next, next-intl or JSON files   | `typedintl migrate --from i18next --in public/locales --out src/locales` writes the namespace modules. Catalogs are TypeScript or JavaScript modules, never JSON                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Send words to translators and back            | `typedintl export --format po --locale fr --out fr.po`, then `typedintl import --in fr.po --locale fr`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Keep words out of the server's code           | Cloudflare Workers: nothing, when the Worker's config names an assets binding. Node: `typedintl({ serverWords: "client" })`, then `readWordsWith(wordsFromDirectory("dist/client"))`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

In development, typedintl warns when a message renders before its words load, when a missing key pulls in a fallback language, and when `i18n.preload(locale)` names no namespaces.

### Routes load what they read

A route's code outside components reads words synchronously: a TanStack Router or Start route's `head`, `loader` and `beforeLoad`, or a React Router route module's `loader`, `action` and `meta`. The Vite plugin follows that code's imports at build time (not its components', which `useTranslations` waits for) and loads the namespaces it reaches before the code runs. From a helper module, only the exports the route imports count: the namespaces `import { siteHead } from "./head"` reaches load, through the functions and modules it calls, not those of the module's other exports. A module that cannot be read by name (a namespace import, a side-effect import, an `import()`, a file that is not JavaScript or TypeScript) counts whole, and so does code a module runs as it is imported.

- **TanStack:** the route's `beforeLoad` starts all of them, on the server and on each navigation, and waits only for its own. Its `loader`, `head`, `scripts` and `headers` each wait for theirs, so the loader's data loads beside the words. They load in the route's locale: its `$locale` or `$lang` param, else the router context's `locale`, else the request's (`runWithLocale`), else the active one. With a `createNamespaceSet` in the router context, the page also sends them, so the browser has them before it hydrates. Only a route module that exports `Route` from `createFileRoute`, `createRootRoute` and the like is seen: lazy route files (`createLazyFileRoute`) and code-based routes under other names are left as they are. The `context`, `validateSearch` and `loaderDeps` options run before `beforeLoad`, so their reads are started but not waited for.
- **React Router:** each `loader`, `clientLoader`, `action` and `clientAction` loads them first, `meta`'s included, and keeps its own properties (`clientLoader.hydrate`). In the browser, the reads also start as the route module evaluates. A module with `meta` but no client loader can still render `meta` in the browser before they arrive, and a key there can mismatch the server's HTML on hydration. Give such a route a `clientLoader`, or keep its preload. Only route modules are wrapped: those React Router's Vite plugin lists, else a module that imports React Router and has a default export. `export { loader } from "./loader.server"` is left as it is.
- **Vitest:** each route module loads them in every locale as it is imported, so a test can call `head()` or `meta()` directly.

There is nothing to write or generate. Existing `context.namespaces.preload(...)` calls keep working, and loading twice costs nothing. `TYPEDINTL_DEBUG_ROUTES=1` logs each route's reads, by option, as the plugin hands them to the route. On Next.js, `await getTranslations(checkout)` already waits for its words. Outside a route's own code, keep the explicit loads: words a frame's components read before a route's code runs, a toast fired by a module the route never imports, a server handler, a script (`await intl.loadNamespace(checkout)` or `i18n.preload`).

## Missing translations

`onMissing` hears every fallback, miss and format error. An error it throws never reaches `t()`: each distinct error is logged once (up to 10), and `t()` returns what it would have. `createMissingReporter` turns a sink into an `onMissing` that sends each distinct miss once an hour, at most 50 an hour, as a flat report of names (reason, key, locale, and the namespace, argument or error name when there is one), never argument values or error messages. Keys are sent as `t()` got them, so don't build keys from personal data. When the cap drops misses, one `{ reason: "dropped", count }` report says how many.

```ts
import { createMissingReporter, defineI18n } from "@typedintl/core";

export const i18n = defineI18n({
  messages: { hello: "Hello" },
  onMissing: createMissingReporter({
    sink: (report) => console.warn("missing translation", report),
    dedupeMs: 60 * 60 * 1000,
    max: 50,
  }),
});
```

## Missing messages and bad params

TypeScript checks keys and params at build time. It can't vouch for values that come from an API or storage, or for a catalog that changed after the build, so `createIntl` also checks at run time:

- **Missing message.** `t()` tries the active language, its fallbacks, then the main language (`defaultLocale`). If none has the message, it returns the key outside production and `""` in production, so users never see a raw key. `onMissing` hears every miss either way. Set `missing: "key"`, `"empty"` or a function to choose yourself.
- **Bad param, outside production.** Each param is checked against what its message needs, and only values that render wrong are flagged: present and not `null` or `undefined`; a number, bigint or numeric string (`"3"`) for `plural`, `selectordinal` and `number`; a valid `Date`, a number or a date string for `date` and `time`; a string, number or boolean for `select`; a string or number for a plain `{name}` (ICU also takes a `Date`). `NaN` and an invalid `Date` are flagged. A bad value renders as before, is reported to `onMissing` with `reason: "invalid-param"` (with `param` and `expected`) or `"missing-params"`, and warns once per message. Set `strictParams: "throw"` to make it throw instead, or `false` to turn it off. `createTestIntl` throws by default.

```ts
import { createIntl } from "@typedintl/core";

const en = { greeting: "Hello, {name}!" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en }, strictParams: "throw" });
```

Both defaults read `process.env.NODE_ENV`, so production must say it is production: set `NODE_ENV=production`, or have your bundler replace `process.env.NODE_ENV` (Vite, Next.js, webpack in production mode and esbuild with `define` do). Production builds then drop the check whole. Without either, the rule depends on where the code runs. With no `process` and nothing replaced (a browser bundle that defines nothing), typedintl runs as production. In Node, where `NODE_ENV` is unset, it runs as development: the check runs and a miss shows its key. Where a bundler replaced `process.env.NODE_ENV`, it follows the replaced value. Watch for:

- **Runtimes with no bundler.** Bun and Node read `NODE_ENV` from the environment. A Cloudflare Worker deployed unbundled with `nodejs_compat` has a `process` but no `NODE_ENV` unless you set it.
- **Server and client must agree.** The server's `NODE_ENV` must match the client build's, or a miss renders the key on one side and `""` on the other and hydration fails. Set `missing` explicitly to rule it out.
- **Where the check does not run.** Deno runs as production, since its `process.env` throws without `--allow-env`. Browsers have no `process`, so the check runs in the browser only on the dev servers of the Vite plugin and `withTypedintl` (Next.js), which mark themselves. It skips web workers in Vite dev, a Next.js client without `withTypedintl`, and plain webpack setups. Server rendering and tests still check.

## Names and compact amounts

Two small functions of `@typedintl/core/intl` (standalone, so an app that never calls one ships neither):

```ts
import { compactWhenAbbreviated, getDisplayName, getNumberFormat } from "@typedintl/core/intl";

getDisplayName("en", "region", "th"); // "Thailand" (a region code may be either case)
getDisplayName(["fr-CA", "fr"], "currency", "THB"); // "baht thaïlandais"
getDisplayName("en", "region", "not a region"); // undefined

const options = {
  style: "currency",
  currency: "THB",
  ...compactWhenAbbreviated("en", 3123.45),
} as const;
getNumberFormat("en", options).format(3123.45); // "THB 3.1K"
```

- `getDisplayName(locale | locales, type, code)` names one region, language, currency, script, calendar or date-time field code from the cached `Intl.DisplayNames`, with English behind the locale. It answers `undefined`, never the code, when the runtime has no name or the code is not one of the type (the `RangeError` is caught), so you choose what to show.
- `compactWhenAbbreviated(locale, amount)` returns `{ maximumFractionDigits: 1, notation: "compact" }` only when the locale writes that amount abbreviated (`3.1K` in English, `3,1 Mio.` in German, `3.1万` in Japanese), and `{}` when it does not (`THB 312.45`, not a rounded `THB 312.5`). Spread it into the options of the formatter that writes the amount.

## Ranges and durations

`@typedintl/core/intl` also has standalone functions (`formatDateRange`, `formatNumberRange`, `formatDuration`, `joinRange`, `rangeSeparator`), so an app that does not write a range ships none of them. All but `rangeSeparator` take the locale first, like `createIntlFormatters`; `rangeSeparator` takes the format:

```ts
import { formatDateRange, formatDuration, formatNumberRange } from "@typedintl/core/intl";

formatNumberRange("en-US", 3, 5, { style: "unit", unit: "kilometer" }); // "3-5 km"
formatDateRange("en-US", "2025-01-10", "2025-01-15"); // "Jan 10 - 15, 2025"
formatDuration("en-US", { hours: 2, minutes: 5 }, { style: "long" }); // "2 hours, 5 minutes"
```

- `formatDateRange` takes two `YYYY-MM-DD` strings (never shifted by a time zone) or two instants (`Date` or epoch ms, read in `options.timeZone`, UTC by default). Mixing the two is a `RangeError`, as is a start after the end. `formatNumberRange` throws the same for a start above the end.
- `formatDateRange` writes the hours of a time range with the padding the same options give a single time (Thai, Spanish and Japanese interval patterns drop it: `0:00–1:00` for `00:00`; in the digits of the locale's numbering system; with `hour: "numeric"` English is left as `Intl` writes it, and with `hour: "2-digit"` it reads `12:00 – 01:00 AM`, as its single time does). With `timeZoneName`, a range whose ends have different labels (a daylight-saving change) writes each end with its own label, joined by the range mark.
- Two instants on the same day with different zone labels (across a daylight-saving change) write the date once, as `Intl` does: `1 Nov 2026, 01:00 GMT-4 – 02:00 GMT-5`.
- `getLocaleName` names `id` "Bahasa Indonesia" and `ms` "Bahasa Melayu" in their own language (also `id-ID`, `ms-MY` and the legacy `in`), where `Intl` gives the bare "Indonesia" and "Melayu"; in any other language the names are `Intl`'s.
- `rangeSeparator(format, separator?)` is the mark a format writes between a range's ends: `–`, Japanese `～`, Korean `~`, without a word every end opens or closes with (Vietnamese `lúc`). `format` is an `Intl.NumberFormat` or `Intl.DateTimeFormat`; `separator` is the option of `joinRange`. Use it to join two ends formatted apart.
- `enDash` is a `separator` that writes a hyphen mark as an en dash and keeps any other (Japanese `～`, Korean `~`): `joinRange("en", "3", "5", { separator: enDash })` is `3–5`.
- `formatDuration` takes seconds (rounded to whole ones) or `{ years, months, weeks, days, hours, minutes, seconds, milliseconds }` of whole numbers, all of one sign (a `RangeError` otherwise, with or without a native `Intl.DurationFormat`). The sign is written on the first part (`-1 min, 30 sec`). A runtime without `Intl.DurationFormat` writes the same text, one `Intl.NumberFormat` unit per part, joined as a unit list.
- A compact amount is `money(minor, "USD", { notation: "compact" })`.

## Error client without the registry at startup

A generated registry (`typedintl gen errors --lang ts`) holds a definition for every code, so a large API's registry is the biggest part of its error client. `typedintl gen errors --lang ts` writes only what the runtime reads (defaults and documentation are left out; titles stay, so a TypeScript server sends what it sent before, and `--no-titles` drops them to save space). To keep what is left out of the first load too, give the client a loader instead of the registry. The module is fetched on the first `parse()` (or `preload()`), `parse()` waits for it, and the types come from the module (`api-errors.ts` is the generated file):

```ts
// api-errors.ts
import { defineErrors } from "@typedintl/core/errors/registry";

export const apiErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: ["auth"],
  codes: {
    "auth.email_taken": { status: 409, surface: "field", params: { email: { type: "string" } } },
  },
} as const);
// errors-client.ts
import { createErrorClient, type ErrorClientIntl } from "@typedintl/core/errors";

declare const intl: ErrorClientIntl;

// `import("./api-errors")` is a separate chunk: the entry never imports the registry.
export const errors = createErrorClient(() => import("./api-errors"), { intl });

export async function describeFailure(response: Response): Promise<string> {
  const problem = await errors.parse(response); // loads the registry first, once
  return errors.present(problem).message;
}
```

A catalog checked with `errorMessages(apiErrors, "icu")` imports the registry's value, and so does everything that imports the catalog, which puts the registry back in the first load. Check it from the registry's type instead, with a type-only import:

```ts
// api-errors.ts
import { defineErrors } from "@typedintl/core/errors/registry";

export const apiErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: ["auth"],
  codes: {
    "auth.email_taken": { status: 409, surface: "field", params: { email: { type: "string" } } },
  },
} as const);
// catalog.ts
import { errorMessages } from "@typedintl/core/errors";
import type { apiErrors } from "./api-errors"; // a type import: the registry stays out of the first load

export const errors = errorMessages<typeof apiErrors, "icu">()({
  auth: { email_taken: { message: "{email} is already registered." } },
  generic: {
    client: { message: "Check and try again." },
    server: { message: "Something went wrong." },
    network: { message: "You are offline." },
  },
  support: "Error ID: {id}",
});
```

The syntax and `{ part: true }` are type arguments here: `errorMessages<typeof apiErrors, "icu", true>({ part: true })`. The type checks match the value form's.

`bindErrors(() => import("./api-errors"), options)` does the same for `defineI18n({ errors })`: every client of the binding shares one load. A loader must resolve to a registry made by `defineErrors` (or the generated module, which calls it): a clone, a JSON round trip or a spread copy loses the mark `defineErrors` puts on it and fails with `registry-load-failed`. The loader gives the module's `default` export when it is a registry, else its one registry export. A module with several registry exports and no `default` fails the load (`registry-load-failed`, naming the exports): pick one with `() => import("./api-errors").then((module) => module.apiErrors)`.

Before the registry arrives, the synchronous methods (`from`, `message`, `present`, `toFormErrors`, `t`) treat every code as unknown: the generic copy for its status, never a throw, and they start the load. `errors.ready` says whether it is loaded, and `await errors.preload()` loads it ahead (on idle, or when a form mounts) so a first synchronous render is already correct. `errors.subscribe(listener)` is a store subscription for React: it calls back once when the registry loads (never for a registry given as a value, and not for a listener added after the load, so read `errors.ready` first). Reading `errors.registry` does not start the load. A load that fails is reported to `onIssue` (`registry-load-failed`) and tried again by the next `parse()`, `throwIfProblem()` or `preload()`; the synchronous methods and renders do not retry it.

In React, `useErrorClient()` never suspends on a client render, and it does not load the registry at mount: a component that only uses the client in an event handler causes no registry load. (The messages of an error namespace value, `bindErrors(registry, { namespace })`, do start loading at mount, and the component renders again when they arrive; on the server and during hydration the hook waits for an unloaded error namespace, as `useTranslations` does, and on React 18 that throws an error that says to preload the namespace, for example with `await intl.loadNamespace(namespace)`.) It renders again when the registry arrives, so a component that renders a message (`present`, `message`) starts the load on that first use, shows the generic copy until it arrives, and then shows the real message. On the server and while the browser hydrates, a non-suspending client always renders the generic copy (so the two renders match, whether or not the registry has loaded by then), and the real message follows right after hydration (the messages of an error namespace value are waited for there, as `useTranslations` waits, so the words match); for the correct message in the server-rendered HTML, use `{ suspense: true }`. To have the real message from the first render, load ahead with `preload()` (on idle, or when the form mounts), or opt in to waiting with `useErrorClient({ suspense: true })`: it suspends until the registry (and those namespace messages) are loaded (React 19, under a `Suspense` boundary; on React 18 it throws an error that says so). A load that failed is tried again when a component using `{ suspense: true }` mounts again. Server rendering with a stream (`renderToPipeableStream`, Next.js, TanStack Start) waits for a suspending client, and Next.js's `getErrorClient()` always resolves after the load. For a suspending client, `renderToString` cannot wait: with a `Suspense` boundary it renders the fallback and the browser renders the rest, and without one it throws. Reading the binding (`defineI18n({ errors })`, `createReactI18n`, `createNextIntl`) never starts the load; the first use of the client does.

### A registry module that stays small

`@typedintl/core/errors/registry` holds what a registry module needs, and nothing of the error client, the problem factory, the resolver or the validator: `defineErrors`, `p`, `validationCodes`, the readers below, and the registry types. `typedintl gen errors --lang ts` imports from it, and `@typedintl/core/errors` exports the same functions (one `defineErrors`), so a registry from either works everywhere. Import the registry module from the light subpath and a screen that only reads the registry does not load the error client with it.

`defineErrors` itself does no work when the module loads. It marks the object it returns and builds each field (`codes` with the transport codes and the `extends` merge, `enums`, `surfaces`, `domains`, `retired`) the first time that field is read, then keeps it. The registry validation (naming, domains, the no-prefix rule, retired reuse, param types, parents that define a code differently) runs in development, the first time an error client or problem factory is made from the registry, and throws there with the same message as before; it is dropped from production builds, and `validate: false` skips it. `typedintl check`, `typedintl gen errors` and `assertValidRegistry(registry)` validate on demand. Reading facts (below) does not validate.

### Facts without an error client

Code that reads a code's definition synchronously (a status to send, a retry rule, the params of a form, a legacy number from an old API) can ask the registry directly:

```ts
// api-errors.ts
import { defineErrors } from "@typedintl/core/errors/registry";

export const apiErrors = defineErrors({
  name: "shop-api",
  version: "1.0.0",
  domains: ["auth"],
  enums: { plan: ["free", "pro"] },
  codes: {
    "auth.denied": { status: 403, surface: "screen" },
    "auth.busy": { status: 503, retryable: true },
  },
  extensions: {
    "x-code-list": {
      schemaVersion: 3,
      legacyNumericCodes: { "auth.denied": [3000] },
      fields: { "auth.denied": { sessionEffect: "refused" } },
    },
  },
} as const);
// facts.ts
import { codeFromLegacyNumber, errorFacts, isKnownCode } from "@typedintl/core/errors/registry";
import { apiErrors } from "./api-errors";

const denied = errorFacts(apiErrors, "auth.denied");
denied?.status; // 403
denied?.retryable; // false
denied?.surface; // "screen"
denied?.extensions.sessionEffect; // "refused"
errorFacts(apiErrors, "auth.nope"); // undefined: the registry does not list it

isKnownCode(apiErrors, "auth.busy"); // true, and narrows a string to the registry's codes
codeFromLegacyNumber(apiErrors, 3000); // "auth.denied"
apiErrors.enums.plan; // ["free", "pro"]
```

`errorFacts(registry, code)` answers `{ code, status, retryable, surface, origin, params, extensions }`, or `undefined` for a code the registry does not list (its own, its `extends`, and the transport codes such as `network.offline`). `status` is `undefined` for a code the client alone produces; `retryable` is `false`, `surface` `"toast"` and `origin` `"server"` unless the code says otherwise; `params` holds the definitions (`type`, `enum`, `of`, `fields`), `{}` for a code without any; `extensions` holds the `extensions["x-code-list"]` fields kept for the code (`fields[code]` and the per-code maps such as `legacyNumericCodes`), as `codeListField` reads them. Each field is typed per code from a registry defined `as const`, and the facts of a code are made on its first call and returned as the same object after. Messages, titles and domains are not part of the facts: they come from the catalog and the error client.

## Testing

`@typedintl/core/testing` has what component tests need:

- `createTranslationMock` and `createTypedTranslationMock` echo keys or fixture messages.
- `createUseTranslationsMock` and `createUseLocaleMock` stand in for the hooks. `createUseLocaleMock(() => state.locale)` takes a function for a test that changes locale.
- `createTestIntl` is a real instance that records misses, and throws on a bad param (`strictParams: "throw"` by default; pass `"warn"` or `false` for a test that passes bad params on purpose). `createTestIntl({ strict: true })` makes `intl.verify()` throw a `MissError` for a read before its namespace loaded; pass a list (`strict: ["missing", "not-loaded"]`) for other kinds.
- `createMissRecorder({ strict })` records typed miss events for any instance: pass its `onMissing` to `createIntl` or `defineI18n`. `expectNoMisses(source, match?)` and `expectMiss(source, match)` assert on them by `kind`, `key`, `keyPrefix`, `locale` and `namespace`, so a test never matches warning text. `misses.verify()` throws a `MissError` when a miss of a `strict` kind was recorded: call it where the test ends, since `t()` contains whatever `onMissing` throws.
- `failOnMisses(afterEach)` in a test set-up file is the whole gate in one call: a strict recorder hears every instance built with `onMissing: relayMisses`, and each test fails with a `MissError` when it read a message before its namespace loaded. It takes the runner's `afterEach` (so `/testing` imports no framework) and returns the recorder with a `stop()` that takes the set-up away. Calls with the same `afterEach` share one recorder (a runner that does not isolate files, such as Vitest `isolate: false`, keeps one), and a miss is charged to the test whose `afterEach` runs first, so a read outside a test or in an `it.concurrent` test may fail another test.
- `preloadAll(i18n, import.meta.glob("./locales/en/*.ts"))` loads every namespace of a glob in every locale. It takes lazy or eager globs, whole modules or (with `{ import: "default" }`) the namespaces themselves, and throws when the glob holds none.
- `echoNamespaces()` is a `namespaces()` source whose messages are their own keys.

```ts nocheck
import { namespaces } from "@typedintl/core/namespace";
import { createMissRecorder, expectNoMisses, preloadAll } from "@typedintl/core/testing";
import config from "../typedintl.config";

const misses = createMissRecorder({ strict: true });
const i18n = defineI18n({ config, load: namespaces(), onMissing: misses.onMissing });
await preloadAll(i18n, import.meta.glob("../src/locales/en/*.ts"));
// ...render and assert, then fail the test on a read before its words loaded:
misses.verify();
```

Mocks accept namespace imports: `useTranslations(checkout, "payment")` echoes keys relative to `payment`. With the plugin in your Vitest config, a lazy `import()` starts its words as in the browser, and a route module's `head`, loaders and `meta` find theirs loaded, so preload only words read outside components and routes: `await i18n.preload("en", { namespaces: [checkout] })`. See [Testing](https://github.com/Kentakoong/typedintl/wiki/Testing).

## Subpath exports

Sizes are minified and gzipped, measured on the built output, and enforced as budgets in CI. A dash means the import adds no runtime code.

<!-- sizes:start -->

| Import                                     | What it gives you                                                                                                                                                                                                                                                                                                                                      | Gzip                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `@typedintl/core`                          | `defineI18n` (8.5 KB with `glob`), `createIntl` (5.2 KB alone), `messagesOf`, `msg`, `composeCatalogs`, `simpleSyntax`, `createMissingReporter` (0.5 KB), `escapingSyntax` (0.3 KB), `matchLocale` and `canonicalizeLocale` (1.3 KB), the locale cookie for the browser or a cookie collector (`serializeLocaleCookie`, `localeCookie`: 0.7 KB), types | 11.3 KB                        |
| `@typedintl/core/config`                   | `defineConfig` for a `typedintl.config.ts` that the app and the CLI share                                                                                                                                                                                                                                                                              | 0.2 KB                         |
| `@typedintl/core/intl`                     | Locale-bound formatters (numbers, dates, relative time, lists, collation, graphemes) and `selectPlural`                                                                                                                                                                                                                                                | 2.5 KB                         |
| `@typedintl/core/server`                   | `detectLocale`, `resolveLocaleRoute`, `createLocaleMiddleware`, `runWithLocale`, `Vary` helpers                                                                                                                                                                                                                                                        | 5.0 KB                         |
| `@typedintl/core/server/hono`              | Hono `i18nMiddleware` and `problemHandler` (0.8 KB alone) for `createProblems` errors                                                                                                                                                                                                                                                                  | 4.7 KB                         |
| `@typedintl/core/seo`                      | `defineLocalizedRoutes`, `getSeoMetadata`, `getSitemapEntries`, `getLocaleInfo`, `getLocaleName`, `pathLocale` (the locale of a pathname, browser-safe: 0.4 KB alone), `localizeSiteHref` (a stored link as the locale redirect sends it: 1.2 KB alone)                                                                                                | 5.3 KB                         |
| `@typedintl/core/tabs`                     | `syncTabs`: a locale the user picks in one tab applies to the site's other tabs                                                                                                                                                                                                                                                                        | 0.6 KB                         |
| `@typedintl/core/syntax/icu`               | `icuSyntax`, `createICUSyntax`, `parseICU`, `formatMessage` (one message, outside an instance); `createIntl` and `defineI18n` defaulting to `icuSyntax`, without the simple syntax (`createIntl` precompiled: 7.8 KB, vs 8.6 KB from `@typedintl/core`)                                                                                                | 11.8 KB                        |
| `@typedintl/core/syntax/icu/runtime`       | `registerCompiled`, the registry the Vite and Next.js plugins' catalog modules fill (no ICU parser)                                                                                                                                                                                                                                                    | 0.8 KB                         |
| `@typedintl/core/syntax/icu/precompiled`   | What the Vite and Next.js plugins alias `@typedintl/core/syntax/icu` to: the same API, reading messages they precompiled (no ICU parser); `formatMessage` (4.0 KB with the adapter)                                                                                                                                                                    | 3.9 KB                         |
| `@typedintl/core/syntax/icu/build`         | `packCompiled` and `ICU_PACKED_VERSION` for build tools (build time only)                                                                                                                                                                                                                                                                              | –                              |
| `@typedintl/core/syntax/i18next`           | `i18nextSyntax`, `createI18nextSyntax`                                                                                                                                                                                                                                                                                                                 | 1.2 KB                         |
| `@typedintl/core/providers/react`          | `createReactIntl`, `createReactI18n`, `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useNow`; `defineI18n` (9.2 KB)                                                                                                                                                                                                                             | 1.6 KB                         |
| `@typedintl/core/providers/next`           | `createNextIntl`, localized `Link` and navigation (server and client entries)                                                                                                                                                                                                                                                                          | 12.0 KB client, 12.2 KB server |
| `@typedintl/core/providers/tanstack-start` | `localeMiddleware` and `localeFunctionMiddleware` for TanStack Start requests and server functions, `localeStep` (the same decision as a step between an app's own), for TanStack Start 1.168 or newer; `setupNamespaceHydration` and `routeChunks` for namespaces                                                                                     | 7.1 KB                         |
| `@typedintl/core/namespace`                | `namespaces()` (namespaces imported from their catalog modules, each loading per locale), `createNamespaceSet`, `hydrateNamespaces`, `namespacePreloadLinks`: SSR hydration and preload hints; `readWordsWith`, `wordsFromAssets`, `wordsFromDirectory`: a server that reads the client build's words files                                            | 11.6 KB with `defineI18n`      |
| `@typedintl/core/namespace/chunks`         | `namespacePreloadLinks(namespaces)` bound to the build's chunk map, for the server's `<head>`; a stub that returns no links in the browser                                                                                                                                                                                                             | 0.1 KB                         |
| `@typedintl/core/providers/next/proxy`     | `createProxy`: locale detection and redirects for a Next.js `proxy.ts` (or `middleware.ts`)                                                                                                                                                                                                                                                            | 4.2 KB                         |
| `@typedintl/core/errors`                   | Error contract: `defineErrors` (1.5 KB), `createProblems` (5.6 KB with the contract), `createErrorClient` (8.4 KB); `createErrorResolver` with one wire adapter (2.6 KB)                                                                                                                                                                               | 1.5 to 8.4 KB                  |
| `@typedintl/core/errors/registry`          | `defineErrors`, `p`, `validationCodes`, `errorFacts`, `isKnownCode` and the code-list readers, without the error client or problem factory (1.4 KB for `defineErrors` with the facts API): what a generated registry module imports                                                                                                                    | 2.0 KB                         |
| `@typedintl/core/forms`                    | Error maps and helpers for Zod, Valibot, TanStack Form, React Hook Form, Conform (core helpers)                                                                                                                                                                                                                                                        | 2.2 KB                         |
| `@typedintl/core/testing`                  | `createTranslationMock` / `createTypedTranslationMock` for component tests: echoes keys or fixture messages, renders tags, answers every translator member; `createTestIntl` (5.9 KB), an instance that records misses; `failOnMisses`, a test set-up that fails on a read before its namespace loaded                                                 | 2.1 KB                         |
| `@typedintl/core/schema/*`                 | JSON Schema for error registry files (`errors-registry-1.json`), for editors                                                                                                                                                                                                                                                                           | –                              |

<!-- sizes:end -->

`@typedintl/core/internal` is the runtime the CLI and the build plugins import. It is not part of the public API and may change in any release: do not import it.

## Security

- **Params are inserted as they are.** `t("greeting", { name })` does not escape `name`. React escapes what it renders. Where messages become HTML strings (emails, PDFs), wrap the syntax: `syntax: escapingSyntax(simpleSyntax)` (or `escapingSyntax(icuSyntax)`), from `@typedintl/core`, escapes every string argument. `formatMessage` takes `{ escape: true }`.
- **Don't call `setLocale` per request on a server.** One instance serves every request, so it would change the locale for all of them. Use `i18n.forLocale(locale)`, an instance per request, or `<IntlProvider locale>`.
- **Don't pass request input as a namespace to a custom `load`.** Take namespace names from your code, not from a URL, header or body.

To report a vulnerability, see [SECURITY.md](https://github.com/Kentakoong/typedintl/blob/main/SECURITY.md).

## Learn more

- [Wiki](https://github.com/Kentakoong/typedintl/wiki): every guide and reference
- [Examples](https://github.com/Kentakoong/typedintl/tree/main/examples): Next.js, TanStack Start, React with Vite, and a Hono API
- [`@typedintl/cli`](https://github.com/Kentakoong/typedintl/tree/main/packages/cli): `typedintl check`, `migrate`, `export`, `import`, the build plugins and a GitHub Action
- [FAQ](https://github.com/Kentakoong/typedintl/wiki/FAQ) and [Troubleshooting](https://github.com/Kentakoong/typedintl/wiki/Troubleshooting)

## License

MIT
