# `typedintl` (core)

The core entry point: create an isolated, typed translation instance. It has no dependency on React, Node or the DOM. Guides: [Getting started](../getting-started.md), [Type safety](../guides/type-safety.md), [Organizing translations](../guides/organizing-translations.md).

```ts
import {
  composeCatalogs,
  createIntl,
  createTestIntl,
  msg,
  simpleSyntax,
  variableList,
  TYPEDINTL_VERSION,
  type LocaleShape,
} from "typedintl";
```

| Export                                     | Kind                      | Purpose                                                             |
| ------------------------------------------ | ------------------------- | ------------------------------------------------------------------- |
| [`createIntl`](#createintloptions)         | function                  | Create an `IntlInstance`.                                           |
| [`createTestIntl`](#createtestintloptions) | function                  | `createIntl` with defaults that records missing-translation events. |
| [`msg`](#msg)                              | function                  | A JSON-serializable message descriptor.                             |
| [`composeCatalogs`](#composecatalogs)      | function                  | Deep-merge catalog fragments with a precise merged type.            |
| [`variableList`](#variablelist)            | function                  | Let a translation have a different number of list entries.          |
| `simpleSyntax`                             | `SyntaxAdapter<"simple">` | The default syntax: `{name}` placeholders and `<tag>` rich text.    |
| `TYPEDINTL_VERSION`                        | `string`                  | The installed library version.                                      |
| [Types](#types)                            | types                     | `LocaleShape`, `Register`, `IntlInstance`, `TranslationFn`, ...     |

## `createIntl(options)`

```typescript
function createIntl<TLocales, TDefaultLocale, TSyntax>(
  options: CreateIntlOptions<TLocales, TDefaultLocale, TSyntax>,
): IntlInstance<TLocales[TDefaultLocale], keyof TLocales & string, TSyntax["id"]>;
```

The catalog of `defaultLocale` types `t()`. Every instance owns its state (locale, loaded catalogs, caches), so create one per request on a server and one per app in a browser.

| Option           | Type                                                | Default         | Description                                                                                                                                                              |
| ---------------- | --------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `defaultLocale`  | key of `locales`                                    | required        | Initial active locale and the last step of the fallback chain. Its catalog types `t()`.                                                                                  |
| `locales`        | `Record<string, object \| undefined>`               | required        | Every supported locale. Use `undefined` for a catalog that `load` fetches on demand. A locale missing from this map is rejected by `setLocale`.                          |
| `locale`         | key of `locales`                                    | `defaultLocale` | Initial active locale when it should differ from `defaultLocale` (one instance per request locale). Missing keys still fall back to `defaultLocale`. Ignored if unknown. |
| `fallbackLocale` | key of `locales`                                    | none            | Locale tried after the active locale and its BCP 47 parents, before `defaultLocale`.                                                                                     |
| `syntax`         | `SyntaxAdapter`                                     | `simpleSyntax`  | Message syntax: [`icuSyntax`](syntax.md#typedintlsyntaxicu), [`i18nextSyntax`](syntax.md#typedintlsyntaxi18next) or your own.                                            |
| `load`           | `(locale, namespace?) => object \| Promise<object>` | none            | Fetches locale catalogs and namespaces on demand. May return an ES module namespace (its `default` export is used).                                                      |
| `onMissing`      | `(event: MissingTranslationEvent) => void`          | none            | Called for every fallback, miss and format error. It must not throw if `t()` must never throw.                                                                           |
| `missing`        | `"key" \| "empty" \| (event) => string`             | `"key"`         | What `t()` and `t.match()` return when no locale can produce the message. `t.list()` returns `[]` and `t.map()` returns `{}` regardless.                                 |

**Fallback chain** for a lookup: the active locale, its BCP 47 parents that exist in `locales` (`fr-CA` then `fr`), then `fallbackLocale`, then `defaultLocale`.

**`MissingTranslationEvent`**

| Field            | Type                                              | Meaning                                                                                                                |
| ---------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `locale`         | `string`                                          | Active locale when the lookup happened.                                                                                |
| `key`            | `string`                                          | Full dotted key, including any `t.scope()` prefix.                                                                     |
| `fallbackLocale` | `string \| undefined`                             | The locale that supplied the message instead (a fallback hit).                                                         |
| `reason`         | `"format-error" \| "missing-params" \| undefined` | `"format-error"`: the syntax adapter threw. `"missing-params"`: raised by `typedintl/errors`. Absent for plain misses. |
| `error`          | `unknown`                                         | The error the adapter threw (with `reason: "format-error"`).                                                           |

```ts
import { createIntl, type LocaleShape } from "typedintl";

const en = { greeting: "Hello {name}", nav: { home: "Home" } } as const;
const fr: LocaleShape<typeof en> = { greeting: "Bonjour {name}", nav: { home: "Accueil" } };

const intl = createIntl({
  defaultLocale: "en",
  fallbackLocale: "en",
  locales: { en, fr },
  onMissing: ({ locale, key }) => console.warn(`missing ${key} in ${locale}`),
});

intl.t("greeting", { name: "Ada" }); // "Hello Ada"
```

## `IntlInstance`

What `createIntl` returns. All members are bound arrow functions or properties, so they can be passed around detached.

| Member                              | Signature                                                | Description                                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `t`                                 | [`TranslationFn`](#the-t-function)                       | The typed translation function for the active locale.                                                                                                                                                                                                                                                                  |
| `getLocale()`                       | `() => TLocale`                                          | The active locale.                                                                                                                                                                                                                                                                                                     |
| `setLocale(locale)`                 | `(locale: TLocale) => Promise<void>`                     | Switch the active locale, loading its catalog first when needed. A newer call wins over a slower older one. Rejects with `[typedintl] Unknown locale "x"` for a locale that is not in `locales` (or has no catalog and no `load`); the active locale is unchanged. Rejects with the loader's error when loading fails. |
| `preloadLocale(locale)`             | `(locale: TLocale) => Promise<void>`                     | Load a catalog without activating it. Concurrent calls share one request; a failed load is retried by a later call.                                                                                                                                                                                                    |
| `loadNamespace(namespace, locale?)` | `(namespace: string, locale?: TLocale) => Promise<void>` | Load a namespace (dotted path such as `"checkout.cart"`) and merge it into the catalog. `locale` defaults to the active locale.                                                                                                                                                                                        |
| `has(key, locale?)`                 | `(key: string, locale?: string) => boolean`              | `true` when some locale in the chain has a string at `key`. Does not format and does not call `onMissing`.                                                                                                                                                                                                             |
| `getSnapshot()`                     | `() => number`                                           | Version counter for `useSyncExternalStore`: increases whenever anything visible to `t()` changes.                                                                                                                                                                                                                      |
| `subscribe(listener)`               | `(listener: (locale: TLocale) => void) => () => void`    | Listen for changes; returns an unsubscribe function. Stable identity, so `useSyncExternalStore(intl.subscribe, intl.getSnapshot)` works.                                                                                                                                                                               |

## The `t` function

`t` is a typed, never-throwing function. Params are exact: a missing, extra or wrongly typed param is a compile error.

| Call                                       | Result                                                                                                           |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `t("a.b", params?)`                        | The message at the dotted key, formatted with the syntax.                                                        |
| `t(($) => $.a.b, params?)`                 | Same, chosen with a selector (good for refactoring and autocomplete). Selectors must be pure; the key is cached. |
| `t(msg("a.b", params?))`                   | Same, from a serializable [descriptor](#msg).                                                                    |
| `t.list(key \| selector, params?)`         | Format every string of an array message (always an array, never a tuple); `[]` when missing.                     |
| `t.map(key \| selector, params?)`          | Format every message of a flat object (`{}` when missing).                                                       |
| `t.map(key \| selector, (item, i) => R)`   | Map an array of message objects; `item` has one formatter per field. Returns `readonly R[]`.                     |
| `t.match(key \| selector, value, params?)` | Translate the entry of a flat object selected by `value`, such as an HTTP status.                                |
| `t.scope(namespace)`                       | A `t` whose keys are relative to `namespace` (a catalog object path).                                            |

When the message has tags (`<b>...</b>`), each tag name is a required renderer param. If every renderer returns a string the result is a string; otherwise it is a list of parts (and a `ReactNode` through the React providers). See [Message syntax](../guides/message-syntax.md#rich-text).

```ts
import { createIntl } from "typedintl";

const en = {
  greeting: "Hello {name}",
  nav: { home: "Home", items: ["One", "Two"] },
  status: { 200: "OK", 404: "Not found" },
  people: [{ name: "Ada", role: "Engineer" }],
} as const;

const intl = createIntl({ defaultLocale: "en", locales: { en } });
const { t } = intl;

t("greeting", { name: "Ada" }); // "Hello Ada"
t(($) => $.nav.home); // "Home"
t.list("nav.items"); // ["One", "Two"]
t.map("status"); // { 200: "OK", 404: "Not found" }
t.match("status", 404); // "Not found"
t.map("people", (person) => `${person.name()} (${person.role()})`); // ["Ada (Engineer)"]
t.scope("nav")("home"); // "Home"
intl.has("nav.home"); // true
```

## `createTestIntl(options?)`

```typescript
function createTestIntl(options?: TestIntlOptions): IntlInstance<...> & { readonly missing: MissingTranslationEvent[] };
```

Like `createIntl`, with every option optional and an added `missing` array that records every missing-translation event.

| Option                                        | Default                             | Description                                |
| --------------------------------------------- | ----------------------------------- | ------------------------------------------ |
| `locales`                                     | `{ en: {} }`                        | Catalogs.                                  |
| `defaultLocale`                               | first key of `locales`, else `"en"` | Initial locale.                            |
| `fallbackLocale`, `syntax`, `load`, `missing` | as `createIntl`                     | See [`createIntl`](#createintloptions).    |
| `onMissing`                                   | none                                | Called in addition to recording the event. |

See [Testing](../guides/testing.md).

## `msg`

```typescript
function msg<TKey extends string>(key: TKey): MessageDescriptor<TKey, undefined>;
function msg<TKey extends string, const TParams extends Record<string, unknown>>(
  key: TKey,
  params: TParams,
): MessageDescriptor<TKey, TParams>;
function msg<TCatalog extends object, TSyntaxId extends string = "simple">(
  ...args: [selector, ...params]
): MessageDescriptor<LeafPaths<TCatalog>, never>;
```

Create `{ $typedintl: 1, key, params? }`: a plain object you can store, send over the wire or put in a route's `loader` result, and translate later with `t(descriptor)`. Params are checked when the descriptor is passed to `t()`. The selector form checks them immediately against an explicit catalog type (pass the syntax id for non-simple syntaxes: `msg<typeof en, "icu">(...)`).

```ts
import { createIntl, msg } from "typedintl";

const en = { welcome: "Welcome, {name}", title: "Home" } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

const descriptor = msg("welcome", { name: "Ada" });
intl.t(descriptor); // "Welcome, Ada"
intl.t(msg<typeof en>(($) => $.title)); // "Home"
```

## `composeCatalogs`

```typescript
function composeCatalogs<const TCatalogs extends readonly object[]>(
  ...catalogs: TCatalogs
): MergeAll<TCatalogs>;
```

Deep-merge catalogs left to right: later wins, arrays are replaced, inputs are not mutated and the unsafe keys `__proto__`, `constructor` and `prototype` are dropped. The result keeps a precise merged type, so feature modules can each own a slice of the catalog.

```ts
import { composeCatalogs, createIntl } from "typedintl";

const common = { app: { name: "Shop" } } as const;
const checkout = { checkout: { title: "Checkout" } } as const;

const en = composeCatalogs(common, checkout);
const intl = createIntl({ defaultLocale: "en", locales: { en } });
intl.t("checkout.title"); // "Checkout"
```

## `variableList`

```typescript
const variableList: (items: readonly string[]) => VariableList;
```

`LocaleShape` requires arrays to have the same length as the default locale's. Wrap an array that may differ per language (a list of steps, say) in `variableList(...)` in the default catalog to relax that rule.

## Types

| Type                                                                                                                                                     | Description                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LocaleShape<T>`                                                                                                                                         | The shape a translation must have to match the default catalog `T`: same keys, any strings, same tuple lengths (except `VariableList`s).                                                                  |
| `Register`                                                                                                                                               | Open interface you augment with `{ intl: typeof intl }` to type the unbound React hooks, `T`, Next's `getTranslations`, `createErrorResolver` and `tiError`. See [Type safety](../guides/type-safety.md). |
| `RegisteredCatalog`, `RegisteredLocale`, `RegisteredSyntax`                                                                                              | Catalog, locale union and syntax id of the registered instance (fallbacks when nothing is registered).                                                                                                    |
| `IntlInstance<TCatalog, TLocale, TSyntaxId>`                                                                                                             | What `createIntl` returns.                                                                                                                                                                                |
| `TranslationFn<TCatalog, TSyntaxId, TRich>`                                                                                                              | The type of `t`. `TRich` replaces the rich-text part list in the return type (React uses `ReactNode`).                                                                                                    |
| `CreateIntlOptions`, `TestIntlOptions`                                                                                                                   | Option types.                                                                                                                                                                                             |
| `KeyPaths`, `LeafPaths`, `ListPaths`, `MapPaths`, `ArrayMapPaths`, `ScopePaths`, `LookupPath`                                                            | Dotted-path unions of a catalog (string keys, arrays, flat maps, arrays of objects, scopes) and the value at a path. Nesting deeper than 8 levels is not typed.                                           |
| `KeyParams<TCatalog, TSyntaxId, TPath>`                                                                                                                  | The params object of the message at `TPath`.                                                                                                                                                              |
| `ParamsArgs`, `ExactParamsArgs`, `UnknownParam`                                                                                                          | Rest-argument tuples for params, and the marker type shown for an unknown param key.                                                                                                                      |
| `SyntaxAdapter`, `SyntaxId`, `SyntaxParamMap`, `SyntaxKeyMap`, `InferSyntaxParams`, `ParseSimpleParams`                                                  | The extension points for [custom syntaxes](../guides/message-syntax.md#writing-your-own-syntax).                                                                                                          |
| `MessageDescriptor`, `MessagePart`, `RichResult`, `TagChildren`, `LocalizedString`, `MappedObjectItem`, `SelectorNode`, `SelectorLeaf`, `SelectorBranch` | Types behind `msg`, rich text and selectors.                                                                                                                                                              |
| `MissingBehavior`, `MissingTranslationEvent`, `CatalogLoader`, `CatalogObject`, `CatalogValue`, `VariableList`                                           | Option and catalog types.                                                                                                                                                                                 |
