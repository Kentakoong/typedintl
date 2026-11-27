# Getting started

This page starts with a complete React app in a dozen lines, then grows it one step at a time: a shared config, catalogs split by locale and namespace, SPA persistence, and servers. The second half covers the lower-level `createIntl` API, the typing rules for catalogs, how to call `t()`, and what happens at runtime when something is missing. For where catalog files live and how to split them, read [Organizing translations](guides/organizing-translations.md) next.

## Install

```bash
pnpm add typedintl
```

typedintl is ESM only and needs Node.js 22.12 or newer (22.18 or newer to load a `typedintl.config.ts` in the CLI), TypeScript 5.0 or newer (verified on 5.6 to 7.0) and a `lib` of `es2022` or newer. React 18/19, Next.js 14 to 16 and Zod 4 are optional peers.

## Hello world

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

That is the whole setup. `defineI18n` returns hooks that are already bound to your catalog, so there is no `Register` augmentation and no generics at call sites:

- `t("hello")` without `name` is a compile error, and so is a misspelled key.
- `useLocale()` returns `["en" | "de", setLocale]`. The locales are `"en"` plus the keys of `load`.
- `messages` is the default-locale catalog. It types every `t()` call, and the other locales must match its shape.
- The built-in syntax is simple: `{name}` placeholders and `<b>rich text</b>`. For ICU plurals and number formats, opt in below. Nothing else is bundled, so the hello world stays at a few kilobytes.

### Opt into ICU

Pass the ICU adapter as `syntax` (the parser is only bundled when you do):

```ts
import { defineI18n } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";

export const i18n = defineI18n({
  messages: { inbox: "{count, plural, one {# message} other {# messages}}" },
  syntax: icuSyntax,
});
i18n.intl.t("inbox", { count: 2 }); // "2 messages"
```

To skip the parser in production too, precompile the catalogs with `typedintl compile` and pass `syntax: createICURuntimeSyntax({ compiled })` from `typedintl/syntax/icu/runtime` (see [Message syntax](guides/message-syntax.md)). When the config says `syntax: "icu"` (or `"i18next"`), the `syntax` option is required: leaving it out is a compile error that names the import, and a runtime error in development.

ICU is named in two places, each for its own reader, and the types keep them in sync:

| Where                                                                           | Who reads it                 | Why it is not inferred                                                                                     |
| ------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `syntax: "icu"` in `typedintl.config.ts`                                        | the CLI (`check`, `compile`) | The CLI never runs your app code.                                                                          |
| `syntax: icuSyntax` (or `createICURuntimeSyntax({ compiled })`) in `defineI18n` | the runtime                  | Importing the adapter is what bundles the parser (or the compiled messages); the config only holds a name. |

An `errors` section needs no third step: `defineI18n({ errors: bindErrors(registry) })` checks it with the instance's syntax, so a plain `as const` object is enough. `errorMessages(registry, "icu")` in the catalog file is optional; it reports a problem at the line that has it, and takes the syntax because it cannot see the instance. With the precompiled runtime, `typedintl compile` (and `compile --check` in CI) is one more step until a bundler plugin does it for you.

## Add a config

Once the app has more than a couple of locales, move them into `typedintl.config.ts`. The app imports it, and the [CLI](reference/cli.md) reads the same file, so both always agree.

```ts
// typedintl.config.ts
import { defineConfig } from "typedintl/config";

export default defineConfig({
  locales: ["en", "de", "fr"], // the first is the default (or set defaultLocale)
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
  lazy: ["checkout"], // namespaces left out of the base bundle
});
```

```ts
// src/i18n/index.ts
import { defineI18n, glob, type LocaleOf } from "typedintl/providers/react";
import config from "../../typedintl.config";
import * as en from "./locales/en"; // the default locale: a barrel of its namespaces

export const i18n = defineI18n({
  config,
  messages: en,
  load: glob(import.meta.glob(["./locales/*/*.ts", "!./locales/en/**"])), // the other locales
});
export const { IntlProvider, useTranslations, useLocale, T } = i18n;
export type Locale = LocaleOf<typeof i18n>; // "en" | "de" | "fr"
```

- `defineConfig` keeps the literal locale types, and rejects a `defaultLocale` that is not one of `locales`.
- `glob()` wraps the bundler's `import.meta.glob` (Vite, Rspack, Rolldown). It splits each path into `{locale}` and `{namespace}` with the `catalogs` pattern. Namespaces listed in `lazy` load on `i18n.intl.loadNamespace("checkout")`, every other namespace loads with its locale, and `index` files are skipped.
- A namespace module can `export const checkout = {...}` (the export named like the namespace), `export default {...}`, or export its keys directly.
- The default-locale barrel stays explicit (`locales/en/index.ts` re-exports its namespaces) because glob imports carry no types. The `!./locales/en/**` pattern keeps the default locale, which the barrel already bundles, out of the glob; without it Vite warns that those dynamic imports are ineffective (`glob()` skips them at runtime either way).
- Without a bundler, pass the catalogs directly: `load: { de, fr }`, or lazily: `load: { de: () => import("./locales/de/index.ts") }`, or a function `(locale, namespace?) => catalog`.

