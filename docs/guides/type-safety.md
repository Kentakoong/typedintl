# Type safety

typedintl has no code generation. Every guarantee below comes from TypeScript types computed from the objects you pass to `createIntl`. This guide lists what is checked, where each check stops, and how to read the errors.

## What is checked

| Check                                    | When it works                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| `t("key")` exists                        | Always: keys come from the default locale's catalog, even when it is a widened JSON import. |
| Parameters are required, exact and typed | The default catalog is `as const` (or otherwise has literal message types).                 |
| Other locales have the same keys         | They are annotated `LocaleShape<typeof en>`.                                                |
| `setLocale("xx")` is a configured locale | Always: the locale union comes from the keys of `locales`.                                  |
| Rich-text renderers per tag              | Always for literal messages; the result type follows what the renderers return.             |
| Route params of localized routes         | `defineLocalizedRoutes` is given `pathnames`.                                               |
| Error codes have translations            | You declare the contract with `VerifyErrorMessages`.                                        |
| Call-site params for JSON catalogs       | Not by `tsc`. `typedintl check` covers it (`missing-param`, `unknown-param`).               |

## Catalogs and exact parameters

Write the default catalog with `as const`. TypeScript then keeps each message as a string literal type and the library parses it at the type level: `"Hello {name}"` requires `{ name: string | number }`, and anything else is an error.

```ts
import { createIntl, type LocaleShape } from "typedintl";

const en = { greeting: "Hello {name}", nav: { home: "Home" } } as const;
const fr: LocaleShape<typeof en> = { greeting: "Bonjour {name}", nav: { home: "Accueil" } };
const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });

intl.t("greeting", { name: "Ada" });
// @ts-expect-error "name" is required
intl.t("greeting");
// @ts-expect-error "nope" is not a parameter of "greeting"
intl.t("greeting", { name: "Ada", nope: 1 });
// @ts-expect-error not a locale
void intl.setLocale("de");
```

