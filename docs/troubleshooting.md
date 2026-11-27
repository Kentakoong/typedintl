# Troubleshooting

## Type errors

The catalog of common type errors (a misspelled key, a missing or extra parameter, a wrong parameter type, a missing locale key, rich-text renderers, `msg` with ICU) and how to read them lives in [Type safety](guides/type-safety.md#reading-type-errors). The sections below cover the limits and runtime problems.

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

## ICU: `select` or `plural` without `other`

ICU requires an `other` case in every `select`, `plural` and `selectordinal`. Without one the message fails to type-check, through a required ``[typedintl] select/plural needs an `other` case`` key that names the argument:

```ts
import { createIntl } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";

const en = { pronoun: "{who, select, male {He} female {She}}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });

// @ts-expect-error add an `other {They}` case
intl.t("pronoun", { who: "male" });
```

At runtime such a template fails to parse (`MISSING_OTHER_CLAUSE`), and `createIntl` reports a `format-error` and tries the next locale.

## Other ICU runtime errors

Other ICU errors you may meet at runtime, all reported the same way and found earlier by `typedintl check` (`icu-syntax` rule): an unbalanced or stray `}` (always an error), and an apostrophe that quotes more than you intended (`'{'` is a literal brace; write `''` for a literal apostrophe).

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

| Message                                                                         | Cause and fix                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[typedintl] Unknown locale "xx"`                                               | `setLocale` called with a locale that is not in `locales` (or has no catalog and no `load`).                                                                                                                                        |
| `[typedintl] Missing <IntlProvider>`                                            | A React hook ran outside a provider. Wrap the tree, and in Next.js use the client wrapper from [Next.js](integrations/nextjs.md).                                                                                                   |
| `setRequestLocale() called outside a React Server Component request scope`      | You called it in a route handler, Server Action or script. Use `runWithLocale(locale, fn)` from `typedintl/server`.                                                                                                                 |
| `setRequestLocale("x") conflicts with the enclosing runWithLocale("y") scope`   | Two different locales for one request. Pass the right one to `runWithLocale`.                                                                                                                                                       |
| `useTranslations is a client API; use it in a "use client" component`           | A client-only export (`useTranslations`, `useLocale`, `IntlProvider`, `T`, ...) ran in the React Server Components graph. Use `await getTranslations()` / `await getLocale()` there, or move the code into a `"use client"` module. |
| `getPathname(): refusing "javascript:..."`                                      | `getPathname` only passes through http(s), mailto and tel URLs. Other schemes throw (in any letter case) instead of producing a URL for `redirect()`.                                                                               |
| `Route param "slug" must not contain "." or ".." path segments`                 | An explicit route param would have escaped its segment (`/docs/../admin`). Validate or slugify user input before building the URL.                                                                                                  |
| `getTranslations(): unsupported locale "x"` (`RangeError`, client and server)   | The explicit `locale` is not in `locales`. Both builds reject it; omit it (or pass `""`) to use the active locale.                                                                                                                  |
| `Missing route param "id" for pattern "/users/[id]"`                            | A localized route with a dynamic segment was built without a value. Pass `params`, or a concrete path.                                                                                                                              |
| `Maximum ICU nesting depth (32) exceeded`, `Unexpected '}'`                     | Malformed ICU message; fix the catalog string.                                                                                                                                                                                      |
| `Compiled ICU messages have IR version 2, but this typedintl runtime expects 1` | `createICURuntimeSyntax` got output of `typedintl compile` from a different typedintl version. Install matching versions of `typedintl` and `@typedintl/cli`, then re-run `typedintl compile`.                                      |
| A key is returned instead of text                                               | The key is missing from the whole fallback chain. Check `onMissing`, or run `typedintl check`.                                                                                                                                      |

## Module and compiler setup

**`Cannot find module 'typedintl/server' or its corresponding type declarations`.** Subpath exports need a modern resolver. Use `"moduleResolution": "bundler"` (apps with a bundler) or `"node16"` / `"nodenext"` (Node ESM). Message params are typed the same under all three. The legacy `"node"` (node10) resolver ignores `exports` and cannot find any subpath.

**`require() of ES Module` or `Cannot use import statement outside a module`.** typedintl is ESM only; there is no CommonJS build. Use `"type": "module"` or a bundler, and `import` it. (Node 22.12+ can `require()` synchronous ES modules, but the supported way to consume typedintl is `import`.)

**Errors about `Object.hasOwn`, `Array.prototype.at`, `Intl.Segmenter` or similar.** Set `"lib"` to `es2022` or newer (`es2024` is fine). For `Intl.Segmenter` (used by `truncateGraphemes`) also make sure your runtime supports it.

**Peer dependency warnings.** `react`, `next`, `zod` and `@types/react` are optional peers. You only need the ones for subpaths you import: `react` for `typedintl/providers/react`, `next` for `typedintl/providers/next`, and `zod` only if you use the Zod error maps.
