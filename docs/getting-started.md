# Getting started

This page covers installing typedintl, writing catalogs so TypeScript can check them, and what happens at runtime when something is missing.

## Install

```bash
pnpm add typedintl
```

typedintl is ESM only and needs Node.js 22.12 or newer, TypeScript 5.0 or newer (verified on 5.6 to 7.0) and a `lib` of `es2022` or newer. React 18/19, Next.js 14 to 16 and Zod 4 are optional peers.

## Create an instance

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

| Option           | Type                                        | Purpose                                                                            |
| ---------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `defaultLocale`  | a key of `locales`                          | Initial locale and last step of the fallback chain. Its catalog types `t()`.       |
| `locales`        | `Record<string, object \| undefined>`       | Every supported locale. Use `undefined` for locales that `load` fetches on demand. |
| `fallbackLocale` | a key of `locales` (optional)               | Tried after the active locale and its BCP 47 parents, before `defaultLocale`.      |
| `syntax`         | a `SyntaxAdapter` (default `simpleSyntax`)  | Message syntax. See [Message syntax](syntax.md).                                   |
| `load`           | `(locale, namespace?) => catalog`           | Loads catalogs and namespaces lazily.                                              |
| `onMissing`      | `(event) => void`                           | Called for every miss, fallback and format error.                                  |
| `missing`        | `"key"` \| `"empty"` \| `(event) => string` | What `t()` returns when no locale can produce the message. Default `"key"`.        |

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

If your catalogs live in JSON files, import them with `resolveJsonModule`. JSON imports are widened to `string`, so for parameter checking declare the catalog in a `.ts` file with `as const` (the CLI can convert JSON to a `.ts` module: `typedintl migrate --from json --to ts`).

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

`LocaleShape` widens each string to `string` (translations are free to differ in text) but keeps the keys and the tuple lengths. It does not check that a translation uses the same placeholders as the default locale. That is the job of `typedintl check` (the `icu-parity` rule), see [CLI](cli.md).

### Locale parity

Parity means every locale has the same keys. typedintl gives you two layers:

1. `LocaleShape<typeof en>` catches missing and extra keys at compile time.
2. `typedintl check` catches missing and extra keys in JSON catalogs, and placeholder, tag and plural-category mismatches in ICU messages, in CI.

Arrays are the one place where lengths may legitimately differ. Wrap such an array with `variableList` and the shape allows any length:

```ts
import { variableList, type LocaleShape } from "typedintl";

const en = { tips: variableList(["Save often", "Use shortcuts"]) } as const;
type Shape = LocaleShape<typeof en>;

export const fr: Shape = { tips: ["Enregistrez souvent", "Utilisez les raccourcis", "Respirez"] };
```

### Nesting limit

Path and selector types expand up to 8 levels of nesting. A string at the eighth segment is fine, an object below it is not typed. See [Troubleshooting](troubleshooting.md#nesting-deeper-than-8-levels-is-not-typed).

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

## Compose catalogs

`composeCatalogs` deep-merges catalog fragments left to right and keeps a precise merged type. Later fragments win, arrays are replaced rather than concatenated, and the keys `__proto__`, `constructor` and `prototype` are dropped.

```ts
import { composeCatalogs, createIntl } from "typedintl";

const common = { actions: { save: "Save", cancel: "Cancel" } } as const;
const checkout = { checkout: { title: "Checkout", pay: "Pay now" } } as const;

const en = composeCatalogs(common, checkout);
const intl = createIntl({ defaultLocale: "en", locales: { en } });

intl.t("checkout.pay");
intl.t("actions.save");
```

## Load catalogs lazily

Put `undefined` in `locales` for a locale and give `load` a function. The catalog is fetched the first time that locale is activated or preloaded. The default locale must have an inline catalog, because it types `t()` and ends every fallback chain.

```ts
import { createIntl } from "typedintl";

const en = { greeting: "Hello", checkout: { pay: "Pay now" } } as const;

const intl = createIntl({
  defaultLocale: "en",
  locales: { en, fr: undefined, de: undefined },
  load: (locale, namespace) =>
    import(`./locales/${locale}${namespace ? `/${namespace}` : ""}.json`),
});

await intl.preloadLocale("fr"); // fetch without activating
await intl.setLocale("fr"); // fetch if needed, then activate
await intl.loadNamespace("checkout", "fr"); // merge ./locales/fr/checkout.json at "checkout"
```

Details worth knowing:

- Concurrent loads of the same locale or namespace share one request.
- If you call `setLocale` twice quickly, the later call wins even if the earlier load finishes last.
- A failed load rejects the promise and is not cached, so a later call retries.
- `load` may return an ES module namespace object. Its `default` export is used.
- `getSnapshot()` increases on every locale switch and every catalog or namespace load, which is what `useSyncExternalStore` needs.

## Defaults at a glance

| Situation                                                     | What happens                                                                                                                     |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| A key is missing from every locale in the chain               | `t()` returns the key itself (`missing: "key"`) and calls `onMissing({ locale, key })`.                                          |
| `missing: "empty"`                                            | `t()` returns `""`.                                                                                                              |
| `missing: (event) => string`                                  | `t()` returns whatever the function returns.                                                                                     |
| `t.list()` or `t.map()` finds nothing                         | Returns `[]` or `{}` regardless of `missing`.                                                                                    |
| The key is found only in a fallback locale                    | The fallback message is returned and `onMissing` is called with `fallbackLocale` set.                                            |
| The fallback chain                                            | Active locale, then its BCP 47 parents that exist in `locales` (`fr-CA` then `fr`), then `fallbackLocale`, then `defaultLocale`. |
| A syntax adapter throws while formatting                      | `t()` does not throw. `onMissing` gets `reason: "format-error"` and the next locale in the chain is tried.                       |
| `setLocale("xx")` for a locale not in `locales`               | Rejects with `[typedintl] Unknown locale "xx"`. The active locale is unchanged.                                                  |
| `setLocale` for a locale without a catalog and without `load` | Same rejection.                                                                                                                  |
| `onMissing` itself throws                                     | The error propagates out of `t()`. Keep the callback safe.                                                                       |
| `has(key)`                                                    | Checks the chain for a string at `key`. It does not format and does not call `onMissing`.                                        |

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

## Register the instance (optional)

`intl.t` is always typed. Exports that are not bound to an instance, such as the React hooks from `typedintl/providers/react`, accept any key unless you pass the catalog as a generic. If your app has one instance, register it once and they pick up its catalog, locales and syntax:

```ts title="src/i18n.ts"
import { createIntl } from "typedintl";

const en = { greeting: "Hello {name}" } as const;

export const intl = createIntl({ defaultLocale: "en", locales: { en } });

declare module "typedintl" {
  interface Register {
    intl: typeof intl;
  }
}
```

See [React](react.md#register-the-instance-once) for what the registration types.

## Next steps

- [Message syntax](syntax.md) for ICU plurals, i18next compatibility and rich text
- [React](react.md) or [Next.js](nextjs.md) for providers and hooks
- [CLI](cli.md) to check catalogs in CI
