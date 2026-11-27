# Syntaxes

A syntax adapter decides how a message string is read: which placeholders it declares (typed at compile time) and how it is formatted at runtime. Pass one to `createIntl({ syntax })`. Guide: [Message syntax](../guides/message-syntax.md).

| Import                         | Adapter                                 | Messages look like                              | Gzip    |
| ------------------------------ | --------------------------------------- | ----------------------------------------------- | ------- |
| `typedintl`                    | `simpleSyntax` (default)                | `Hello {name}`, `Read <a>terms</a>`             | in core |
| `typedintl/syntax/icu`         | `icuSyntax`, `createICUSyntax(options)` | `{count, plural, one {# item} other {# items}}` | 11.2 KB |
| `typedintl/syntax/icu/runtime` | `createICURuntimeSyntax(options)`       | the same, precompiled by `typedintl compile`    | 2.9 KB  |
| `typedintl/syntax/i18next`     | `i18nextSyntax()`                       | `{{name}}`, `item_one` / `item_other` keys      | 0.6 KB  |

The syntax also types your parameters: with `icuSyntax`, `{count, plural, ...}` requires a `number`; with the simple syntax `{name}` accepts `string | number`.

## `simpleSyntax`

The default. `{name}` is replaced by a string or number param; each `<tag>...</tag>` is a required renderer param (self-closing `<br/>` receives an empty string). Unknown placeholders stay verbatim. Tags are scanned in linear time even for unbalanced or deeply nested input. There is no plural logic: choose the variant in code with `t.match`, or use ICU.

## `typedintl/syntax/icu`

ICU MessageFormat 1.0 backed by `@formatjs/icu-messageformat-parser` and the platform's `Intl`.

```ts
import { createICUSyntax, icuSyntax, parseICU, ICUSyntaxError } from "typedintl/syntax/icu";
```

### `icuSyntax` and `createICUSyntax(options?)`

`icuSyntax` is a shared `createICUSyntax()` instance. Create your own to add named styles or tune the cache; each instance owns its template and formatter caches.

| Option      | Type             | Default | Description                                                                                                                                                     |
| ----------- | ---------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `styles`    | `ICUNamedStyles` | none    | Named styles for `{n, number, name}`, `{d, date, name}` and `{t, time, name}`: `{ number?: Record<string, Intl.NumberFormatOptions>, date?: ..., time?: ... }`. |
| `cacheSize` | `number`         | `256`   | Maximum `Intl` formatter instances kept by the adapter. Compiled templates are cached separately, once per distinct template.                                   |

```ts
import { createIntl } from "typedintl";
import { createICUSyntax } from "typedintl/syntax/icu";

const en = { total: "Total {amount, number, eur}" } as const;

const intl = createIntl({
  defaultLocale: "en",
  locales: { en },
  syntax: createICUSyntax({ styles: { number: { eur: { style: "currency", currency: "EUR" } } } }),
});

intl.t("total", { amount: 5 }); // "Total €5.00"
```

Builtin styles are `integer`, `percent`, `decimal`, `scientific`, `compact` and number skeletons for `number`, and `short`, `medium`, `long`, `full` for `date` and `time`. `format()` throws `ICUSyntaxError` for malformed templates, a missing `other` case, unsupported argument types (`spellout`, `duration`, `ordinal`) and nesting deeper than 32; `createIntl` catches it, reports `reason: "format-error"` to `onMissing` and tries the next locale.

### `parseICU(source)`

```typescript
function parseICU(source: string): {
  ir: IRMessage;
  params: readonly string[];
  tags: readonly string[];
};
```

Parse a template to the intermediate representation the evaluator runs, plus the argument and tag names in first-use order. Throws `ICUSyntaxError` (`offset`, `line`, `column`, and a message ending with `(at line:column)`). Used by `typedintl compile` and by the runtime syntax's `parse` fallback.

## `typedintl/syntax/icu/runtime`

```typescript
function createICURuntimeSyntax(options: ICURuntimeSyntaxOptions): SyntaxAdapter<"icu">;
```

Formats templates precompiled by `typedintl compile`, without bundling the ICU parser. It has the same id (`"icu"`) and parameter types as `icuSyntax`. Throws at creation when `compiled.version` does not match the runtime; re-run `typedintl compile`.

| Option                | Type                              | Default  | Description                                                                                                                                                                                                                                |
| --------------------- | --------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `compiled`            | `ICUCompiledMessages`             | required | The module generated by `typedintl compile`: `{ version, messages }`.                                                                                                                                                                      |
| `parse`               | `(template) => { ir: IRMessage }` | none     | Parser for templates missing from `compiled` (strings loaded at runtime). Pass `parseICU` to opt back into runtime parsing. Without it an unknown template throws `ICUNotCompiledError`, which `createIntl` reports as a `"format-error"`. |
| `styles`, `cacheSize` | as `createICUSyntax`              |          | Same as above.                                                                                                                                                                                                                             |

Also exported: `ICU_COMPILED_VERSION` and the type `ICUCompiledMessages` (from `typedintl/syntax/icu`).

## `typedintl/syntax/i18next`

```typescript
function i18nextSyntax(): SyntaxAdapter<"i18next">;
```

`{{var}}` interpolation and `_zero`, `_one`, `_two`, `_few`, `_many`, `_other` plural keys selected by a numeric `count` param with `Intl.PluralRules` (an exact `_zero` wins for `0`). `t("item", { count: 2 })` finds `item_other`; the base key `item` is a virtual key whose params are `count` plus the placeholders of every variant. A locale key that `Intl.PluralRules` rejects (such as `en_US`) is reported as a format error. `format` leaves unknown placeholders verbatim.

```ts
import { createIntl } from "typedintl";
import { i18nextSyntax } from "typedintl/syntax/i18next";

const en = { item_one: "{{count}} item", item_other: "{{count}} items" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: i18nextSyntax() });

intl.t("item", { count: 1 }); // "1 item"
intl.t("item", { count: 2 }); // "2 items"
```

## Writing your own

Implement `SyntaxAdapter<Id>`: `{ id, format(template, params, locale), resolveKey?(...), formatToParts?(...) }`, and augment `SyntaxParamMap` (and optionally `SyntaxKeyMap`) to type params for your `id`. See [Writing your own syntax](../guides/message-syntax.md#writing-your-own-syntax).