Parameters are **exact**: a parameter the message does not use is rejected, because it usually means the message and the call drifted apart. Which parameter types each message syntax requires is in the [parameter table](message-syntax.md#parameter-inference).

Selectors are the editor-friendly form of a key. They autocomplete by property access and rename safely:

```ts
import { createIntl } from "typedintl";

const en = { home: { title: "Welcome, {name}" } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

intl.t(($) => $.home.title, { name: "Ada" });
```

## Message descriptors with `msg`

`msg` creates a JSON-serializable descriptor that can cross a network, sit in a database or be returned from a function, and be translated later with the viewer's locale. `t(descriptor)` checks the key and params against the instance's catalog when you finally call it. To check at creation, pass the catalog type, and for ICU catalogs the syntax id:

```ts
import { createIntl, msg } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";

const en = { inbox: "{count, plural, one {# message} other {# messages}}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });

const checked = msg<typeof en, "icu">(($) => $.inbox, { count: 2 });
const unchecked = msg("inbox", { count: 2 });
intl.t(checked);
intl.t(unchecked);
```

## Registering one instance

`intl.t` is always fully typed. Exports that are not bound to an instance (the React hooks from `typedintl/providers/react`, `createErrorResolver`, `tiError`) accept any key unless told the catalog. In an app with a single instance, augment `Register` once and they all pick up its catalog, locales and syntax:

```ts title="src/i18n.ts"
import { createIntl } from "typedintl";

const en = { greeting: "Hello {name}", auth: { title: "Sign in" } } as const;

export const intl = createIntl({ defaultLocale: "en", locales: { en, fr: en } });

declare module "typedintl" {
  interface Register {
    intl: typeof intl;
  }
}
```

```tsx title="src/title.tsx"
import { T, useLocale, useTranslations } from "typedintl/providers/react";

export function Title() {
  const t = useTranslations();
  const tAuth = useTranslations("auth");
  const [locale, setLocale] = useLocale(); // locale: "en" | "fr"
  return (
    <>
      <h1>{t("greeting", { name: "Ada" })}</h1>
      <h2>{tAuth("title")}</h2>
      <T id="greeting" params={{ name: "Ada" }} />
      <button onClick={() => void setLocale(locale === "en" ? "fr" : "en")}>{locale}</button>
    </>
  );
}
```

A misspelled key (`t("greting")`) or locale (`setLocale("de")`) is then a type error. A scoped hook such as `useTranslations("auth")` checks keys and params against that namespace only, at any nesting depth (`useTranslations("checkout.payment")`). Augmentation is global to the TypeScript program, so register at most one instance.

## `createReactIntl`: types without generics

When an app has several instances, or you prefer explicit modules over global augmentation, `createReactIntl(intl)` returns a provider, hooks and a `T` component already typed against that instance. This is the recommended entry point. See [React](../integrations/react.md#set-up-with-createreactintl).

## Typed localized routes

`defineLocalizedRoutes` with `pathnames` makes `withLocale` and `build` accept only known routes, and infers the params from the route's dynamic segments (`[id]` requires `id`, `[...slug]` requires `slug`, `[[...slug]]` makes it optional):

```ts
import { defineLocalizedRoutes } from "typedintl/seo";

const routes = defineLocalizedRoutes({
  locales: ["en", "de"],
  defaultLocale: "en",
  prefixMode: "as-needed",
  pathnames: { "/about": { de: "/ueber-uns" }, "/users/[id]": { de: "/nutzer/[id]" } },
});

routes.withLocale("/users/[id]", "de", { id: "42" }); // "/de/nutzer/42"
// @ts-expect-error "/contact" is not a route
routes.withLocale("/contact", "de");
// @ts-expect-error `id` is missing
routes.withLocale("/users/[id]", "de", {});
```

See [Locale detection and routing](locale-detection-and-routing.md#typed-routes).

## Where the types stop

- **Nesting deeper than 8 segments** is not typed. See [Organizing translations](organizing-translations.md#nesting-and-key-depth).
- **Very long ICU messages** (more than 40 cases in one `plural` or `select`, more than 80 arguments and branches, more than 128 nested braces) get a `"[typedintl] message too complex"` parameter. See [Troubleshooting](../troubleshooting.md#message-too-complex).
- **Loaded translations are not type-checked.** Only the default locale you pass to `createIntl` types `t()`. Other locales loaded from JSON or a TMS are verified by `typedintl check`, not by `tsc`.
- **Dynamic keys** (`t(`a.${b}`)`) are not typed. See [Organizing translations](organizing-translations.md#dynamic-keys).

## Reading type errors

`t` is an overloaded function (selector, descriptor and string-key forms). When no overload matches, TypeScript prints "No overload matches this call" and shows the complaint of one overload. Read the lines after **"The last overload gave the following error"**. The string-key overload is declared last on purpose, so a mistyped key reports against the union of valid keys.

The examples below compile as written: each error is marked with `// @ts-expect-error`, and the text of the real compiler message follows.

### A misspelled key

```ts
import { createIntl } from "typedintl";

const en = { greeting: "Hello {name}", nav: { home: "Home" } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

// @ts-expect-error "nav.hom" is not a key
intl.t("nav.hom");
```

```text
Argument of type '"nav.hom"' is not assignable to parameter of type '"greeting" | "nav.home"'.
```

Fix the key. Keys are dotted paths to string leaves; a path to an object (`"nav"`) is not a message. For objects use `t.scope("nav")`, `t.map("nav")` or `t.list`.

### A missing required parameter

```ts
import { createIntl } from "typedintl";

const en = { greeting: "Hello {name}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

// @ts-expect-error "name" is required
intl.t("greeting");
```

```text
Argument of type 'string' is not assignable to parameter of type 'MessageDescriptor<"greeting", undefined> & { readonly params?: undefined; }'.
```

This message is misleading: it comes from the descriptor overload. When a string key is "not assignable to a `MessageDescriptor`", the actual problem is almost always a missing params argument. Pass `{ name: "Ada" }`.

### An extra or misspelled parameter

```ts
import { createIntl } from "typedintl";

const en = { greeting: "Hello {name}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

// @ts-expect-error "nam" is not a parameter of "greeting"
intl.t("greeting", { nam: "Ada" });
// @ts-expect-error "other" is an extra parameter
intl.t("greeting", { name: "Ada", other: 1 });
```

```text
Object literal may only specify known properties, but 'nam' does not exist in type 'Exact<Prettify<{ readonly name: string | number; }>, ...>'. Did you mean to write 'name'?
Type 'number' is not assignable to type 'never'.
```

Parameters are exact. An unused parameter is an error on purpose: it usually means the message and the call site drifted apart.

### The wrong type for a parameter

```ts
import { createIntl } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";

const en = { inbox: "{count, plural, one {# message} other {# messages}}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });

// @ts-expect-error count must be a number
intl.t("inbox", { count: "3" });
```

```text
Type 'string' is not assignable to type 'number'.
```

See the [parameter table](message-syntax.md#parameter-inference) for the type each argument kind requires.

### Parameters are not checked at all

If `t("greeting", { anything: 1 })` compiles, the catalog was not declared `as const`, so its messages were widened to `string`. Add `as const` to the default-locale catalog. For catalogs loaded from JSON, `resolveJsonModule` widens strings too: generate `.ts` catalogs with `typedintl migrate --from json --to ts`.

### Keys or namespaces are `never`

If every key is rejected with "not assignable to parameter of type 'never'", or `useTranslations("checkout")` accepts no namespace, look for an import cycle through the instance. A typical one: `intl.ts` imports a loader module, and the loader derives its `Locale` type from the instance (`ReturnType<typeof intl.getLocale>`). TypeScript breaks the cycle by widening one side, and the catalog type is lost. Declare `const locales = [...] as const` and the default catalog in a standalone module and derive `Locale` from that, as shown in [Organizing translations](organizing-translations.md#keep-locale-types-out-of-the-instance-module).

The same symptom appears when the default catalog is typed as a plain `Record<string, string>` or loaded from JSON without `as const`; see [Parameters are not checked at all](#parameters-are-not-checked-at-all).

### A locale is missing a key

```ts
import type { LocaleShape } from "typedintl";

const en = { nav: { home: "Home", about: "About" } } as const;

export const de: LocaleShape<typeof en> = {
  // @ts-expect-error property 'about' is missing
  nav: { home: "Startseite" },
};
```

```text
Property 'about' is missing in type '{ home: string; }' but required in type '{ readonly home: string; readonly about: string; }'.
```

Add the key. If an array may legitimately have a different length in some locale, declare it with `variableList([...])` in the default catalog.

### `setLocale` rejects a locale

```ts
import { createIntl } from "typedintl";

const en = { hi: "Hi" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en, fr: { hi: "Salut" } } });

// @ts-expect-error "de" is not configured
void intl.setLocale("de");
```

```text
Argument of type '"de"' is not assignable to parameter of type '"en" | "fr"'.
```

At runtime, `setLocale` with a locale that is not in `locales` rejects with `[typedintl] Unknown locale "de"` and leaves the active locale unchanged. Locales that come from user input (a cookie, a URL) should be validated first with `detectLocale` or `isValidLocale(value, supported)`, which narrows `value` to the supported union only when it matches one exactly.

### Rich text: a renderer is required

```ts
import { createIntl } from "typedintl";

const en = { terms: "Accept the <link>terms</link>" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

// @ts-expect-error the "link" renderer is required
intl.t("terms");

// Assigning rich text to a string fails when a renderer returns a non-string.
// @ts-expect-error the result is a list of parts
const text: string = intl.t("terms", { link: (children) => ({ children }) });
```

```text
Type 'readonly (string | { children: string; })[]' is not assignable to type 'string'.
```

A message with tags needs one renderer per tag name. If every renderer returns a string, the result is a plain string. If one returns anything else, the result is a list of parts, which React renders directly. See [Rich text](message-syntax.md#rich-text).

### `msg` with a selector and ICU

```ts
import { msg } from "typedintl";

const en = { inbox: "{count, plural, one {#} other {#}}" } as const;

// @ts-expect-error without "icu", params are checked as simple-syntax placeholders
msg<typeof en>(($) => $.inbox, { count: 2 });

// Correct: name the syntax.
msg<typeof en, "icu">(($) => $.inbox, { count: 2 });
```

```text
Object literal may only specify known properties, and 'count' does not exist in type 'Prettify<{ readonly "#": string | number; }>'.
```

`msg("key", params)` with a string key does not need the syntax argument. A selector does, because the params must be typed from the message text.
