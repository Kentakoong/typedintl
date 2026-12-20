# @typedintl/core

Type-safe internationalization for TypeScript, React and Next.js. No code generation.

- **Typos fail the build.** TypeScript infers every key and every param from your messages, so a wrong key or a missing param fails `tsc`.
- **No codegen.** No generated `.d.ts` files and no watch process.
- **Small.** The core (`createIntl`) is <!-- size:core -->4.6 KB<!-- /size:core --> gzipped, and every feature is a separate import.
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

| To do this                                    | Use                                                                                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Read a namespace in React                     | `useTranslations(checkout)`. It suspends until the words load (React 19)                                                                                                             |
| Read it in a route's `head`, loader or action | Nothing: with the Vite plugin, the route loads it first (see below)                                                                                                                  |
| Read it outside React                         | `await intl.loadNamespace(checkout)`, or `t.scope(checkout)` once loaded                                                                                                             |
| Server render, then hydrate                   | `createNamespaceSet(i18n)` and `hydrateNamespaces(i18n, state)`. TanStack Start: `setupNamespaceHydration`                                                                           |
| Send a page's words with the page             | `namespacePreloadLinks(set, { code, locale })` from `@typedintl/core/namespace/chunks`                                                                                               |
| Wait for a lazy module and its words          | `await loadWithWords(() => import("./chart"))` from `@typedintl/core/namespace`, or the loader's function in `typedintl({ loaderFunctions })`                                        |
| Read the main language's words now            | `defaultWords(checkout)`                                                                                                                                                             |
| Keep words that must never wait for a load    | `defineMessages(words, { bundled: true })`, then `bundledWords(fatal)`. Every importer ships every language                                                                          |
| Type a prop that names a message              | `ParamFreeKeyOf<typeof checkout>`: keys whose message takes no params; `ParamFreeKeyOf<typeof checkout, "summary">` for the keys under `summary`, relative to it                     |
| Load fallback languages or tune locale switch | `namespaces({ preloadFallbacks: true })`, `namespaces({ localeSwitch: "loaded" })`, `namespaces({ onRenderLoad })`                                                                   |
| Move an existing app to namespaces            | `typedintl migrate --to namespaces`                                                                                                                                                  |
| Start from i18next, next-intl or JSON files   | `typedintl migrate --from i18next --in public/locales --out src/locales` writes the namespace modules. Catalogs are TypeScript or JavaScript modules, never JSON                     |
| Send words to translators and back            | `typedintl export --format po --locale fr --out fr.po`, then `typedintl import --in fr.po --locale fr`                                                                               |
| Keep words out of the server's code           | Cloudflare Workers: nothing, when the Worker's config names an assets binding. Node: `typedintl({ serverWords: "client" })`, then `readWordsWith(wordsFromDirectory("dist/client"))` |

In development, typedintl warns when a message renders before its words load, when a missing key pulls in a fallback language, and when `i18n.preload(locale)` names no namespaces.

### Routes load what they read

