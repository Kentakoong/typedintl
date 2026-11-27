# Troubleshooting

## Reading typedintl type errors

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

See the [parameter table](syntax.md#parameter-inference) for the type each argument kind requires.

### Parameters are not checked at all

If `t("greeting", { anything: 1 })` compiles, the catalog was not declared `as const`, so its messages were widened to `string`. Add `as const` to the default-locale catalog. For catalogs loaded from JSON, `resolveJsonModule` widens strings too: generate `.ts` catalogs with `typedintl migrate --from json --to ts`.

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

A message with tags needs one renderer per tag name. If every renderer returns a string, the result is a plain string. If one returns anything else, the result is a list of parts, which React renders directly. See [Rich text](syntax.md#rich-text).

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

## Nesting deeper than 8 levels is not typed

Key, selector and scope types expand at most 8 levels of nested objects. Past that, the key union contains a marker instead of silently losing keys:

```ts
import { createIntl } from "typedintl";

const en = { a: { b: { c: { d: { e: { f: { g: { h: { i: "deep" } } } } } } } } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

// @ts-expect-error depth 9 is not typed
intl.t("a.b.c.d.e.f.g.h.i");
```

```text
Argument of type '"a.b.c.d.e.f.g.h.i"' is not assignable to parameter of type '"a.b.c.d.e.f.g.[typedintl] nesting deeper than 8 levels is not typed"'.
```

A string at the eighth segment is fine; an object at the eighth segment is where typing stops. Flatten the catalog (`"a.b.c.d.e.f.g.h.i"` is a valid flat key at any depth if you keep it as a single property name) or restructure so that the nesting is shallower. Deep nesting is also a smell: namespaces by feature (`checkout.cart.title`) rarely need more than 3 or 4 levels.

## Message too complex

The type-level ICU parser is bounded so that checking a catalog stays fast. A message that exceeds a limit gets a required parameter named `"[typedintl] message too complex"`, so calls fail to compile instead of accepting anything:

| Limit                                              | Reason in the error                                      |
| -------------------------------------------------- | -------------------------------------------------------- |
| More than 40 cases in one `plural` / `select`      | `more than 40 select cases`, `more than 40 plural cases` |
| More than 80 arguments and branches in one message | `more than 80 arguments and branches`                    |
| More than 128 nested braces in one argument        | `argument block nests more than 128 braces`              |

```text
Object literal may only specify known properties, and 'n' does not exist in type 'Exact<Prettify<{ readonly "[typedintl] message too complex": "more than 40 select cases"; }>, ...>'.
```

The runtime has no such limits (the parser itself allows nesting to 32 levels), only the types do. Fixes, in order of preference:

1. Split the message. A `select` with dozens of cases is usually a lookup table: store one message per case in an object and use `t.match("status", value)`, which types each entry on its own.
2. Move the big select out of the message and choose the variant in code.
3. As a last resort, keep that message in a separate catalog that you call through an untyped wrapper.

## ICU: unsupported argument types

ICU's `spellout`, `duration` and `ordinal` argument types (and anything else that is not `number`, `date`, `time`, `plural`, `selectordinal` or `select`) are not supported by the runtime. They are also reported when you call the message:

```ts
import { createIntl } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";

const en = { spelled: "{n, spellout}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });

// @ts-expect-error unsupported ICU argument type
intl.t("spelled", { n: 1 });
```

```text
Object literal may only specify known properties, and 'n' does not exist in type 'Exact<Prettify<{ readonly "[typedintl] unsupported ICU argument type": "spellout"; }>, ...>'.
```

For spelled-out numbers, format in code (for example with `Intl.NumberFormat` and a locale-specific library) and pass the result as a string argument. At runtime such a template throws `ICUSyntaxError`, which `createIntl` reports as a `format-error` to `onMissing` before it tries the next locale.

Other ICU errors you may meet at runtime, all reported the same way and found earlier by `typedintl check` (`icu-syntax` rule): an unbalanced or stray `}` (always an error), a `plural` or `select` with no `other` case, and an apostrophe that quotes more than you intended (`'{'` is a literal brace; write `''` for a literal apostrophe).

## Type-checking is slow

typedintl does its work in the type system, so very large catalogs cost compile time. If `tsc` or your editor slows down after adding catalogs:

1. **Measure first.** `tsc --noEmit --extendedDiagnostics` shows total check time and instantiations; `tsc --generateTrace trace` and the trace viewer show which expression is expensive.
2. **Scope `t`.** `t.scope("checkout")`, `useTranslations("checkout")` and `getTranslations("checkout")` check keys against one subtree instead of the whole catalog union.
3. **Keep catalogs shallow and messages simple.** The number of leaf paths and the length of ICU messages drive the cost. Split giant `plural` and `select` messages as described above.
4. **Split catalogs by feature** and combine them with `composeCatalogs`. This keeps files manageable; if one default catalog is truly huge, scoping (step 2) is what keeps individual call sites cheap.
5. **Use a current TypeScript.** The library is verified on TypeScript 5.6 through 7.0; newer compilers are generally faster at large unions.
6. **Avoid `msg(selector)` with very large catalogs.** Its type is a union over every leaf path. Prefer `msg("key", params)` there; the descriptor is still checked when you call `t(descriptor)`.

If a single call reports "Type instantiation is excessively deep and possibly infinite", scope that call (step 2) or simplify the message it targets.

## Runtime messages

| Message                                                                             | Cause and fix                                                                                                                                                              |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[typedintl] Unknown locale "xx"`                                                   | `setLocale` called with a locale that is not in `locales` (or has no catalog and no `load`).                                                                               |
| `[typedintl] Missing <IntlProvider>`                                                | A React hook ran outside a provider. Wrap the tree, and in Next.js use the client wrapper from [Next.js](nextjs.md#3-layout-pin-the-locale-and-mount-the-client-provider). |
| `setRequestLocale() called outside a React Server Component request scope`          | You called it in a route handler, Server Action or script. Use `runWithLocale(locale, fn)` from `typedintl/server`.                                                        |
| `setRequestLocale("x") conflicts with the enclosing runWithLocale("y") scope`       | Two different locales for one request. Pass the right one to `runWithLocale`.                                                                                              |
| `useTranslations() is client-only and cannot be called in a React Server Component` | Use `await getTranslations()` in Server Components.                                                                                                                        |
| `getTranslations(): unsupported locale "x"` (`RangeError`, client build)            | The explicit `locale` is not in `locales`. (The server build ignores it and uses the request locale.)                                                                      |
| `Missing route param "id" for pattern "/users/[id]"`                                | A localized route with a dynamic segment was built without a value. Pass `params`, or a concrete path.                                                                     |
| `Maximum ICU nesting depth (32) exceeded`, `Unexpected '}'`                         | Malformed ICU message; fix the catalog string.                                                                                                                             |
| A key is returned instead of text                                                   | The key is missing from the whole fallback chain. Check `onMissing`, or run `typedintl check`.                                                                             |

## Module and compiler setup

**`Cannot find module 'typedintl/server' or its corresponding type declarations`.** Subpath exports need a modern resolver. Use `"moduleResolution": "bundler"` (apps with a bundler) or `"node16"` / `"nodenext"` (Node ESM). The legacy `"node"` (node10) resolver ignores `exports` and cannot find any subpath.

**`require() of ES Module` or `Cannot use import statement outside a module`.** typedintl is ESM only; there is no CommonJS build. Use `"type": "module"` or a bundler, and `import` it. (Node 22.12+ can `require()` synchronous ES modules, but the supported way to consume typedintl is `import`.)

**Errors about `Object.hasOwn`, `Array.prototype.at`, `Intl.Segmenter` or similar.** Set `"lib"` to `es2022` or newer (`es2024` is fine). For `Intl.Segmenter` (used by `truncateGraphemes`) also make sure your runtime supports it.

**Peer dependency warnings.** `react`, `next`, `zod` and `@types/react` are optional peers. You only need the ones for subpaths you import: `react` for `typedintl/providers/react`, `next` for `typedintl/providers/next`, and `zod` only if you use the Zod error maps.
