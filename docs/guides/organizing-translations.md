# Organizing translations

This guide answers the questions every project asks once it has more than one screen: where do translation files live, how deep may keys nest, how do I split a big catalog, when do I load locales lazily, and how do translators fit in. The rules below are what typedintl's types and the `typedintl` CLI both understand, so following them keeps `tsc` and `typedintl check` in agreement.

Contents: [file layouts](#file-layouts), [JSON or TypeScript](#json-or-typescript-catalogs), [nesting depth](#nesting-and-key-depth), [key naming](#key-naming), [plurals and selects](#plurals-and-selects), [shared and feature namespaces](#shared-and-feature-namespaces), [composeCatalogs](#composing-catalogs), [locale parity](#keeping-locales-in-parity), [lazy loading](#lazy-loading-locales-and-namespaces), [dynamic keys](#dynamic-keys), [translators and TMS](#working-with-translators), [ICU precompilation](#precompiling-icu-for-production).

## File layouts

Pick one of three layouts. All of them work with `createIntl`, with `typedintl check` and with the export/import commands.

### One file per locale

Best for small apps (up to a few hundred messages).

```text
locales/
  en.json
  fr.json
  th.json
```

```json
{
  "nav": { "home": "Home", "about": "About" },
  "checkout": { "title": "Checkout", "pay": "Pay now" }
}
```

The CLI's default `catalogs` pattern (`locales/**/*.{json,ts,mts,js,mjs}`) already matches this. The locale is the file name.

### One folder per locale, one file per namespace

Best for medium and large apps and for lazy loading. A namespace is a top-level slice of the catalog, owned by one feature or team.

```text
locales/
  en/
    common.json
    checkout.json
    settings/
      profile.json
  fr/
    common.json
    checkout.json
    settings/
      profile.json
```

The file path **is** the namespace, and the file contains the bare messages, without repeating the namespace:

```json
{ "title": "Checkout", "pay": "Pay now" }
```

That file is `locales/en/checkout.json`, and its messages are the keys `checkout.title` and `checkout.pay`. `locales/en/settings/profile.json` becomes `settings.profile.*`. A file named `index.json` contributes no namespace, so use `locales/en/index.json` for messages that live at the root. The CLI infers locale and namespace from the path in exactly this way, and `intl.loadNamespace("settings.profile", "fr")` merges a file at the same dotted path at runtime.

### Colocated feature catalogs

Keep a feature's copy next to its code and let each file name its own top-level key:

```text
src/features/
  cart/
    cart.tsx
    en.json
    fr.json
  auth/
    auth.tsx
    en.json
    fr.json
```

```json
{ "cart": { "title": "Cart", "items": "{count, plural, one {# item} other {# items}}" } }
```

Here the file wraps its own `cart` key, because nothing in the path supplies a namespace. Tell the CLI which files belong to which locale with the map form of `catalogs`:

```json title="typedintl.config.json"
{
  "defaultLocale": "en",
  "locales": ["en", "fr"],
  "catalogs": {
    "en": "src/features/*/en.json",
    "fr": "src/features/*/fr.json"
  },
  "include": ["src/**/*.{ts,tsx}"]
}
```

Combine the fragments with [`composeCatalogs`](#composing-catalogs) or, with a bundler that supports `import.meta.glob`, load them lazily. Two features must not define the same top-level key: later fragments silently win in `composeCatalogs`.

### Which layout?

| Situation                                                 | Layout                                |
| --------------------------------------------------------- | ------------------------------------- |
| Under about 300 messages, one team                        | One file per locale                   |
| Several teams, lazy loading, or a TMS with per-file units | Folder per locale, file per namespace |
| Feature teams own their code and copy                     | Colocated feature catalogs            |

You can start with a single file and split it later: the keys do not change when a file `locales/en.json` becomes `locales/en/index.json` plus `locales/en/checkout.json` (move `checkout` out of `index.json`, drop the wrapping key).

## JSON or TypeScript catalogs

Both are first-class, but they differ in what the compiler can verify.

| Question                                | TypeScript catalog (`as const`)            | JSON catalog                                                                            |
| --------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------- |
| Keys checked by `tsc`                   | Yes                                        | Yes, when the object is passed to `createIntl` (keys are in the type)                   |
| Parameters checked by `tsc`             | Yes (`"Hello {name}"` requires `{ name }`) | **No.** `resolveJsonModule` widens every message to `string`                            |
| Parameters checked by `typedintl check` | Yes                                        | Yes: `missing-param` and `unknown-param` compare each call site with the default locale |
| Locale parity checked by `tsc`          | Yes, with `LocaleShape<typeof en>`         | No. Use `typedintl check` (`missing-key`, `extra-key`, `icu-parity`)                    |
| Translators and TMS tools               | Awkward (code)                             | Natural: export/import map to PO, XLIFF and JSON                                        |
| Comments, shared constants              | Yes                                        | No                                                                                      |
| Lazy loading with `load`                | Needs `export default` (see below)         | `import()` works as is                                                                  |
| ICU precompiled by the build plugins    | Yes, when read statically                  | Yes                                                                                     |

A pattern that works well for most teams:

- Write the **default locale as a TypeScript `as const` catalog**. It is the source of truth: `t()` is typed from it, parameters are exact and your editor autocompletes keys.
- Keep **other locales as JSON** (what translators and TMS tools produce) and load them lazily, or write them as `LocaleShape<typeof en>` TypeScript modules if you want compile-time parity.
- Run `typedintl check` in CI (see [CI](../tooling/ci.md)) to cover what types cannot: JSON parity, placeholder mismatches and plural categories.

If you start from JSON and want exact parameter types, `typedintl migrate --from json --to ts` writes `as const` modules. See [Migrating](../migrating.md).

```ts title="locales/en.ts"
// The default locale is the type source. `export default` makes the module usable with `load`.
const en = {
  common: { save: "Save", cancel: "Cancel" },
  checkout: { title: "Checkout", total: "Total: {amount}" },
} as const;

export default en;
```

```ts title="locales/fr.ts"
import type { LocaleShape } from "typedintl";
import type en from "./en";

const fr: LocaleShape<typeof en> = {
  common: { save: "Enregistrer", cancel: "Annuler" },
  checkout: { title: "Paiement", total: "Total : {amount}" },
};

export default fr;
```

Two details matter for TypeScript catalogs:

- `load` unwraps the `default` export of a module. A catalog module that only has a named export (`export const en = ...`) loads as an empty object, so give lazily loaded catalogs an `export default`.
- The CLI reads a TypeScript catalog statically from **one file**: the `default` export, or else the first exported `const`. It follows variables, spreads and `composeCatalogs(...)` or `variableList(...)` calls within that file, but it does not follow imports. Point `catalogs` at the files that hold the literals, not at a barrel that re-exports them.

## Nesting and key depth

Keys are dotted paths to string messages (`checkout.cart.title`). The type-level limit is **8 segments**: a message may sit at most 8 levels deep. An object at the eighth segment (so a message at the ninth) is where typing stops, and instead of silently losing keys the key union gets a branded marker:

```ts
import { createIntl } from "typedintl";

const en = {
  ok: { a: { b: { c: { d: { e: { f: { g: "eight segments: typed" } } } } } } },
  tooDeep: { a: { b: { c: { d: { e: { f: { g: { h: "nine segments: not typed" } } } } } } } },
} as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

intl.t("ok.a.b.c.d.e.f.g");
// @ts-expect-error nesting deeper than 8 levels is not typed
intl.t("tooDeep.a.b.c.d.e.f.g.h");
```

The error text names the limit: `... parameter of type '"tooDeep.a.b.c.d.e.f.g.[typedintl] nesting deeper than 8 levels is not typed"'`. The runtime has no limit; only the types stop. `typedintl check` has no depth limit either.

**Recommended depth is two to four segments**: `feature.section.message`. Deeper nesting makes keys long, makes selectors slow to autocomplete and increases type-checking cost. If you find yourself at five levels, you probably want a new namespace (`checkout.cart.item.title` becomes the `cart` namespace with `item.title`) and a scoped `t`:

```ts
import { createIntl } from "typedintl";

const en = { checkout: { cart: { item: { title: "Item" } } } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

const tCart = intl.t.scope("checkout.cart"); // keys are relative, and only these keys type-check
tCart("item.title");
```

Scoping also keeps large catalogs cheap to type-check, see [Troubleshooting](../troubleshooting.md#type-checking-is-slow).

## Key naming

- Name keys by **purpose and place**, not by the English text. `checkout.pay` survives a copy change; `checkout.payNow` becomes wrong when the button says "Continue".
- Use one casing convention. `camelCase` or `snake_case` both work and neither needs quoting in `$.checkout.payNow` selectors. Avoid `-` in keys: selectors then need `$["pay-now"]`.
- Do not put dots inside a key name. The dot is the path separator.
- Do not name keys `__proto__`, `constructor` or `prototype`. `composeCatalogs` drops them.
- Numeric keys are allowed and useful for HTTP-like lookups: `status: { 200: "OK", 404: "Not found" }` with `t.match("status", 404)`.
- Reserved by convention: the helpers in [API errors](../integrations/api-errors.md) read `errors.*` and `fields.*`, and the form helpers in [Forms](../integrations/forms.md) read `validation.*`. Keep those names for those purposes.

## Plurals and selects

Put the plural **inside one message** instead of splitting it across keys. With ICU syntax the translator sees the whole sentence and each locale supplies the categories it needs:

```ts
import { createIntl, type LocaleShape } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";

const en = {
  cart: { items: "{count, plural, =0 {Your cart is empty} one {# item} other {# items}}" },
  profile: { greeting: "{gender, select, female {She} male {He} other {They}} joined" },
} as const;

const pl: LocaleShape<typeof en> = {
  cart: {
    items:
      "{count, plural, =0 {Twój koszyk jest pusty} one {# przedmiot} few {# przedmioty} many {# przedmiotów} other {# przedmiotu}}",
  },
  profile: { greeting: "{gender, select, female {Dołączyła} male {Dołączył} other {Dołączyło}}" },
};

const intl = createIntl({ defaultLocale: "en", locales: { en, pl }, syntax: icuSyntax });
intl.t("cart.items", { count: 3 });
```

Which categories a locale needs depends on the language (`one` and `other` for English, `one`, `few`, `many` and `other` for Polish, only `other` for Japanese or Thai). The `plural-completeness` rule of `typedintl check` reports a missing category per locale. See [Message syntax](message-syntax.md#plurals-per-locale).

Place a plural or select message in the namespace of the feature that uses it. Do not move it to `common` just because two screens show a count: counts are rarely worded identically.

With the **simple** syntax there are no in-message plurals. Store the variants as sibling keys and pick one in code with `t.match`; with **i18next** syntax, `item_one` and `item_other` are siblings selected by `count`. See [Message syntax](message-syntax.md).

## Shared and feature namespaces

Use two kinds of namespace:

| Namespace              | Holds                                                                      | Rule of thumb                                                                          |
| ---------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `common`               | Generic words: Save, Cancel, Close, Back, Loading, Yes, No                 | Only text that is **identical in meaning** everywhere.                                 |
| One per feature        | `checkout`, `settings`, `auth`: titles, labels, descriptions, empty states | The feature owns its copy. Do not read another feature's keys.                         |
| `errors`, `validation` | API error messages and form validation messages                            | See [API errors](../integrations/api-errors.md) and [Forms](../integrations/forms.md). |
| `fields`               | Field labels used in error messages                                        | Read by the error resolver.                                                            |
| `meta` (optional)      | Page titles and descriptions for SEO                                       | Keeps head tags separate from UI copy.                                                 |

Sharing a message between features couples their wording. If two screens say "Save", share `common.save`. If two screens say "Save changes to your profile" and "Save changes to your team", they are different messages that happen to look alike; give each its own key. The `duplicate-value` rule of `typedintl check` points out candidates, and you decide.

In components, scope with the namespace so keys stay short: `useTranslations("checkout")` (React) or `getTranslations("checkout")` (Next.js).

## Composing catalogs

`composeCatalogs` deep-merges fragments left to right, replaces arrays rather than concatenating them, and keeps a precise merged type. Use it to assemble per-feature TypeScript fragments:

```ts title="src/i18n/en.ts"
import { composeCatalogs } from "typedintl";

const common = { common: { save: "Save", cancel: "Cancel" } } as const;
const cart = { cart: { title: "Cart", total: "Total: {amount}" } } as const;
const auth = { auth: { title: "Sign in" } } as const;

export const en = composeCatalogs(common, cart, auth);
```

```ts title="src/i18n/compose.ts"
import { createIntl } from "typedintl";
import { en } from "./en";

export const intl = createIntl({ defaultLocale: "en", locales: { en } });

intl.t("cart.total", { amount: "$5" });
intl.t("common.save");
```

In a real project each fragment lives in its feature folder (`src/features/cart/messages.en.ts`). Keep the top-level keys disjoint, because a later fragment replaces an earlier one at the same key. The CLI reads `composeCatalogs(a, b)` when `a` and `b` are variables of the same file.

## Keeping locales in parity

Parity means every locale has the same keys and messages with the same placeholders. typedintl gives you two layers, and you should use both:

1. **Compile time**: annotate every non-default locale with `LocaleShape<typeof en>`. A missing or extra key is a type error, and arrays keep their length.
2. **CI**: `typedintl check` reports missing and extra keys in JSON catalogs, placeholder and tag mismatches (`icu-parity`), and missing plural categories.

Arrays are the one place where lengths may differ per locale. Declare such an array with `variableList` in the default catalog:

```ts
import { variableList, type LocaleShape } from "typedintl";

const en = { tips: variableList(["Save often", "Use shortcuts"]) } as const;

export const fr: LocaleShape<typeof en> = {
  tips: ["Enregistrez souvent", "Utilisez les raccourcis", "Respirez"],
};
```

Partial translations are normal while a locale is being translated. The runtime falls back through the chain (active locale, BCP 47 parents, `fallbackLocale`, `defaultLocale`) and reports each fallback to `onMissing`, see [Getting started](../getting-started.md#defaults-at-a-glance).

## Lazy loading locales and namespaces

The default locale must be inline. It types `t()` and ends every fallback chain, so it is always in your bundle. Every other locale can be `undefined` in `locales` and fetched on demand with `load`, which keeps other languages out of the initial JavaScript.

```ts title="src/i18n/intl.ts"
import { createIntl } from "typedintl";
import en from "../../locales/en";

export const intl = createIntl({
  defaultLocale: "en",
  locales: { en, fr: undefined, th: undefined },
  // Called as load("fr") for the whole locale, or load("fr", "checkout") for one namespace.
  // The import attribute is required for JSON in Node ESM; Vite, webpack and Rollup accept it too.
  load: (locale, namespace) =>
    import(`../../locales/${locale}/${namespace ? namespace.replaceAll(".", "/") : "index"}.json`, {
      with: { type: "json" },
    }),
});
```

How the two shapes are used:

```ts title="src/i18n/usage.ts"
import { intl } from "./intl";

// Code splitting by locale: fetch `locales/fr/index.json`, then switch.
await intl.preloadLocale("fr"); // fetch without activating (for example on hover of a language menu)
await intl.setLocale("fr"); // fetch if needed, then activate

// Code splitting by namespace: fetch `locales/fr/checkout.json` when the checkout route opens
// and merge it at "checkout". Bare messages in the file, no wrapper.
await intl.loadNamespace("checkout"); // active locale
await intl.loadNamespace("checkout", "fr"); // explicit locale
```

Rules to design around:

- **Types come from the inline default catalog.** `t("checkout.pay")` type-checks because `checkout` is in the default catalog you passed, even when its French translation has not loaded yet. Keep the whole default catalog inline (it is the smallest one to keep), and lazy-load translations, not the type source. Until a namespace loads, `t()` falls back to the default locale and reports the miss to `onMissing`.
- **Namespaces map to file paths.** `loadNamespace("settings.profile")` calls `load(locale, "settings.profile")` and merges the result at `settings.profile`. The `replaceAll(".", "/")` above maps it to `locales/fr/settings/profile.json`.
- **Bundlers.** A template-literal `import()` makes Vite, webpack and Rollup emit one chunk per matching file. Keep the directory and extension literal in the template, as above, so the bundler can enumerate files.
- **With `defineI18n`, `glob()` builds this loader for you.** `load: glob(import.meta.glob(["./locales/*/*.ts", "!./locales/en/**"]))` loads each locale and namespace by path. Leave the default locale out of the glob, because its barrel is already bundled as `messages`; otherwise Vite reports the dynamic imports as ineffective. `glob()` skips those modules at runtime either way. See [`glob`](../reference/typedintl.md#globmodules-options).
- **A catalog module loaded this way needs a `default` export** (JSON modules already have one). Only the default export is merged.
- **JSON needs an import attribute outside bundlers.** Node ESM (server rendering, tests, scripts) rejects `import("./x.json")` without `{ with: { type: "json" } }`. Alternatively, write the lazily loaded catalogs as `.ts` modules with a default export.
- **Concurrency and failure.** Concurrent loads of the same locale or namespace share one request, the latest `setLocale` wins, and a failed load rejects and is retried by the next call.
- **Do the loading before rendering.** In React, call `loadNamespace` in a route loader or pass its promise to `useTranslations(namespace, promise)` to suspend, see [React](../integrations/react.md). In Next.js and Node servers, `await` it in the layout or request handler. See the framework guides in the [docs index](../README.md#integrations).

### Keep locale types out of the instance module

A `load` function in its own module often wants a `Locale` type. Do not derive it from the instance (`ReturnType<typeof intl.getLocale>`): the instance module imports the loader, the loader's types then depend on the instance, and TypeScript resolves the cycle by widening one side. Keys and `useTranslations` namespaces then collapse to `never` (or `any` with an implicit-any error), far from the real cause.

Declare the locale list and the default catalog in a standalone module that imports nothing from the instance, and derive every type from it:

```ts title="i18n/locales.ts"
import en from "../locales/en";

export const locales = ["en", "fr", "th"] as const;
export type Locale = (typeof locales)[number];
export { en };
```

```ts title="i18n/load.ts"
import type { Locale } from "./locales";

// Types come from locales.ts, never from the instance, so there is no cycle.
export const load = (locale: Locale, namespace?: string) =>
  import(`../locales/${locale}/${namespace ?? "index"}.json`, { with: { type: "json" } });
```

```ts title="i18n/intl.ts"
import { createIntl } from "typedintl";
import { load } from "./load";
import { en } from "./locales";

export const intl = createIntl({
  defaultLocale: "en",
  locales: { en, fr: undefined, th: undefined },
  load,
});
```

The rule of thumb: types flow from catalogs and locale lists into the instance, never back out of it into modules the instance imports.

## Dynamic keys

Keys built at runtime (`t(`status.${code}`)`) defeat both the compiler and the unused-key check. Prefer one of these typed alternatives, in order:

1. **A lookup object.** Store variants as a map in the catalog and index it with `t.match` or `t.map`. The compiler checks the map name, and the entries are typed individually.

```ts
import { createIntl } from "typedintl";

const en = { status: { pending: "Pending", shipped: "Shipped", 404: "Not found" } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

declare const orderStatus: "pending" | "shipped";
intl.t.match("status", orderStatus); // typed: only the existing entries are allowed
intl.t.match("status", 404);
```

2. **A key table with `satisfies`.** When the key depends on an enum, write the mapping once and let `satisfies` check each value against the catalog's keys.

```ts
import { createIntl, type LeafPaths } from "typedintl";

const en = { role: { admin: "Administrator", member: "Member" } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

type Role = "admin" | "member";
const roleKeys = { admin: "role.admin", member: "role.member" } as const satisfies Record<
  Role,
  LeafPaths<typeof en>
>;

export const roleLabel = (role: Role) => intl.t(roleKeys[role]);
```

3. **A runtime guard** for keys you cannot enumerate, such as ids from a CMS. `intl.has(key)` checks the fallback chain without formatting:

```ts
import { createIntl } from "typedintl";

const en = { hello: "Hello" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

export function labelFor(untrustedKey: string): string {
  return intl.has(untrustedKey as "hello") ? intl.t(untrustedKey as "hello") : "";
}
```

For keys that stay dynamic, tell the CLI which prefixes are built at runtime so they are not reported as unused: `"dynamicPrefixes": ["status.", "role."]`. See [CLI](../reference/cli.md#configuration).

## Working with translators

Translators and translation management systems (TMS) work with exports, not with your TypeScript. The CLI covers the round trip for JSON catalogs, flattening nested objects to dotted keys and unflattening them again:

```bash
# Source strings and a work file for one target language (XLIFF carries the source text).
typedintl export --format xliff --locale fr --default-locale en \
  --source locales/en.json --in locales/fr.json --out fr.xlf

# After translation, bring it back; keys keep their nesting.
typedintl import --format xliff --in fr.xlf --out locales/fr.json

# Then verify the result like any other change.
typedintl check --fail-on-warnings
typedintl compile    # only if you ship precompiled ICU messages
```

| Format  | Use it for                                                                                   |
| ------- | -------------------------------------------------------------------------------------------- |
| `po`    | Gettext-based tools and editors such as Poedit, Weblate and Crowdin's PO support.            |
| `xliff` | Most commercial TMS tools. Carries the source text and the source and target languages.      |
| `json`  | Tools that accept flat or nested JSON. `import --flat` keeps dotted keys instead of nesting. |

Practical advice:

- The **default locale is the source**. Keep it in code (or JSON) under review and send only changed strings to translators.
- Translators edit ICU syntax. Keep messages translatable: whole sentences, plurals and selects inside one message, no concatenation. `icu-parity` then catches a translator dropping `{count}` or a tag.
- The CLI reads **JSON** for export and import. If the default locale is a TypeScript catalog, export from a JSON copy, or keep every locale as JSON and use `typedintl migrate --from json --to ts` to generate typed modules from it in CI.
- Run `typedintl check` on the pull request that imports translations. A missing key, an unknown placeholder or a missing plural category fails the build before it ships. See [CI](../tooling/ci.md).

## Precompiling ICU for production

The ICU parser is most of the size of `typedintl/syntax/icu`. With Vite or Next.js, the build plugins (`typedintl()` from `@typedintl/cli/vite`, `withTypedintl()` from `@typedintl/cli/next`) precompile every catalog module, TypeScript or JSON, as it is bundled and drop the parser, with nothing generated on disk. Without them, because your catalogs are known at build time, parse them once with `typedintl compile` and ship only the 2.7 KB evaluator (`createICURuntimeSyntax` from `typedintl/syntax/icu/runtime`). `t()` keeps the same types. Add `typedintl compile` before your build, and `typedintl compile --check` in CI so a catalog edit without recompilation fails the build.

Messages that come from outside your repository (a TMS delivering strings at runtime) are not in the compiled map, so either recompile when they change or pass `parse: parseICU` as a fallback. The full walk-through is in [Message syntax](message-syntax.md#precompiling-icu-messages) and [CI](../tooling/ci.md#keep-precompiled-icu-messages-fresh).