The config must use erasable TypeScript only (no `enum` or `namespace`), because the CLI loads it with Node's built-in type stripping. On Node.js older than 22.18, keep a `typedintl.config.json` instead.

### Checking other locales without annotations

`typedintl check` already enforces key and placeholder parity between locales. For editor errors too, add one type-only line next to the instance:

```ts
// src/i18n/parity.ts
import type { AssertLocales } from "typedintl";
import type * as en from "./locales/en";

type _ = AssertLocales<
  typeof en,
  { de: typeof import("./locales/de"); fr: typeof import("./locales/fr") }
>;
```

When a locale drifts, the error at that line names the locale, its missing keys and its unknown keys. Nothing is bundled. Annotating each file with `LocaleShape<typeof en>` (below) still works if you prefer the errors in the file itself.

## Start a single-page app

In the browser, call `ready()` before the first render:

```tsx
// src/main.tsx
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { i18n, IntlProvider } from "./i18n";

void i18n.ready().then(() => {
  createRoot(document.getElementById("root")!).render(
    <IntlProvider>
      <App />
    </IntlProvider>,
  );
});
```

`ready()` picks the stored locale, else the best match for `navigator.languages` (`de-CH` matches `de`), else the default. It loads that locale and resolves once it is active, so the default language never flashes. From then on, every locale change is stored and `<html lang>` follows it.