A route's code outside components reads words synchronously: a TanStack Router or Start route's `head`, `loader` and `beforeLoad`, or a React Router route module's `loader`, `action` and `meta`. The Vite plugin follows that code's imports at build time (not its components', which `useTranslations` waits for) and loads the namespaces it reaches before the code runs. From a helper module, only what the route imports counts: `import { siteHead } from "./head"` loads the namespaces `siteHead` reaches (through the functions and modules it calls, by name), not those of the module's other exports. Code a module runs as it is imported (and the code of each module it imports) counts for all of its exports, as does an import another Vite plugin adds to it. A module the plugin cannot read by name counts whole: a namespace import (`import * as head`), a side-effect import, an `import()`, a file that is not JavaScript or TypeScript, or one that uses `import.meta.glob`. The same goes for the words a route's component uses, which start loading with the route.

- **TanStack:** the route's `beforeLoad` starts all of them, on the server and on each navigation, and waits only for its own. Its `loader`, `head`, `scripts` and `headers` each wait for theirs, so the loader's data loads beside the words. They load in the route's locale: its `$locale` or `$lang` param, else the router context's `locale`, else the request's (`runWithLocale`), else the active one. A path that leaves out an optional locale param (`{-$locale}`) is in the default locale instead of the active one, which is still the locale of the page before it; an app with another rule puts `locale` in the router context. A root or pathless route's `loader` gets no matches from the router, so it loads in the locale of the page its `beforeLoad` ran for. In the browser, `beforeLoad` starts the words the route's components use, in the route's locale, and the `loader`'s result waits for them (a route without a `loader` gets one), as the router waits for their code: a client navigation, a route with `ssr: false` or an app without a server renders once, with no fallback shown for words. The loader itself starts at once, so its data loads beside those words, and a loader that redirects or throws does so without waiting. Those words are every namespace the route module's static imports reach outside its route code, also one a dialog shows later; a namespace behind a dynamic `import()` or a lazy route file is not waited for. With a `createNamespaceSet` in the router context, the page also sends them, so the browser has them before it hydrates. Only a route module that exports `Route` from `createFileRoute`, `createRootRoute` and the like is seen: lazy route files (`createLazyFileRoute`) and code-based routes under other names are left as they are. The `context`, `validateSearch` and `loaderDeps` options run before `beforeLoad`, so their reads are started but not waited for.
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

## Ranges, durations and sentences

`@typedintl/core/intl` also has standalone functions, so an app that does not write a range ships none of them. Each takes the locale first, like `createIntlFormatters`:

```ts
import {
  formatDateRange,
  formatDuration,
  formatNumberRange,
  joinRange,
  joinSentences,
} from "@typedintl/core/intl";

formatNumberRange("en-US", 3, 5, { style: "unit", unit: "kilometer" }); // "3-5 km"
formatNumberRange("es", 3, 5, { separator: "–" }); // "3–5", where es writes "3-5"
formatDateRange("en-US", "2025-01-10", "2025-01-15"); // "Jan 10 - 15, 2025"
joinRange("ja", "20 kg", "80 kg"); // "20 kg～80 kg": ends formatted apart, joined by the locale's mark
formatDuration("en-US", { hours: 2, minutes: 5 }, { style: "long" }); // "2 hours, 5 minutes"
formatDuration(
  "es",
  { hours: 1, minutes: 17 },
  { style: "narrow", hours: "short", minutes: "short" },
); // "1 h 17 min"
joinSentences("ja", ["保存しました。", null, "閉じます。"]); // "保存しました。閉じます。"
```

- `formatDateRange` takes two `YYYY-MM-DD` strings (never shifted by a time zone) or two instants (`Date` or epoch ms, read in `options.timeZone`, UTC by default). Mixing the two is a `RangeError`, as is a start after the end. `formatNumberRange` throws the same for a start above the end.
- Both range formatters write the locale's range mark (CLDR: a hyphen in Spanish, Thai, Vietnamese and Chinese, spaced when an end carries a sign: `15% – 20%`). `separator` writes your own in its place, with the spaces around the mark (`"–"` gives `15%–20%`), or takes a function of the mark to keep some (`(mark) => mark.replace("-", "–")` turns a hyphen into an en dash and keeps Japanese `～`); a word both ends share stays. With a separator, the thin and no-break spaces Intl writes become plain spaces, since they differ between ICU versions, so between a server and a browser. `joinRange(locale, start, end, options?)` joins two ends you formatted apart with the mark the locale writes between the ends of a number range in that format, and takes `separator` too. Ends that collapse into one (`~3`, one day) have no separator.
- `formatDuration` takes seconds (rounded to whole ones) or `{ years, months, weeks, days, hours, minutes, seconds, milliseconds }` of whole numbers, all of one sign (a `RangeError` otherwise, with or without a native `Intl.DurationFormat`). The sign is written on the first part (`-1 min, 30 sec`). `style` sets the width of every unit and how the parts are joined (`narrow` joins them by spaces in most locales: `1h 17m`); a unit's own option (`hours: "short"`) overrides its width, as in `Intl.DurationFormat`. All zero, it writes zero of the smallest unit given (`0 min` for `{ minutes: 0 }`). A runtime without `Intl.DurationFormat` writes the same text, one `Intl.NumberFormat` unit per part, joined as a unit list.
- `joinSentences(locale, sentences)` joins the sentences that are there (`null`, `undefined`, `false` and `""` are skipped) with one space, or none in Chinese and Japanese, where `。` ends a sentence. A part is kept as written, its own spaces and a part of spaces only included. `sentenceSeparator(locale)` is that separator alone, to put between rich-text children. Two sentences that always show together belong in one message.
- The cached getters (`getDateTimeFormat`, `getDisplayNames`, `getCollator` and the rest), `selectPlural` and `formatDuration` leave out a locale tag Intl cannot read (`en_US`, a header's garbage) and keep the rest of a list (`["fr", "en_US"]` is French); English stands in when no tag is left, so a page still renders. Outside production each such tag is warned about once, so a typo in a config is not hidden. A bad option still throws.
- A compact amount is `money(minor, "USD", { notation: "compact" })`.

## Testing

`@typedintl/core/testing` has what component tests need:

- `createTranslationMock` and `createTypedTranslationMock` echo keys or fixture messages.
- `createUseTranslationsMock` and `createUseLocaleMock` stand in for the hooks. `createUseLocaleMock(() => state.locale)` takes a function for a test that changes locale.
- `createTestIntl` is a real instance that records misses, and throws on a bad param (`strictParams: "throw"` by default; pass `"warn"` or `false` for a test that passes bad params on purpose). `createTestIntl({ strict: true })` makes `intl.verify()` throw a `MissError` for a read before its namespace loaded; pass a list (`strict: ["missing", "not-loaded"]`) for other kinds.
- `createMissRecorder({ strict })` records typed miss events for any instance: pass its `onMissing` to `createIntl` or `defineI18n`. `expectNoMisses(source, match?)` and `expectMiss(source, match)` assert on them by `kind`, `key`, `keyPrefix`, `locale` and `namespace`, so a test never matches warning text. `misses.verify()` throws a `MissError` when a miss of a `strict` kind was recorded: call it where the test ends, since `t()` contains whatever `onMissing` throws.
- `watchMisses(listener)` hears the misses of the app's own instances, also those built before it: build them with `onMissing: relayMisses` (from `@typedintl/core`) outside production. A set-up file passes a strict recorder's `onMissing`; a test that expects a miss puts its own watcher in place and takes it away with the function `watchMisses` returns (the newest watcher still in place listens).
- `preloadAll(i18n, import.meta.glob("./locales/en/*.ts"))` loads every namespace of a glob in every locale. It takes lazy or eager globs, whole modules or (with `{ import: "default" }`) the namespaces themselves, and throws when the glob holds none.
- `echoNamespaces()` is a `namespaces()` source whose messages are their own keys. `await createEchoI18n(i18n, { namespaces })` builds the app's `i18n` again on it (same locales, fallback, syntax and time zone), with those namespaces loaded in every locale, for a test that mocks the app's i18n module and reads words outside React; bind hooks to it with `createReactI18n`.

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

| Import                                     | What it gives you                                                                                                                                                                                                                                                                                           | Gzip                           |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `@typedintl/core`                          | `defineI18n` (7.7 KB with `glob`), `createIntl` (4.6 KB alone), `messagesOf`, `msg`, `composeCatalogs`, `simpleSyntax`, `createMissingReporter` (0.5 KB), `escapingSyntax` (0.3 KB), types                                                                                                                  | 9.0 KB                         |
| `@typedintl/core/config`                   | `defineConfig` for a `typedintl.config.ts` that the app and the CLI share                                                                                                                                                                                                                                   | 0.2 KB                         |
| `@typedintl/core/intl`                     | Locale-bound formatters (numbers, dates, relative time, lists, collation, graphemes) and `selectPlural`                                                                                                                                                                                                     | 2.5 KB                         |
| `@typedintl/core/server`                   | `detectLocale`, `resolveLocaleRoute`, `createLocaleMiddleware`, `runWithLocale`, `Vary` and cookie helpers                                                                                                                                                                                                  | 4.7 KB                         |
| `@typedintl/core/server/hono`              | Hono `i18nMiddleware` and `problemHandler` (0.8 KB alone) for `createProblems` errors                                                                                                                                                                                                                       | 4.5 KB                         |
| `@typedintl/core/seo`                      | `defineLocalizedRoutes`, `getSeoMetadata`, `getSitemapEntries`, `getLocaleInfo`, `getLocaleName`                                                                                                                                                                                                            | 3.8 KB                         |
| `@typedintl/core/tabs`                     | `syncTabs`: a locale the user picks in one tab applies to the site's other tabs                                                                                                                                                                                                                             | 0.6 KB                         |
| `@typedintl/core/syntax/icu`               | `icuSyntax`, `createICUSyntax`, `parseICU`, `formatMessage` (one message, outside an instance); `createIntl` and `defineI18n` defaulting to `icuSyntax`, without the simple syntax (`createIntl` precompiled: 7.2 KB, vs 7.8 KB from `@typedintl/core`)                                                     | 11.6 KB                        |
| `@typedintl/core/syntax/icu/runtime`       | `registerCompiled`, the registry the Vite and Next.js plugins' catalog modules fill (no ICU parser)                                                                                                                                                                                                         | 0.8 KB                         |
| `@typedintl/core/syntax/icu/precompiled`   | What the Vite and Next.js plugins alias `@typedintl/core/syntax/icu` to: the same API, reading messages they precompiled (no ICU parser); `formatMessage` (3.8 KB with the adapter)                                                                                                                         | 3.8 KB                         |
| `@typedintl/core/syntax/icu/build`         | `packCompiled` and `ICU_PACKED_VERSION` for build tools (build time only)                                                                                                                                                                                                                                   | –                              |
| `@typedintl/core/syntax/i18next`           | `i18nextSyntax`, `createI18nextSyntax`                                                                                                                                                                                                                                                                      | 1.2 KB                         |
| `@typedintl/core/providers/react`          | `createReactIntl`, `createReactI18n`, `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useNow`; `defineI18n` (8.1 KB)                                                                                                                                                                                  | 1.6 KB                         |
| `@typedintl/core/providers/next`           | `createNextIntl`, localized `Link` and navigation (server and client entries)                                                                                                                                                                                                                               | 10.5 KB client, 11.4 KB server |
| `@typedintl/core/providers/tanstack-start` | `localeMiddleware` and `localeFunctionMiddleware` for TanStack Start requests and server functions; `setupNamespaceHydration` and `routeChunks` for namespaces                                                                                                                                              | 6.7 KB                         |
| `@typedintl/core/namespace`                | `namespaces()` (namespaces imported from their catalog modules, each loading per locale), `createNamespaceSet`, `hydrateNamespaces`, `namespacePreloadLinks`: SSR hydration and preload hints; `readWordsWith`, `wordsFromAssets`, `wordsFromDirectory`: a server that reads the client build's words files | 10.6 KB with `defineI18n`      |
| `@typedintl/core/namespace/chunks`         | `namespacePreloadLinks(namespaces)` bound to the build's chunk map, for the server's `<head>`; a stub that returns no links in the browser                                                                                                                                                                  | 0.1 KB                         |
| `@typedintl/core/providers/next/proxy`     | `createProxy`: locale detection and redirects for a Next.js `proxy.ts` (or `middleware.ts`)                                                                                                                                                                                                                 | 4.0 KB                         |
| `@typedintl/core/errors`                   | Error contract: `defineErrors` (1.4 KB), `createProblems` (5.5 KB with the contract), `createErrorClient` (7.0 KB); `createErrorResolver` with one wire adapter (2.6 KB)                                                                                                                                    | 1.4 to 7.0 KB                  |
| `@typedintl/core/forms`                    | Error maps and helpers for Zod, Valibot, TanStack Form, React Hook Form, Conform (core helpers)                                                                                                                                                                                                             | 2.2 KB                         |
| `@typedintl/core/testing`                  | `createTranslationMock` / `createTypedTranslationMock` for component tests: echoes keys or fixture messages, renders tags, answers every translator member; `createTestIntl` (5.2 KB), an instance that records misses                                                                                      | 1.9 KB                         |
| `@typedintl/core/schema/*`                 | JSON Schema for error registry files (`errors-registry-1.json`), for editors                                                                                                                                                                                                                                | –                              |

<!-- sizes:end -->

`@typedintl/core/internal` is the runtime the CLI and the build plugins import. It is not public API, is exempt from semver and may change in any release: do not import it.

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
