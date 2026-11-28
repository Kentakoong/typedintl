# Message syntax

A syntax adapter decides how a catalog string is formatted and, at the type level, which parameters a message requires. You pick one per instance with the `syntax` option.

| Syntax  | Import                     | Placeholders                 | Plurals                                                         | Rich text         | Size (gzip)                                                |
| ------- | -------------------------- | ---------------------------- | --------------------------------------------------------------- | ----------------- | ---------------------------------------------------------- |
| simple  | `typedintl` (default)      | `{name}`                     | Separate keys, chosen by you                                    | `<tag>text</tag>` | in the core                                                |
| ICU     | `typedintl/syntax/icu`     | `{name}`, `{n, number}`, ... | `{n, plural, one {...} other {...}}`, `select`, `selectordinal` | `<tag>text</tag>` | 10.8 KB (2.8 KB [precompiled](#precompiling-icu-messages)) |
| i18next | `typedintl/syntax/i18next` | `{{name}}`                   | `item_one`, `item_other` keys selected by `count`               | none              | 0.7 KB                                                     |

Choose **simple** for apps with little grammar, **ICU** when you need plurals, gender selection, numbers or dates inside messages (the standard that translation tools understand), and **i18next** when you are migrating an i18next catalog and want to keep its files as they are.

## Parameter inference

The type of `t`'s second argument is computed from the message string. Parameters are exact: extra and misspelled names are type errors.

| Message                                                | Syntax  | Required params                                                                        |
| ------------------------------------------------------ | ------- | -------------------------------------------------------------------------------------- |
| `"Hello"`                                              | any     | none (the argument is omitted)                                                         |
| `"Hello {name}"`                                       | simple  | `{ name: string \| number }`                                                           |
| `"Read <a>terms</a>"`                                  | simple  | `{ a: (children: string) => unknown }`                                                 |
| `"Hello {name}"`                                       | ICU     | `{ name: string \| number }`                                                           |
| `"{n, number}"`, `"{n, number, percent}"`              | ICU     | `{ n: number }`                                                                        |
| `"{d, date}"`, `"{t, time, short}"`                    | ICU     | `{ d: Date \| number }`                                                                |
| `"{n, plural, one {#} other {#}}"`                     | ICU     | `{ n: number }`                                                                        |
| `"{n, selectordinal, one {#st} other {#th}}"`          | ICU     | `{ n: number }`                                                                        |
| `"{g, select, f {She} m {He} other {They}}"`           | ICU     | `{ g: "f" \| "m" \| "other" \| (string & {}) }` (any string, with the cases suggested) |
| `"{g, select, f {She} m {He}}"` (no `other`)           | ICU     | `{ g: "f" \| "m" }`                                                                    |
| `"{n, spellout}"`, `"{n, duration}"`, `"{n, ordinal}"` | ICU     | type error: `unsupported ICU argument type`                                            |
| `"Hello {{name}}"`                                     | i18next | `{ name: string \| number }`                                                           |
| `item_one` and `item_other` keys                       | i18next | key `item` takes `{ count: number }` plus the variants' placeholders                   |

The type level accepts a `select` without an `other` case (its params narrow to the listed cases), but the ICU parser rejects such a message at runtime with `MISSING_OTHER_CLAUSE`, and `typedintl check` reports it under `icu-syntax`. Always write `other`.

A name used in two places must satisfy both: `{x, number}` together with plain `{x}` requires a `number`, and a name used as `plural` in one place and `select` in another becomes unsatisfiable (`never`), which is a signal that the message is wrong.

## Simple syntax

`{name}` is replaced by a string or number parameter. Unknown placeholders and non-primitive values are left as written, and the adapter never throws.

```ts
import { createIntl } from "typedintl";

const en = {
  welcome: "Welcome back, {name}. You have {count} new messages.",
  inbox: { zero: "Inbox is empty", other: "{count} messages" },
} as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

intl.t("welcome", { name: "Ada", count: 3 });
// Choose the plural form yourself:
const inbox = (count: number) => intl.t.match("inbox", count === 0 ? "zero" : "other", { count });
inbox(3); // "3 messages"
```

## ICU MessageFormat

`icuSyntax` is a ready-to-use adapter. `createICUSyntax` lets you add named formats and tune the formatter cache. Messages are parsed with `@formatjs/icu-messageformat-parser`, compiled once per distinct template and evaluated with the platform's `Intl`.

```ts
import { createIntl, type LocaleShape } from "typedintl";
import { createICUSyntax } from "typedintl/syntax/icu";

const en = {
  inbox: "{count, plural, =0 {No messages} one {# message} other {# messages}}",
  rank: "You finished {place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
  invite: "{gender, select, female {She invited} male {He invited} other {They invited}} you",
  total: "Total: {amount, number, eur}",
  due: "Due {when, date, short}",
} as const;

const fr: LocaleShape<typeof en> = {
  inbox: "{count, plural, =0 {Aucun message} one {# message} other {# messages}}",
  rank: "Vous avez terminé {place, selectordinal, one {#er} other {#e}}",
  invite:
    "{gender, select, female {Elle vous a invité} male {Il vous a invité} other {Iel vous a invité}}",
  total: "Total : {amount, number, eur}",
  due: "Échéance {when, date, short}",
};

const intl = createIntl({
  defaultLocale: "en",
  locales: { en, fr },
  syntax: createICUSyntax({
    styles: { number: { eur: { style: "currency", currency: "EUR" } } },
  }),
});

intl.t("inbox", { count: 0 }); // "No messages"
intl.t("rank", { place: 2 }); // "You finished 2nd"
intl.t("invite", { gender: "female" });
intl.t("total", { amount: 1999.5 }); // "Total: EUR 1,999.50" (the exact text depends on the runtime's CLDR data)
intl.t("due", { when: new Date("2026-01-31T00:00:00Z") });
// @ts-expect-error count is a number
intl.t("inbox", { count: "many" });
```

Behavior to know about:

- **Builtin styles.** `number`: `integer`, `percent`, `decimal`, `scientific`, `compact`, and number skeletons. `date` and `time`: `short`, `medium`, `long`, `full`. Add your own through `styles.number`, `styles.date` and `styles.time`.
- **`#`** inside a plural branch is the (offset-adjusted) number, formatted for the locale.
- **Quoting.** An apostrophe quotes `{`, `}` and `<`. Write `''` for a literal apostrophe.
- **Errors.** `format()` throws `ICUSyntaxError` for malformed templates (an unbalanced or stray `}` always errors, as does a missing `other` case, nesting deeper than 32 levels, and unsupported argument types). `createIntl` catches it, reports `reason: "format-error"` to `onMissing`, and tries the next locale in the chain.
- **Unsupported argument types** such as `spellout`, `duration` and `ordinal` are rejected at runtime and are also type errors, so you find out when you type the message, not when a user sees the fallback.
- **Cache.** `cacheSize` (default 256) bounds the number of `Intl` formatter instances per adapter. Compiled templates are memoized separately.

### Precompiling ICU messages

Most of `typedintl/syntax/icu` is the ICU message parser (about 8.2 of its 10.8 KB gzip). If your catalogs are known at build time, parse them during the build and ship only the evaluator.

**With a bundler, use the build plugin.** Your code keeps `icuSyntax` from `typedintl/syntax/icu`. Nothing is generated or committed:

```ts title="vite.config.ts"
import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [typedintl(), react()] });
```

```ts title="next.config.ts"
import { withTypedintl } from "@typedintl/cli/next";

// webpack and Turbopack; `root` keeps `next build <dir>` working from another directory
export default withTypedintl({ reactStrictMode: true }, { root: import.meta.dirname });
```

The plugin reads `typedintl.config.ts` (`syntax: "icu"` and the `catalogs` pattern) and does two things:

- **Per catalog module** (`.ts`, `.js` or `.json`), it extracts the strings statically (nothing runs), parses each template once with your app's own `typedintl` and appends `registerCompiled(...)` from `typedintl/syntax/icu/runtime` with a compact encoding of each template's IR. In large catalogs an entry reads the template from the module's own constant (`home.title`) instead of repeating it, when that provably yields the same string and makes the gzipped chunk smaller. Unchanged modules are not processed again (the client, SSR and edge builds share the work), and Vite skips every module outside the catalog directories without calling the plugin. The module's exports and types do not change. A lazily loaded locale or namespace chunk therefore carries its own IR, and the main bundle carries only the default locale's IR. The registry is realm-global and keyed by template string, so it is safe under SSR with many locales at once.
- **In application code**, it resolves the exact specifier `typedintl/syntax/icu` to `typedintl/syntax/icu/precompiled`: the same exports (`icuSyntax`, `createICUSyntax`, ...), without the parser, reading IR from that registry. Vite does this in `resolveId` for client and SSR builds, except for imports from `node_modules` (dependencies are pre-bundled without plugins in dev, so the build matches), from inside the `typedintl` package, and from the `exclude` globs. Next uses webpack `resolve.alias` (`"typedintl/syntax/icu$"`) and Turbopack `resolveAlias`, which apply to every importer, `node_modules` included; `exclude`d importers are rewritten to import the real parser. Under Vitest the Vite plugin does not alias by default, so tests that format inline messages keep working.

An invalid ICU message fails the build at its catalog `file:line:column`, and in `vite dev` it shows in the error overlay. Catalog edits hot-reload like any module. Remove the plugin and everything still works, with the parser bundled. `typedintl({ precompile: false })` and `withTypedintl(config, { precompile: false })` keep the parser and only check ICU syntax.

Limits:

- **Statically readable catalogs.** String literals, template literals without `${}`, top-level `const`s, spreads, `Object.freeze`, `composeCatalogs`, `errorMessages(registry)({...})`, and imports or re-exports from other catalog modules are read. JSON catalogs always are. Anything else (a function call, `${}`, an import from a non-catalog module, `let`/`var`, a top-level statement such as `Object.assign(messages, ...)`, destructured, `enum` or `class` exports) cannot be fully precompiled. The plugin warns, and that one module imports the parser and, when it loads, parses the strings the build could not see. It stays correct but is larger.
- **Catalogs outside the app.** `../` globs work while the files stay inside the workspace root. If a listed catalog cannot be precompiled (outside the workspace, or not a `.ts`/`.js`/`.json` module), the plugin warns and turns precompilation off for the app.
- **Strings that are not in a catalog module**, such as strings loaded from a TMS at runtime, are not in the registry. `t()` reports them as a `"format-error"` (`ICUNotCompiledError`) and uses the fallback chain. Put the modules that format such strings in the plugin's `exclude` option (they keep the parser), or set `precompile: false`.

**Without a bundler** (Node services, tests, other build tools), parse the catalogs once with the CLI and ship only the evaluator:

```bash
typedintl compile            # writes src/i18n/icu.compiled.ts (config: "compileOut", or --out)
```

```ts title="src/i18n/icu.compiled.ts"
// Generated by `typedintl compile`. Do not edit; re-run the command after changing catalogs.
import type { ICUCompiledMessages } from "typedintl/syntax/icu/runtime";

export const compiled: ICUCompiledMessages = {
  version: 1,
  messages: {
    // one entry per ICU template: template string → parsed IR
  },
};
```

```ts title="src/i18n/intl.ts"
import { createIntl } from "typedintl";
import { createICURuntimeSyntax } from "typedintl/syntax/icu/runtime"; // 2.8 KB gzip
import { compiled } from "./icu.compiled.js";

const en = { inbox: "{count, plural, one {# message} other {# messages}}" } as const;
const th = { inbox: "{count, plural, other {# ข้อความ}}" } as const;

export const intl = createIntl({
  defaultLocale: "en",
  locales: { en, th },
  syntax: createICURuntimeSyntax({ compiled }),
});

intl.t("inbox", { count: 2 }); // "2 messages", formatted without the parser
```

Your catalogs stay the source of truth: the runtime syntax has the same id (`"icu"`) and the same parameter types as `icuSyntax`, so `t()` is still checked against your `as const` catalogs with no casts. It also takes `styles` and `cacheSize`, and formats every message exactly like `icuSyntax`.

`compiled` is `{ version, messages }`, a JSON-serializable map from template string to IR. Plain strings are not in it (they need no parsing). A `version` that does not match the installed runtime throws at creation, telling you to re-run the command.

**Templates missing from the map**, such as strings loaded from a TMS at runtime or a catalog edited without recompiling, make `format()` throw `ICUNotCompiledError`. `t()` does not throw: `createIntl` reports `reason: "format-error"` to `onMissing` and continues down the fallback chain. To parse such strings instead, pass a parser and accept its size:

```ts title="src/i18n/syntax-with-parser.ts"
import { parseICU } from "typedintl/syntax/icu";
import { createICURuntimeSyntax } from "typedintl/syntax/icu/runtime";
import { compiled } from "./icu.compiled.js";

export const syntax = createICURuntimeSyntax({ compiled, parse: parseICU });
```

Run `typedintl compile --check` in CI to catch a stale file ([CI](../tooling/ci.md#keep-precompiled-icu-messages-fresh)). See [CLI](../reference/cli.md#typedintl-compile) for options.

### `msg` with ICU

`msg` with a selector must be told the syntax, otherwise it checks params as simple-syntax placeholders and an ICU argument such as `{count, plural, ...}` would not type-check.

```ts
import { createIntl, msg } from "typedintl";
import { icuSyntax } from "typedintl/syntax/icu";

const en = { inbox: "{count, plural, one {# message} other {# messages}}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });

const descriptor = msg<typeof en, "icu">(($) => $.inbox, { count: 2 });
intl.t(descriptor); // "2 messages"
```

String-key descriptors (`msg("inbox", { count: 2 })`) are not checked against a catalog at creation, but `t(descriptor)` checks the key and params against the instance's catalog.

### Type-level limits

The type-level ICU parser is bounded so that checking stays fast. Beyond these limits a message produces a required `"[typedintl] message too complex"` parameter, so calls fail to compile with a clear message rather than silently accepting anything. The runtime parser has no such limit.

| Limit                                  | Value |
| -------------------------------------- | ----- |
| Cases in one `plural` or `select`      | 40    |
| Arguments plus branches in one message | 80    |
| Nested braces inside one argument      | 128   |

See [Troubleshooting](../troubleshooting.md#message-too-complex).

## Plurals per locale

Languages have different plural categories, and the message must supply the ones its locale uses. The categories come from CLDR through `Intl.PluralRules`:

| Locale           | Categories                                   |
| ---------------- | -------------------------------------------- |
| `en`, `de`       | `one`, `other`                               |
| `fr`, `es`       | `one`, `many`, `other`                       |
| `pl`, `ru`       | `one`, `few`, `many`, `other`                |
| `ar`             | `zero`, `one`, `two`, `few`, `many`, `other` |
| `ja`, `th`, `zh` | `other`                                      |

The list depends on your runtime's CLDR version (`new Intl.PluralRules("fr").resolvedOptions().pluralCategories` shows it). `other` is required in every ICU `plural` and `select`. `=0`, `=1` exact matches are checked before categories, so `=0 {Empty}` works in every language.

- **ICU:** write all of a locale's categories in that locale's message, as in the Polish example in [Organizing translations](organizing-translations.md#plurals-and-selects). The `plural-completeness` rule of `typedintl check` reports a missing category for each locale ([CLI](../reference/cli.md#rules)). A catalog entry that only defines `one` and `other` for French is flagged for `many`.
- **i18next:** provide one key per category (`item_one`, `item_few`, `item_many`, `item_other`). The adapter selects by `Intl.PluralRules`, falling back to `_other`.
- **Simple:** no plural logic. Choose the variant in code with `t.match`, as shown in [Simple syntax](#simple-syntax), or move to ICU.

Translators should receive the whole message so they can add the categories their language needs. See [Working with translators](organizing-translations.md#working-with-translators).

## i18next syntax

`i18nextSyntax()` formats `{{name}}` placeholders and picks plural variants by a numeric `count` parameter using `Intl.PluralRules`: `key_zero` (only for `0`, if present), then `key_one`, `key_two`, `key_few`, `key_many`, `key_other`, falling back to `key_other`.

The base key is typed as a virtual key: with `item_one` and `item_other` in the catalog you call `t("item", { count })`. The individual `item_one` keys remain callable too.

```ts
import { createIntl } from "typedintl";
import { i18nextSyntax } from "typedintl/syntax/i18next";

const en = {
  item_one: "{{count}} item in {{cart}}",
  item_other: "{{count}} items in {{cart}}",
  hello: "Hello {{name}}",
} as const;

const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: i18nextSyntax() });

intl.t("item", { count: 1, cart: "your cart" }); // "1 item in your cart"
intl.t("item", { count: 5, cart: "your cart" }); // "5 items in your cart"
intl.t("hello", { name: "Ada" });
```

i18next features beyond this (nesting `$t(...)`, context suffixes, formatting functions inside `{{value, format}}`) are not supported. Run `typedintl migrate --from i18next --to icu` to convert a catalog to ICU instead. See [Migrating](../migrating.md).

## Rich text

Tags in a message become typed renderers. Each tag name in the message is a required parameter whose value is a function from the tag's children to anything.

```ts
import { createIntl } from "typedintl";

const en = {
  terms: "I accept the <link>terms</link> and <b>privacy policy</b>.",
  divider: "Left<br/>Right",
} as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

// Every renderer returns a string, so the result is a plain localized string.
const text: string = intl.t("terms", {
  link: (children) => `[${children}](/terms)`,
  b: (children) => children.toUpperCase(),
});

// A renderer that returns an object makes the result a list of parts.
const parts = intl.t("terms", {
  link: (children) => ({ href: "/terms", children }),
  b: (children) => children,
});
// parts: readonly (string | { href: string; children: string })[]

// Self-closing tags receive an empty string.
intl.t("divider", { br: () => "\n" });

// @ts-expect-error the "link" renderer is required
intl.t("terms", { b: (children) => children });
```

The result type is derived from the message's tags:

| Renderers                              | Result of `t()`                                |
| -------------------------------------- | ---------------------------------------------- |
| No tags in the message                 | `LocalizedString`                              |
| Every renderer returns `string`        | `LocalizedString`                              |
| Some renderer returns another type `R` | `readonly (string \| R)[]`                     |
| In React (`useTranslations`)           | `ReactNode`, so `<a>` elements render directly |

Details:

- A tag whose content contains more markup (`<b>a <i>b</i></b>`) receives `string | readonly unknown[]` children, because an inner renderer may return a non-string.
- Unknown tags in the message are left as text. A renderer you do not use in the message is a type error (extra param), so the types and the catalogs stay in sync.
- The simple syntax scans tags in linear time even for unbalanced or deeply nested input.

In React, see [React](../integrations/react.md) for returning JSX from renderers.

## Formatting outside messages

For numbers and dates that do not live in a message, `typedintl/intl` provides locale-bound formatters over a bounded cache of `Intl` objects.

```ts
import { createIntlFormatters } from "typedintl/intl";

const fmt = createIntlFormatters({
  locale: "en-US",
  timeZone: "UTC",
  now: new Date("2026-06-01T12:00:00Z"),
});

fmt.number(1234.5); // "1,234.5"
fmt.money(1999, "USD"); // "$19.99" (amount in minor units)
fmt.plainDate("2026-01-31", { dateStyle: "long" }); // "January 31, 2026", never shifted across time zones
fmt.plainDate(new Date("2026-01-31T23:30:00Z")); // read in the configured time zone (UTC when none is set)
fmt.relativeTime(new Date("2026-06-01T14:00:00Z")); // "in 2 hours"
fmt.relativeTime(-3, "day"); // "3 days ago"
fmt.formatList(["a", "b", "c"]); // "a, b, and c"
fmt.truncateGraphemes("Hello 👩‍👩‍👧", 7, "…"); // never splits an emoji
```

`relativeTime(date)` rounds first and then picks the largest unit that fits, so 90 minutes becomes "in 2 hours", not "in 1 hour".

## Writing your own syntax

A syntax adapter is an object with an `id` and a `format` function. Register parameter types by augmenting `SyntaxParamMap`; unknown syntaxes get an index signature (`Record<string, unknown>`) for params, so calls compile but are not checked.

```ts
import { createIntl, type SyntaxAdapter } from "typedintl";

const shout: SyntaxAdapter<"shout"> = {
  id: "shout",
  format: (template, params) =>
    template
      .replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? ""))
      .toUpperCase(),
};

const en = { hi: "hello {name}" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: shout });
intl.t("hi", { name: "ada" }); // "HELLO ADA"
```

Optional members: `resolveKey(key, locale, params, has)` rewrites the key before lookup (this is how i18next plurals work) and `formatToParts` returns structured parts for rich-text providers. `format` may throw: `createIntl` catches it and reports a `format-error`.