The `persist` option chooses the storage: `"localStorage"` (default), `"cookie"` (readable by your server's locale detection, which uses the same `locale` cookie name), `false`, or `{ storage, key, maxAge }`. Storage access is wrapped in `try`/`catch`, so a blocked `localStorage` keeps the choice in memory.

## Use it on a server

On a server, one instance is shared by every request. `forLocale(locale)` returns an immutable instance fixed to one locale, cached per locale, for request handlers, emails and jobs:

```ts
// src/i18n/server.ts
import { defineI18n } from "typedintl";
import config from "../../typedintl.config.ts";
import * as de from "./locales/de/index.ts";
import * as en from "./locales/en/index.ts";

export const i18n = defineI18n({ config, messages: en, load: { de } });

const t = i18n.forLocale("de").t;
t("hello", { name: "Ada" }); // "Hallo, Ada!"

export function greeting(requested: string): string {
  // isLocale is a type guard for "en" | "de" | "fr"
  const locale = i18n.isLocale(requested) ? requested : i18n.defaultLocale;
  return i18n.forLocale(locale).t("hello", { name: "Ada" });
}
```

Presets wire this into frameworks: `i18nMiddleware(i18n)` for [Hono](reference/server.md#typedintlserverhono), `createProxy(i18n, { routes })` for the [Next.js proxy](reference/next.md#createproxyi18n-options), and `localeMiddleware(i18n)` for [TanStack Start](reference/react.md#tanstack-start). `defineI18n` from `"typedintl"` is the same function without the React hooks.

## The lower-level API

`defineI18n` is built on `createIntl`, which stays available for full control (one instance per test or tenant, a different default syntax, `Register` for unbound hooks). The rest of this page uses it.

## Create an instance with `createIntl`

`createIntl` returns an isolated instance. There is no global state, so you can create one per test, per request or per tenant.

```ts
import { createIntl } from "typedintl";

const en = {
  greeting: "Hello {name}",
  nav: { home: "Home", about: "About" },
} as const;

const fr = {
  greeting: "Bonjour {name}",
  nav: { home: "Accueil", about: "À propos" },
} as const;

const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });

intl.t("greeting", { name: "Ada" }); // "Hello Ada"
intl.t("nav.home"); // "Home"

await intl.setLocale("fr");
intl.t("greeting", { name: "Ada" }); // "Bonjour Ada"
```

The options are:

| Option           | Type                                        | Purpose                                                                                                                                              |
| ---------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defaultLocale`  | a key of `locales`                          | Initial locale and last step of the fallback chain. Its catalog types `t()`.                                                                         |
| `locales`        | `Record<string, object \| undefined>`       | Every supported locale. Use `undefined` for locales that `load` fetches on demand.                                                                   |
| `locale`         | a key of `locales` (optional)               | Initial active locale, when it differs from `defaultLocale` (for example one instance per request). Missing keys still fall back to `defaultLocale`. |
| `fallbackLocale` | a key of `locales` (optional)               | Tried after the active locale and its BCP 47 parents, before `defaultLocale`.                                                                        |
| `syntax`         | a `SyntaxAdapter` (default `simpleSyntax`)  | Message syntax. See [Message syntax](guides/message-syntax.md).                                                                                      |
| `load`           | `(locale, namespace?) => catalog`           | Loads catalogs and namespaces lazily.                                                                                                                |
| `onMissing`      | `(event) => void`                           | Called for every miss, fallback and format error.                                                                                                    |
| `missing`        | `"key"` \| `"empty"` \| `(event) => string` | What `t()` returns when no locale can produce the message. Default `"key"`.                                                                          |

The instance exposes `t`, `getLocale()`, `setLocale()`, `preloadLocale()`, `loadNamespace()`, `has(key)`, `getSnapshot()` and `subscribe()`. `getLocale`, `has`, `getSnapshot` and `subscribe` are bound functions, so you can pass them around detached (for example to `useSyncExternalStore`).

## Typing rules for catalogs

typedintl infers keys and parameters from the type of your catalog objects. Two rules keep that inference working.

### Write the default catalog with `as const`

Without `as const`, TypeScript widens every message to `string` and the parameters are no longer known. Keys are still checked, but parameters are not: a missing or misspelled parameter compiles.

```ts
import { createIntl } from "typedintl";

const loose = { greeting: "Hello {name}" }; // widened to { greeting: string }
const looseIntl = createIntl({ defaultLocale: "en", locales: { en: loose } });
looseIntl.t("greeting", { nope: 1 }); // compiles: parameters are not checked

const strict = { greeting: "Hello {name}" } as const;
const strictIntl = createIntl({ defaultLocale: "en", locales: { en: strict } });
// @ts-expect-error "nope" is not a parameter of "greeting"
strictIntl.t("greeting", { nope: 1 });
// @ts-expect-error "name" is required
strictIntl.t("greeting");
```

If your catalogs live in JSON files, JSON imports are widened to `string` by TypeScript, so keys are checked but parameters are not. Declare the catalog in a `.ts` file with `as const` for parameter checking, or let `typedintl check` verify call-site params. See [JSON or TypeScript catalogs](guides/organizing-translations.md#json-or-typescript-catalogs).

### Type every other locale with `LocaleShape`

The default locale defines the shape. Annotate the other locales with `LocaleShape<typeof en>` so the compiler reports missing or extra keys instead of silently falling back at runtime.

```ts
import type { LocaleShape } from "typedintl";

const en = {
  greeting: "Hello {name}",
  nav: { home: "Home", about: "About" },
  steps: ["Create", "Review"],
} as const;

export const fr: LocaleShape<typeof en> = {
  greeting: "Bonjour {name}",
  nav: { home: "Accueil", about: "À propos" },
  steps: ["Créer", "Relire"],
};

export const de: LocaleShape<typeof en> = {
  greeting: "Hallo {name}",
  // @ts-expect-error property 'about' is missing
  nav: { home: "Startseite" },
  steps: ["Erstellen", "Prüfen"],
};
```

`LocaleShape` widens each string to `string` (translations are free to differ in text) but keeps the keys and the tuple lengths. Use `variableList` for arrays whose length may differ per locale (see [Organizing translations](guides/organizing-translations.md#keeping-locales-in-parity)). It does not check that a translation uses the same placeholders as the default locale. That is the job of `typedintl check` (the `icu-parity` rule), see [CLI](reference/cli.md).

## Calling `t`

`t` accepts a dotted string key, a selector, or a descriptor made with `msg`.

```ts
import { createIntl, msg } from "typedintl";

const en = {
  home: { title: "Welcome, {name}" },
  steps: ["Create", "Review"],
  status: { 200: "OK", 404: "Not found" },
  team: [{ name: "Ada", role: "Engineer" }],
} as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

// String key.
intl.t("home.title", { name: "Ada" });

// Selector: autocompletes by property access and survives renames in the editor.
// Selectors must be pure; the key is computed once per selector function and cached.
intl.t(($) => $.home.title, { name: "Ada" });

// Descriptor: JSON-serializable, so it can cross a network or be stored, then translated later.
const descriptor = msg("home.title", { name: "Ada" });
intl.t(descriptor);

// Arrays, maps and scopes.
intl.t.list("steps"); // ["Create", "Review"], typed readonly LocalizedString[]
intl.t.map("status"); // { 200: "OK", 404: "Not found" }, every entry optional
intl.t.match("status", 404); // "Not found"
intl.t.map("team", (item) => `${item.name()} (${item.role()})`); // ["Ada (Engineer)"]
const tHome = intl.t.scope("home");
tHome("title", { name: "Ada" });
```

`t` is typed from the default locale's catalog, but `t.list` and `t.map` return what the active locale has. Another locale's array can have a different length, and its object can lack keys, so `t.list` returns an array (not a tuple) and `t.map(key)` returns an object whose entries may be `undefined`.

`msg("key")` checks only that `key` is a string. To type a descriptor against a catalog, pass the catalog type explicitly and use a selector: `msg<typeof en>(($) => $.home.title, { name: "Ada" })`. For ICU catalogs, also pass the syntax id: `msg<typeof en, "icu">(...)`, otherwise params are checked as simple-syntax placeholders.

A param the message does not use is rejected with a readable error: `intl.t("home.title", { name: "Ada", extra: 1 })` reports `Type 'number' is not assignable to type '"[typedintl] unknown param — not used by this message"'`.

`t()` returns a `LocalizedString`: a `string` that is branded at the type level, so APIs can require translated text and refuse raw strings.

## Defaults at a glance

| Situation                                                     | What happens                                                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| A key is missing from every locale in the chain               | `t()` returns the key itself (`missing: "key"`) and calls `onMissing({ locale, key })`.                                              |
| `missing: "empty"`                                            | `t()` returns `""`.                                                                                                                  |
| `missing: (event) => string`                                  | `t()` returns whatever the function returns.                                                                                         |
| `t.list()` or `t.map()` finds nothing                         | Returns `[]` or `{}` regardless of `missing`.                                                                                        |
| The key is found only in a fallback locale                    | The fallback message is returned and `onMissing` is called with `fallbackLocale` set.                                                |
| The fallback chain                                            | Active locale, then its BCP 47 parents that exist in `locales` (`fr-CA` then `fr`), then `fallbackLocale`, then `defaultLocale`.     |
| A syntax adapter throws while formatting                      | `t()` does not throw. `onMissing` gets `reason: "format-error"` and the next locale in the chain is tried.                           |
| A syntax adapter throws while picking a key                   | Same as a format error. For example, `i18nextSyntax` with a non-BCP 47 locale key such as `en_US`, which `Intl.PluralRules` rejects. |
| `setLocale("xx")` for a locale not in `locales`               | Rejects with `[typedintl] Unknown locale "xx"`. The active locale is unchanged.                                                      |
| `setLocale` for a locale without a catalog and without `load` | Same rejection.                                                                                                                      |
| `onMissing` itself throws                                     | The error propagates out of `t()`. Keep the callback safe.                                                                           |
| `has(key)`                                                    | Checks the chain for a string at `key`. It does not format and does not call `onMissing`.                                            |

`t()` never throws on bad data. The one exception is a throwing `onMissing` or `missing` callback.

### Reporting missing translations

```ts
import { createIntl } from "typedintl";

const en = { greeting: "Hello" } as const;

const intl = createIntl({
  defaultLocale: "en",
  fallbackLocale: "en",
  locales: { en, fr: {} },
  onMissing: ({ locale, key, fallbackLocale, reason }) => {
    if (reason === "format-error") console.error(`Bad message ${key} in ${locale}`);
    else if (fallbackLocale !== undefined)
      console.warn(`${key} missing in ${locale}, used ${fallbackLocale}`);
    else console.error(`${key} missing everywhere`);
  },
  // Show nothing instead of a raw key in production UI.
  missing: process.env["NODE_ENV"] === "production" ? "empty" : "key",
});

await intl.setLocale("fr");
intl.t("greeting"); // "Hello", and onMissing runs with fallbackLocale "en"
```

## Testing

`createTestIntl` builds an instance with sensible defaults (`{ en: {} }` when you pass nothing) and records every missing-translation event in `intl.missing`.

```ts
import { createTestIntl } from "typedintl";

const intl = createTestIntl({ locales: { en: { hi: "Hi {name}" } as const } });

intl.t("hi", { name: "Ada" });
// @ts-expect-error not a key
intl.t("nope");
console.log(intl.missing.length); // 1: the "nope" lookup was recorded
```

See [Testing](guides/testing.md) for components, missing-key assertions and snapshots.

## Next steps

- [Organizing translations](guides/organizing-translations.md): file layout, nesting depth, namespaces, lazy loading
- [Message syntax](guides/message-syntax.md): ICU plurals, i18next compatibility, rich text
- [Type safety](guides/type-safety.md): exact params, `Register`, reading type errors
- [Formatting](guides/formatting.md) and [Testing](guides/testing.md)
- [Integrations](README.md#integrations): React, Next.js, TanStack Start, Node servers, forms, API errors
- [Reference](README.md#reference): every entry point, option and default
- [CLI](reference/cli.md) and [CI](tooling/ci.md) to check catalogs on every pull request
- [FAQ](faq.md) and [Troubleshooting](troubleshooting.md)
