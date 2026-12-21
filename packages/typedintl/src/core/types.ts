declare const LOCALIZED_BRAND: unique symbol;
declare const VARIABLE_LIST_BRAND: unique symbol;
declare const SELECTOR_PATH: unique symbol;
declare const SELECTOR_VAL: unique symbol;
declare const TRANSLATOR_SYNTAX: unique symbol;
declare const TRANSLATOR_RICH: unique symbol;

/** A translated string; branded so untranslated strings are distinguishable at the type level. */
export type LocalizedString = string & { readonly [LOCALIZED_BRAND]: true };

/** Array message whose length may differ between locales (see `variableList`). */
export type VariableList = readonly string[] & { readonly [VARIABLE_LIST_BRAND]: true };

/** Structured output of `formatToParts`: text or a tag with child parts. */
export type MessagePart =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "tag"; readonly name: string; readonly children: readonly MessagePart[] };

/** Any value allowed in a catalog: strings, arrays and nested objects of them. */
export type CatalogValue =
  | string
  | readonly CatalogValue[]
  | { readonly [key: string]: CatalogValue };
/** A catalog (or sub-tree) object. */
export type CatalogObject = { readonly [key: string]: CatalogValue };

declare const NAMESPACE_WORDS: unique symbol;

/**
 * A namespace: the default export of a namespace's default-locale catalog module
 * (`export default defineMessages({ ... })`), passed by value to `useTranslations(namespace)`,
 * `t.scope(namespace)` and `loadNamespace(namespace)`, which type `t` from its words. The words
 * are not readable off it: under the `typedintl()` plugin it loads them per locale.
 */
export interface Namespace<TWords = unknown> {
  readonly kind: "typedintl/namespace";
  /**
   * Type-only, never set: the namespace's default-locale words. Required, so only
   * `defineMessages` (and the plugin's handles) make a namespace, not an object of its shape.
   */
  readonly [NAMESPACE_WORDS]: TWords;
}

declare const NAMESPACE_BUNDLED: unique symbol;

/**
 * A {@link Namespace} whose words are part of the code that imports it, in every locale: the default
 * export of `defineMessages({ ... }, { bundled: true })`. It never loads, so every API that takes a
 * namespace takes it, and `bundledWords(ns)` (`@typedintl/core/namespace`) reads its words.
 */
export interface BundledNamespace<TWords = unknown> extends Namespace<TWords> {
  /** Type-only, never set: tells it from a namespace that loads. */
  readonly [NAMESPACE_BUNDLED]: true;
}

/** The default-locale words of a {@link Namespace}. */
export type WordsOf<TNamespace> = TNamespace extends Namespace<infer TWords> ? TWords : never;

/** `S` without leading and trailing spaces (shared with the i18next syntax; ICU also trims tabs and newlines). */
export type Trim<S extends string> = S extends ` ${infer R}`
  ? Trim<R>
  : S extends `${infer L} `
    ? Trim<L>
    : S;

type TrimEnd<S extends string> = S extends `${infer L} ` ? TrimEnd<L> : S;

// prettier-ignore
type TagNameChar =
  | "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m"
  | "n" | "o" | "p" | "q" | "r" | "s" | "t" | "u" | "v" | "w" | "x" | "y" | "z"
  | "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J" | "K" | "L" | "M"
  | "N" | "O" | "P" | "Q" | "R" | "S" | "T" | "U" | "V" | "W" | "X" | "Y" | "Z"
  | "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "_" | "-";

/** A tag name the runtime parses: one or more ASCII letters, digits, `_` or `-` (`[\w-]+`). */
type IsValidTagName<T extends string> = T extends `${infer C}${infer Rest}`
  ? C extends TagNameChar
    ? Rest extends ""
      ? true
      : IsValidTagName<Rest>
    : false
  : false;

type ExtractPlaceholders<S extends string> = string extends S
  ? never
  : S extends `${string}{${infer K}}${infer Rest}`
    ? (K extends "" | `${string}{${string}` ? never : Trim<K>) | ExtractPlaceholders<Rest>
    : never;

/**
 * Scans tag names. A tag whose content contains nested markup is emitted as `<name>` so its
 * renderer receives `string | readonly unknown[]` children (the runtime passes a part list when
 * a nested renderer returns a non-string).
 */
type ExtractTags<
  S extends string,
  Acc extends string = never,
  Depth extends 1[] = [],
> = Depth["length"] extends 64
  ? Acc
  : S extends `${string}<${infer After}`
    ? After extends `${infer Tag}>${infer Rest}`
      ? Tag extends `${infer Name}/`
        ? ExtractTags<
            Rest,
            IsValidTagName<TrimEnd<Name>> extends true ? Acc | TrimEnd<Name> : Acc,
            [...Depth, 1]
          >
        : IsValidTagName<Tag> extends true
          ? Rest extends `${infer Inner}</${Tag}>${string}`
            ? ExtractTags<
                Rest,
                | Acc
                | (Inner extends `${string}</${string}` | `${string}/>${string}`
                    ? `<${Tag}>`
                    : Tag),
                [...Depth, 1]
              >
            : ExtractTags<Rest, Acc, [...Depth, 1]>
          : ExtractTags<After, Acc, [...Depth, 1]>
      : Acc
    : Acc;

/** Children passed to a tag renderer: a string, or a part list when nested markup rendered non-strings. */
export type TagChildren = string | readonly unknown[];

/** Renderers for `Tags`; a tag emitted as `<name>` holds nested markup, so it may receive a part list. */
export type TagRenderers<Tags extends string> = {
  readonly [N in Tags extends `<${infer Name}>` ? Name : Tags]: (
    children: `<${N}>` extends Tags ? TagChildren : string,
  ) => unknown;
};

type BuildSimpleParams<Placeholders extends string, Tags extends string> = ([Placeholders] extends [
  never,
]
  ? unknown
  : { readonly [K in Placeholders]: string }) &
  ([Tags] extends [never] ? unknown : TagRenderers<Tags>);

/** Flattens an intersection of object types into one object type. */
export type Prettify<T> = { [K in keyof T]: T[K] };

/**
 * Params of a `simpleSyntax` message: `{name}` placeholders and `<tag>` renderers. Messages without
 * `<` skip the tag scan and messages without `{` the placeholder scan: same result, fewer type
 * instantiations per `t()` call (most messages are plain text or placeholders only).
 */
export type ParseSimpleParams<S extends string> = string extends S
  ? { readonly [key: string]: unknown }
  : S extends `${string}<${string}`
    ? ParseMarkupParams<S>
    : S extends `${string}{${string}`
      ? PlaceholderParams<ExtractPlaceholders<S>>
      : // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty parameter map requires keyof = never for HasRequiredParams.
        Record<never, never>;

type PlaceholderParams<K extends string> = [K] extends [never]
  ? // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty parameter map requires keyof = never for HasRequiredParams.
    Record<never, never>
  : { readonly [N in K]: string };

type ParseMarkupParams<S extends string> = [ExtractPlaceholders<S> | ExtractTags<S>] extends [never]
  ? // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty parameter map requires keyof = never for HasRequiredParams.
    Record<never, never>
  : Prettify<BuildSimpleParams<ExtractPlaceholders<S>, ExtractTags<S>>>;

/** Syntax id → params of message `S`. Syntax adapters augment this interface. */
export interface SyntaxParamMap<S extends string> {
  simple: ParseSimpleParams<S>;
}

/**
 * Syntax-specific virtual keys (e.g. i18next plural base keys) mapped to their params. Syntax
 * adapters augment this interface; syntaxes without virtual keys map to an empty object.
 */
export interface SyntaxKeyMap<TCatalog> {
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty key map requires keyof = never; TCatalog is referenced for augmentations.
  simple: TCatalog extends unknown ? Record<never, never> : never;
}

/** Ids of every registered syntax. */
export type SyntaxId = Extract<keyof SyntaxParamMap<string>, string>;

/** Params of message `S` under syntax `TId` (an index signature for unknown syntaxes). */
export type InferSyntaxParams<
  TId extends string,
  S extends string,
> = TId extends keyof SyntaxParamMap<S>
  ? SyntaxParamMap<S>[TId]
  : { readonly [key: string]: unknown };

/** Instance settings `createIntl` passes to a syntax adapter's `format` and `formatToParts`. */
export interface FormatContext {
  /**
   * IANA time zone for dates in messages (`createIntl({ timeZone })`); `undefined` leaves it to
   * the adapter (the host's zone unless the adapter has its own default).
   */
  readonly timeZone?: string | undefined;
  /**
   * Reports an argument the template uses that the call did not pass (`undefined` or `null`),
   * which only a call that bypasses the param types can do. `createIntl` sets it when it has
   * `onMissing`, which gets a `reason: "missing-params"` event naming `param`. The adapter still
   * renders its fallback (`{name}` for ICU).
   */
  readonly reportMissingParam?: ((name: string) => void) | undefined;
}

/**
 * What a message argument needs at run time, checked outside production (`strictParams`). Each
 * kind accepts what the syntaxes render on purpose, so only values that render wrong are flagged:
 * - `"text"`: a plain argument of the simple and i18next syntaxes (`{name}`, `{{name}}`): a string
 *   or number (or bigint).
 * - `"value"`: an ICU plain argument (`{name}`) or an i18next `datetime`: a string, number or
 *   valid `Date`.
 * - `"select"`: a `select` argument: a string, number or boolean (or bigint).
 * - `"number"`: `plural`, `selectordinal` and `number` arguments: a number, a bigint or a numeric
 *   string (`"3"`), not `NaN`.
 * - `"date"`: `date` and `time` arguments: a valid `Date`, a number (epoch milliseconds, not
 *   `NaN`), or a string `new Date()` reads.
 * - `"tag"`: a rich-text tag: a renderer function.
 */
export type ParamKind = "text" | "value" | "select" | "number" | "date" | "tag";

/**
 * What `createIntl` does outside production when a call's params do not match what the message
 * needs: `"warn"` reports it through `onMissing` and warns once per message, `"throw"` reports
 * it and throws a `TypeError` (so tests fail), `false` checks nothing. Production never checks.
 */
export type StrictParams = "warn" | "throw" | false;

/**
 * Pluggable message syntax used by `createIntl` (simple `{var}`, ICU, i18next, or your own).
 *
 * @example
 * ```ts
 * const upper: SyntaxAdapter<"upper"> = { id: "upper", format: (template) => template.toUpperCase() };
 * ```
 */
export interface SyntaxAdapter<TId extends string = string> {
  /** Identifier keyed into `SyntaxParamMap` / `SyntaxKeyMap` to type message params. */
  readonly id: TId;
  /**
   * Optionally rewrite a requested key before lookup (e.g. i18next `item` → `item_one`).
   *
   * @param key - Requested key.
   * @param locale - Locale being searched.
   * @param params - Call params.
   * @param has - Checks whether a key exists in that locale's catalog.
   * @returns The key to look up, or `undefined` to use `key` unchanged.
   */
  resolveKey?(
    key: string,
    locale: string,
    params: Record<string, unknown> | undefined,
    has: (key: string) => boolean,
  ): string | undefined;
  /**
   * Format a template. May throw on malformed templates or unformattable params: `createIntl`
   * catches the error, reports it as a `"format-error"` event and falls back along the locale chain.
   *
   * @param template - Catalog message.
   * @param params - Call params.
   * @param locale - Locale whose catalog supplied `template`.
   * @param context - Instance settings such as the time zone; absent when the instance sets none.
   * @returns A string, or a part list when tag renderers return non-strings.
   * @throws Whatever the adapter considers a formatting error (never escapes `t()`).
   */
  format(
    template: string,
    params: Record<string, unknown> | undefined,
    locale: string,
    context?: FormatContext,
  ): string | readonly unknown[];
  /**
   * Development only: the arguments `template` uses, each with the kind of value it needs (see
   * {@link ParamKind}). Outside production `createIntl` checks every call's params against it
   * (`strictParams`). Add it only outside production, in a statement production builds drop with
   * its code. Leave Deno out: its `process.env` throws without `--allow-env`.
   *
   * ```ts
   * const adapter: SyntaxAdapter<"mine"> = { id: "mine", format };
   * if (
   *   typeof process === "object" &&
   *   typeof Deno !== "object" &&
   *   process.env.NODE_ENV !== "production"
   * ) {
   *   Object.assign(adapter, { paramKinds: (template: string) => ({ name: "text" }) });
   * }
   * ```
   *
   * @param template - Catalog message.
   * @returns Argument name to kind; may throw for a template the adapter cannot read (it is then
   * not checked, and `format` reports the problem).
   */
  readonly paramKinds?: ((template: string) => Readonly<Record<string, ParamKind>>) | undefined;
  /**
   * Optional structured formatting used by rich-text providers.
   *
   * @param template - Catalog message.
   * @param params - Call params.
   * @param locale - Locale whose catalog supplied `template`.
   * @param context - Instance settings such as the time zone; absent when the instance sets none.
   * @returns Text and tag parts.
   */
  formatToParts?(
    template: string,
    params: Record<string, unknown> | undefined,
    locale: string,
    context?: FormatContext,
  ): MessagePart[];
}

/** Plural forms of an i18next plural group besides `_other`, which every locale must have. */
type OptionalPluralSuffix = "zero" | "one" | "two" | "few" | "many";

/**
 * Keys of `T` that are optional plural forms (`item_one` next to `item_other`): a locale only has
 * the forms its plural rules use (Thai and Japanese only `_other`, Russian adds `_few`, `_many`).
 */
export type OptionalPluralKeys<
  T,
  K extends keyof T = keyof T,
> = K extends `${infer Base}_${OptionalPluralSuffix}`
  ? `${Base}_other` extends keyof T
    ? K
    : never
  : never;

type ObjectShape<T, TOptional extends keyof T> = [TOptional] extends [never]
  ? { readonly [K in keyof T]: LocaleShape<T[K]> }
  : { readonly [K in Exclude<keyof T, TOptional>]: LocaleShape<T[K]> } & {
      readonly [K in TOptional]?: LocaleShape<T[K]>;
    };

/**
 * Shape a translation must have to match a default-locale catalog: same keys, any strings, equal
 * tuple lengths (except `VariableList`s). In an i18next plural group (`item_one`, `item_other`)
 * only `_other` is required: the other forms depend on the locale's plural rules.
 */
export type LocaleShape<T> =
  T extends Namespace<infer TWords> ? LocaleShape<TWords> : PlainLocaleShape<T>;

type PlainLocaleShape<T> = T extends VariableList
  ? readonly string[]
  : T extends string
    ? string
    : T extends readonly unknown[]
      ? number extends T["length"]
        ? readonly LocaleShape<T[number]>[]
        : { readonly [K in keyof T]: LocaleShape<T[K]> }
      : T extends object
        ? [Extract<keyof T, `${string}_other`>] extends [never]
          ? { readonly [K in keyof T]: LocaleShape<T[K]> }
          : ObjectShape<T, OptionalPluralKeys<T>>
        : never;

type TrimSpaces<S extends string> = S extends ` ${infer TRest}`
  ? TrimSpaces<TRest>
  : S extends `${infer TRest} `
    ? TrimSpaces<TRest>
    : S;

/** The argument name a `{` opens (`count` of `{count, plural, ...}`), if it is a name. */
type ArgumentName<TAfter extends string> = TAfter extends `${infer TInside}}${string}`
  ? (
      TInside extends `${infer TName},${string}` ? TrimSpaces<TName> : TrimSpaces<TInside>
    ) extends infer TName extends string
    ? TName extends "" | `${string}${" " | "#" | "{" | "'" | "<"}${string}`
      ? never
      : TName
    : never
  : never;

/**
 * The top-level placeholders of a message, whatever its syntax: `{name}`, ICU's `{name, type, ...}`
 * and i18next's `{{name}}`. Text inside a plural or select branch is not a placeholder.
 */
type MessagePlaceholders<
  S extends string,
  TDepth extends readonly unknown[] = [],
  TFound extends string = never,
> = S extends `${infer TBefore}{${infer TAfter}`
  ? TBefore extends `${string}}${infer TClosed}`
    ? MessagePlaceholders<
        `${TClosed}{${TAfter}`,
        TDepth extends readonly [unknown, ...infer TOuter] ? TOuter : [],
        TFound
      >
    : TDepth extends readonly []
      ? TAfter extends `{${infer TInner}`
        ? MessagePlaceholders<TInner, [1, 1], TFound | ArgumentName<TInner>>
        : MessagePlaceholders<TAfter, [1], TFound | ArgumentName<TAfter>>
      : MessagePlaceholders<TAfter, [...TDepth, 1], TFound>
  : TFound;

/**
 * The tags of a message: `link` for `<link>...</link>`, `br/` for a self-closing `<br/>` or
 * `<br />`. A closing tag is not one.
 */
type MessageTags<
  S extends string,
  TFound extends string = never,
> = S extends `${string}<${infer TAfter}`
  ? TAfter extends `${infer TInside}>${string}`
    ? MessageTags<
        TAfter,
        | TFound
        | (TInside extends `${infer TName}/`
            ? TrimSpaces<TName> extends infer TSelf extends string
              ? TSelf extends "" | `${string}${" " | "/" | "<" | "{"}${string}`
                ? never
                : `${TSelf}/`
              : never
            : TInside extends "" | `${string}${" " | "/" | "<" | "{"}${string}`
              ? never
              : TInside)
      >
    : MessageTags<TAfter, TFound>
  : TFound;

/** What a translation must contain for one placeholder or tag of the main language's message. */
type TranslatedPart<TPart extends string> = TPart extends `<${infer TTag}/`
  ? `${string}<${TTag}${"/>" | " />"}${string}`
  : TPart extends `<${infer TTag}`
    ? `${string}<${TTag}>${string}</${TTag}>${string}`
    : // ICU allows a space after `{` and before `}` or `,` (`{ name }`, `{ count , plural, ...}`).
      `${string}{${"" | " "}${TPart}${"}" | "," | " "}${string}`;

/**
 * What a translation of message `S` must contain: each of its placeholders, whole (`{name}` or
 * `{name, ...`, a space allowed after `{` and before `}` or `,`), and each of its tags with its end (`<link>...</link>`, `<br/>`). Only the main
 * language's message is parsed; a translation is matched against it, so what only parsing the
 * translation finds (an extra placeholder, an escaped `'{name}'`, one only inside a branch) is left
 * to `typedintl check` (`icu-parity`).
 */
type TranslatedMessage<S extends string> = string extends S
  ? string
  : S extends `${string}${"{" | "<"}${string}`
    ? [MessagePlaceholders<S> | `<${MessageTags<S>}`] extends [infer TParts extends string]
      ? [TParts] extends [never]
        ? string
        : // Each part's forms stay one union: the parts are intersected, not their forms.
          UnionToIntersection<
              TParts extends string ? { readonly part: TranslatedPart<TParts> } : never
            > extends { readonly part: infer TMessage }
          ? TMessage
          : string
      : string
    : string;

type TranslationShape<T> = T extends VariableList
  ? readonly string[]
  : T extends string
    ? TranslatedMessage<T>
    : T extends readonly unknown[]
      ? number extends T["length"]
        ? readonly TranslationShape<T[number]>[]
        : { readonly [K in keyof T]: TranslationShape<T[K]> }
      : T extends object
        ? [Extract<keyof T, `${string}_other`>] extends [never]
          ? { readonly [K in keyof T]: TranslationShape<T[K]> }
          : { readonly [K in Exclude<keyof T, OptionalPluralKeys<T>>]: TranslationShape<T[K]> } & {
              readonly [K in OptionalPluralKeys<T>]?: TranslationShape<T[K]>;
            }
        : never;

/**
 * What every language file of a namespace other than the main language's satisfies: plain words
 * with the main language's keys, each message with each placeholder of the main language's by its
 * whole name and each tag with its end. The first gate, as you type: `typedintl check`
 * (`icu-parity`) also finds what only parsing the translation shows, such as an extra placeholder.
 *
 * @example
 * ```ts
 * import type { TranslationOf } from "@typedintl/core";
 * import type checkout from "#locales/pages/checkout";
 *
 * export default { title: "Kassa", pay: "Betala {amount}" } satisfies TranslationOf<typeof checkout>;
 * ```
 */
export type TranslationOf<TNamespace> = TranslationShape<WordsOf<TNamespace>>;

/** Selector result pointing at a message (or array); carries its path and value type. */
export interface SelectorLeaf<TPath extends string = string, TVal = string> {
  readonly [SELECTOR_PATH]: TPath;
  readonly [SELECTOR_VAL]: TVal;
}

/** Selector result pointing at an object of messages. */
export interface SelectorBranch<TPath extends string = string, TVal = CatalogObject> {
  readonly [SELECTOR_PATH]: TPath;
  readonly [SELECTOR_VAL]: TVal;
}

/**
 * Maximum catalog nesting depth that path and selector types expand: 8, or `Register["maxDepth"]`.
 * A higher limit costs nothing for a shallow catalog, but every declaration typed against a generic
 * catalog expands to it, so it is opt-in (about +55% instantiations with `skipLibCheck: false`).
 */
export type MaxDepth = Register extends { readonly maxDepth: infer TDepth extends number }
  ? TDepth
  : 8;

/**
 * Placed in key unions where a catalog nests deeper than `MaxDepth` (after the path down to it), so
 * the limit shows up in "not assignable" errors instead of keys silently disappearing.
 */
type TooDeep = `[typedintl] nesting deeper than ${MaxDepth} levels is not typed`;

/** Selector node past `MaxDepth`: not a `SelectorLeaf`, so selecting below it fails to type-check. */
type TooDeepSelector<P extends string> = {
  readonly [K in TooDeep]: P;
};

type JoinKey<Prefix extends string, K extends string | number> = Prefix extends ""
  ? `${K}`
  : `${Prefix}.${K}`;

/** Proxy-like type passed to selectors (`$ => $.a.b`); expands up to `MaxDepth` levels. */
export type SelectorNode<T, Path extends string = "", Depth extends 1[] = []> = T extends string
  ? SelectorLeaf<Path, T>
  : T extends readonly unknown[]
    ? SelectorLeaf<Path, T>
    : Depth["length"] extends MaxDepth
      ? TooDeepSelector<Path>
      : SelectorBranch<Path, T> & {
          readonly [K in keyof T]: K extends string | number
            ? SelectorNode<T[K], JoinKey<Path, K>, [...Depth, 1]>
            : never;
        };

type LookupSegment<T, K extends string> = K extends keyof T
  ? T[K]
  : K extends `${infer N extends number}`
    ? N extends keyof T
      ? T[N]
      : never
    : never;

/** Value at dotted path `P` of `T` (numeric segments index arrays and numeric keys). */
export type LookupPath<T, P extends string> = P extends ""
  ? T
  : P extends keyof T
    ? T[P]
    : P extends `${infer Head}.${infer Tail}`
      ? LookupPath<LookupSegment<T, Head>, Tail>
      : LookupSegment<T, P>;

/*
 * Path unions are built from the leaves up: a level maps its keys to `${K}` or `${K}.${paths below}`,
 * so no prefix is carried down. A string message is answered in the mapped type itself (no alias
 * instantiated per message, which halves the cost of typing a large catalog's keys); every other
 * value goes through a distributive `…Below` helper. `Depth` is the number of segments of the node's
 * path, and a node at `MaxDepth` yields `${path}.${TooDeep}`. A node typed with a `string` index
 * signature (an erased or generic catalog such as `CatalogObject`) yields `${path}.${string}`:
 * recursing into it would only build `${string}.${string}…` templates until `MaxDepth`. A level
 * is wrapped in a conditional type: a union that is the body of an alias carries the alias's type
 * arguments (the catalog object), and TypeScript then re-instantiates it, all 25,000 members, on
 * every `t()` call whose constraint it is (~10x the check time). Levels that hold only strings
 * contribute nothing to the list, map and scope unions, so those skip mapping them.
 */

type LeafBelow<V, K extends string | number, Depth extends 1[]> = V extends string
  ? `${K}`
  : V extends readonly unknown[]
    ? never
    : Depth["length"] extends MaxDepth
      ? `${K}.${TooDeep}`
      : string extends keyof V
        ? `${K}.${string}`
        : V extends object
          ? `${K}.${LeafLevel<V, Depth>}`
          : never;

type LeafLevel<T, Depth extends 1[]> = T extends object
  ? {
      [K in keyof T & (string | number)]: T[K] extends string
        ? `${K}`
        : LeafBelow<T[K], K, [...Depth, 1]>;
    }[keyof T & (string | number)]
  : never;

/** Dotted paths of every string message in `T`, up to `MaxDepth` segments. */
export type LeafPaths<T> = T extends string
  ? ""
  : T extends readonly unknown[]
    ? never
    : 0 extends MaxDepth
      ? `.${TooDeep}`
      : string extends keyof T
        ? string
        : T extends object
          ? LeafLevel<T, []>
          : never;

type ListBelow<V, K extends string | number, Depth extends 1[]> = V extends readonly string[]
  ? `${K}`
  : V extends string | readonly unknown[]
    ? never
    : Depth["length"] extends MaxDepth
      ? `${K}.${TooDeep}`
      : string extends keyof V
        ? `${K}.${string}`
        : V extends object
          ? `${K}.${ListLevel<V, Depth>}`
          : never;

type ListLevel<T, Depth extends 1[]> = T extends object
  ? T[keyof T] extends string
    ? never
    : {
        [K in keyof T & (string | number)]: T[K] extends string
          ? never
          : ListBelow<T[K], K, [...Depth, 1]>;
      }[keyof T & (string | number)]
  : never;

/** Dotted paths of string arrays (usable with `t.list`). */
export type ListPaths<T> = T extends readonly string[]
  ? ""
  : T extends string | readonly unknown[]
    ? never
    : 0 extends MaxDepth
      ? `.${TooDeep}`
      : string extends keyof T
        ? string
        : T extends object
          ? ListLevel<T, []>
          : never;

type IsObjectArray<T> = T extends readonly (infer Elem)[]
  ? Elem extends string
    ? false
    : Elem extends Record<string | number, string>
      ? true
      : false
  : false;

type ArrayMapBelow<V, K extends string | number, Depth extends 1[]> =
  IsObjectArray<V> extends true
    ? `${K}`
    : V extends string | readonly unknown[]
      ? never
      : Depth["length"] extends MaxDepth
        ? `${K}.${TooDeep}`
        : string extends keyof V
          ? `${K}.${string}`
          : V extends object
            ? `${K}.${ArrayMapLevel<V, Depth>}`
            : never;

type ArrayMapLevel<T, Depth extends 1[]> = T extends object
  ? T[keyof T] extends string
    ? never
    : {
        [K in keyof T & (string | number)]: T[K] extends string
          ? never
          : ArrayMapBelow<T[K], K, [...Depth, 1]>;
      }[keyof T & (string | number)]
  : never;

/** Dotted paths of arrays of message objects (usable with `t.map(key, cb)`). */
export type ArrayMapPaths<T> =
  IsObjectArray<T> extends true
    ? ""
    : T extends string | readonly unknown[]
      ? never
      : 0 extends MaxDepth
        ? `.${TooDeep}`
        : string extends keyof T
          ? string
          : T extends object
            ? ArrayMapLevel<T, []>
            : never;

/** Whether `T` is a non-empty object whose values are all strings. */
type IsFlatStringMap<T> = T extends readonly unknown[]
  ? false
  : T extends object
    ? [keyof T] extends [never]
      ? false
      : T[keyof T] extends string
        ? true
        : false
    : false;

type MapBelow<V, K extends string | number, Depth extends 1[]> = V extends
  | string
  | readonly string[]
  ? never
  : Depth["length"] extends MaxDepth
    ? `${K}.${TooDeep}`
    : string extends keyof V
      ? `${K}.${string}`
      : V extends object
        ? (IsFlatStringMap<V> extends true ? `${K}` : never) | `${K}.${MapLevel<V, Depth>}`
        : never;

type MapLevel<T, Depth extends 1[]> = T extends object
  ? T[keyof T] extends string
    ? never
    : {
        [K in keyof T & (string | number)]: T[K] extends string
          ? never
          : MapBelow<T[K], K, [...Depth, 1]>;
      }[keyof T & (string | number)]
  : never;

/** Dotted paths of flat string maps (usable with `t.map(key)` / `t.match`). */
export type MapPaths<T> = T extends string | readonly string[]
  ? never
  : 0 extends MaxDepth
    ? `.${TooDeep}`
    : string extends keyof T
      ? string
      : T extends object
        ? MapLevel<T, []>
        : never;

type ScopeBelow<V, K extends string | number, Depth extends 1[]> = V extends
  | string
  | readonly string[]
  ? never
  : Depth["length"] extends MaxDepth
    ? `${K}.${TooDeep}`
    : string extends keyof V
      ? `${K}` | `${K}.${string}`
      : V extends object
        ? `${K}` | `${K}.${ScopeLevel<V, Depth>}`
        : never;

type ScopeLevel<T, Depth extends 1[]> = T extends object
  ? T[keyof T] extends string
    ? never
    : {
        [K in keyof T & (string | number)]: T[K] extends string
          ? never
          : ScopeBelow<T[K], K, [...Depth, 1]>;
      }[keyof T & (string | number)]
  : never;

/** Dotted paths of objects (usable with `t.scope`). */
export type ScopePaths<T> = T extends string | readonly string[]
  ? never
  : 0 extends MaxDepth
    ? `.${TooDeep}`
    : string extends keyof T
      ? string
      : T extends object
        ? ScopeLevel<T, []>
        : never;

/** JSON-serializable reference to a message plus its params (see `msg`). */
export interface MessageDescriptor<
  TKey extends string = string,
  TParams = Record<string, unknown> | undefined,
> {
  readonly $typedintl: 1;
  readonly key: TKey;
  readonly params?: TParams;
}

/**
 * Loads a locale catalog, or one namespace of it, on demand. May return an ES module namespace
 * object (its `default` export is used).
 */
export type CatalogLoader<TLocale extends string = string> = (
  locale: TLocale,
  namespace?: string,
) => Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined>;

/**
 * Reported through `onMissing` when a message is not found in the active locale. Four cases:
 * served from a fallback locale (`fallbackLocale` set), a syntax adapter threw while formatting
 * (`reason: "format-error"`), the message exists but lacks params (`reason: "missing-params"`:
 * `@typedintl/core/errors` could not supply all of them, or the ICU syntax met an argument the
 * call did not pass, named by `param`), or nothing in the chain had it (none set).
 */
export interface MissingTranslationEvent {
  /** Active locale when the lookup happened. */
  readonly locale: string;
  /** Full dotted key that was requested, including any `t.scope()` prefix. */
  readonly key: string;
  /** Locale in the fallback chain that supplied the message instead. */
  readonly fallbackLocale?: string | undefined;
  /**
   * `"format-error"` when the syntax adapter threw; `"missing-params"` when an error message exists
   * but its params were not supplied, or a message rendered without an argument it uses (`param`;
   * it renders with the syntax's fallback); `"not-loaded"` when the key's namespace
   * (a catalog module used as a handle) had not loaded yet: its load starts, and the message appears on the
   * next render; `"invalid-param"` (outside production only, see `strictParams`) when the call
   * passed an argument of the wrong kind (`param`, `expected`): an object for a plain argument, a
   * string for a plural count; absent for plain misses and fallbacks.
   */
  readonly reason?: "format-error" | "missing-params" | "not-loaded" | "invalid-param" | undefined;
  /**
   * The argument the call did not pass (with `reason: "missing-params"` from a syntax adapter's
   * `reportMissingParam`, or from the development check), or passed with the wrong kind (with
   * `reason: "invalid-param"`).
   */
  readonly param?: string | undefined;
  /** What `param` needed (only with `reason: "invalid-param"`). */
  readonly expected?: ParamKind | undefined;
  /** The namespace that had not loaded (only with `reason: "not-loaded"`). */
  readonly namespace?: string | undefined;
  /** The error the syntax adapter threw (only with `reason: "format-error"`). */
  readonly error?: unknown;
}

/**
 * What `t()` returns when no locale in the chain can produce a message: `"key"` returns the
 * requested key, `"empty"` returns `""`, a function returns its result. The chain ends at
 * `defaultLocale`, so this applies only when the main language lacks the message too (or has not
 * loaded).
 */
export type MissingBehavior = "key" | "empty" | ((event: MissingTranslationEvent) => string);

/** Options for `createIntl`. */
export interface CreateIntlOptions<
  TLocales extends Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
> {
  /** Initial active locale; also the last step of the fallback chain. Its catalog types `t()`. */
  readonly defaultLocale: TDefaultLocale;
  /**
   * Initial active locale when it should differ from `defaultLocale` (e.g. one instance per
   * request locale). Unlike passing it as `defaultLocale`, missing keys still fall back to
   * `defaultLocale`. Ignored when it is not a key of `locales`.
   *
   * @default defaultLocale
   */
  readonly locale?: (keyof TLocales & string) | undefined;
  /**
   * Locale tried after the active locale and its BCP 47 parents, before `defaultLocale`.
   *
   * @default undefined
   */
  readonly fallbackLocale?: (keyof TLocales & string) | undefined;
  /**
   * Every supported locale. Use `undefined` for catalogs that `load` fetches on demand; locales
   * missing from this map are rejected by `setLocale`.
   */
  readonly locales: TLocales;
  /**
   * Message syntax. `createIntl` from `"@typedintl/core/syntax/icu"` defaults to `icuSyntax`
   * instead and does not bundle the simple syntax.
   *
   * @default simpleSyntax
   */
  readonly syntax?: TSyntax | undefined;
  /**
   * Fetches locale catalogs and namespaces on demand. Loading a locale (or a namespace) also loads
   * it for the lazy locales of its fallback chain, so fallbacks never miss an unloaded catalog.
   *
   * @default undefined
   */
  readonly load?: CatalogLoader<keyof TLocales & string> | undefined;
  /**
   * Called for every fallback, miss and format error. An error it throws never reaches `t()`: each
   * distinct error is logged once (up to 10), and the call goes on. `createMissingReporter()` builds one that
   * deduplicates and rate-limits what it sends.
   *
   * @default undefined
   */
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
  /**
   * IANA time zone (`"Europe/Paris"`, `"UTC"`) for dates formatted in messages, passed to the
   * syntax adapter (ICU `{d, date}`, `{t, time}`, date skeletons, i18next `datetime`). Set it on
   * servers so server and browser render the same text; a named ICU style with its own
   * `timeZone` keeps it.
   *
   * @default undefined (the adapter's `timeZone` option, else the host's zone)
   */
  readonly timeZone?: string | undefined;
  /**
   * Result of `t()` / `t.match()` when no locale can produce the message. `t.list()` returns `[]`
   * and `t.map()` returns `{}` regardless. `onMissing` hears every miss whatever this is. A
   * function that throws answers what the default would (`""` in production, the key elsewhere;
   * each distinct error is logged once, up to 10).
   *
   * @default "key" outside production (the dotted key shows what is missing), `"empty"` in
   * production (`process.env.NODE_ENV === "production"`): users never see a raw key. The chain
   * ends at `defaultLocale`, so the main language's text is used first whenever it has the message.
   */
  readonly missing?: MissingBehavior | undefined;
  /**
   * Outside production, checks every call's params against what its message needs (see
   * {@link ParamKind}): values from an API can be `undefined`, an object, or a string where a
   * count belongs, whatever the types said. A bad value is reported through `onMissing`
   * (`reason: "invalid-param"`, or `"missing-params"` for an absent one) and then, by this
   * option, warned once per message or thrown. It runs where `process.env.NODE_ENV` is not
   * `"production"` and `process` exists (Node, Vitest, server rendering), or on the dev servers of
   * the Vite plugin and `withTypedintl` (Next.js), browser included; Deno runs as production.
   * Production builds drop it entirely.
   *
   * @default "warn"
   */
  readonly strictParams?: StrictParams | undefined;
}

type HasRequiredKeys<T> = [T] extends [never]
  ? false
  : undefined extends T
    ? false
    : string extends keyof T
      ? false
      : [keyof T] extends [never]
        ? false
        : true;

/** Rest-args tuple for params: none, optional, or required depending on the message. */
export type ParamsArgs<TParams> = [TParams] extends [never]
  ? []
  : [keyof TParams] extends [never]
    ? []
    : HasRequiredKeys<TParams> extends true
      ? [params: TParams]
      : [params?: TParams];

/**
 * Type assigned to params a message does not use, so excess or misspelled keys fail with a
 * self-explaining error instead of `not assignable to type 'never'`.
 */
export type UnknownParam = "[typedintl] unknown param — not used by this message";

/** Rejects keys of an inferred params object `P` that the message does not declare. */
type Exact<P, TParams> = { [K in keyof P]: K extends keyof TParams ? P[K] : UnknownParam };

/** `ParamsArgs` over an inferred params type `P`, with excess-property rejection. */
export type ExactParamsArgs<TParams, P> = [TParams] extends [never]
  ? []
  : [keyof TParams] extends [never]
    ? []
    : HasRequiredKeys<TParams> extends true
      ? [params: Exact<P, TParams>]
      : [params?: Exact<P, TParams>];

type TagKeysOf<TParams, P> = string extends keyof TParams
  ? 0 extends 1 & P
    ? never
    : keyof P
  : {
      [K in keyof TParams]-?: TParams[K] extends (...args: never[]) => unknown ? K : never;
    }[keyof TParams];

type TagReturns<TParams, P> = {
  [K in TagKeysOf<TParams, P> & keyof P]-?: P[K] extends (...args: never[]) => infer R ? R : never;
}[TagKeysOf<TParams, P> & keyof P];

/**
 * Formatted message type. Messages without tags (per the syntax's type-level parse) and tagged
 * messages whose renderers all return strings yield `LocalizedString`; otherwise the runtime part
 * list, or `TRich` when a provider wraps part lists (e.g. `ReactNode` in React).
 */
export type RichResult<TParams, P, TRich = never> = [TagKeysOf<TParams, P>] extends [never]
  ? LocalizedString
  : TagReturns<TParams, P> extends infer R
    ? [R] extends [string]
      ? LocalizedString
      : [TRich] extends [never]
        ? unknown extends R
          ? LocalizedString | readonly unknown[]
          : [Extract<R, string>] extends [never]
            ? readonly (string | R)[]
            : LocalizedString | readonly (string | R)[]
        : TRich
    : never;

/** Narrow a looked-up value without intersecting (intersections would add index signatures). */
type ListAt<TCatalog, TPath extends string> =
  LookupPath<TCatalog, TPath> extends infer V extends readonly string[] ? V : readonly string[];

type MapAt<TCatalog, TPath extends string> =
  LookupPath<TCatalog, TPath> extends infer V extends Record<string | number, string>
    ? V
    : Record<string, string>;

/**
 * `t.list()` result: always an array (never a tuple) because other locales may hold a different
 * number of entries than the default-locale catalog that types `t`.
 */
type RichList<T extends readonly string[], TSyntaxId extends string, P> = number extends T["length"]
  ? readonly RichResult<InferSyntaxParams<TSyntaxId, T[number]>, P>[]
  : readonly {
      [K in keyof T]: RichResult<InferSyntaxParams<TSyntaxId, T[K] & string>, P>;
    }[number][];

type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (
  k: infer I,
) => void
  ? I
  : never;

/** The case names of a `select`'s value type (`"a" | "other" | AnyString`: `"a" | "other"`). */
type CaseNamesOf<V> = V extends string ? (string extends V ? never : V) : never;

/**
 * `true` for the `string` of a placeholder only printed plain; a `select` has case names. The
 * names are read in an alias of their own: written here they would not distribute over `V`.
 */
type IsPlainValue<V> = [string] extends [V]
  ? [V] extends [string]
    ? [CaseNamesOf<V>] extends [never]
      ? true
      : false
    : false
  : false;

/**
 * What the messages `U` (a union of params) that format param `K` take for it, each as a function
 * of its value. A message that only prints it plain is left out.
 */
type FormattedParamUses<U, K> = U extends unknown
  ? K extends keyof U
    ? IsPlainValue<U[K]> extends true
      ? never
      : (value: U[K]) => void
    : never
  : never;

/**
 * `I` (the intersection of `U`), with each param some message formats taking what its formats
 * take, whatever the messages that only print it plain would add.
 */
type RepairParams<U, I> = {
  [K in keyof I]: [FormattedParamUses<U, K>] extends [never]
    ? I[K]
    : [FormattedParamUses<U, K>] extends [(value: infer R) => void]
      ? R
      : never;
};

/**
 * The params of several messages that one call fills (`t.list`, `t.map`, `t.match` over a union,
 * a union of keys): `U` is the union of each message's params, and the call takes their
 * intersection. A param one message prints plain (a `string`) and another formats would take
 * nothing (`string & number`), so it takes what its formats take, as within one message (`"{a}"`
 * and `"{a, number}"`: a `number`). Formats that share no value still take nothing. One message
 * (most calls), or messages with the same params, come back as the intersection itself.
 */
type MergeParams<U> =
  UnionToIntersection<U> extends infer I ? ([U] extends [I] ? I : RepairParams<U, I>) : never;

type MapEntryParams<
  TMap extends Record<string | number, string>,
  TSyntaxId extends string,
> = MergeParams<
  {
    [K in keyof TMap]: InferSyntaxParams<TSyntaxId, TMap[K]>;
  }[keyof TMap]
>;

/**
 * `t.map(key)` result: every entry is optional because the active locale's object (or `{}` when
 * missing) may lack keys of the default-locale catalog that types `t`.
 */
type RichMap<TMap extends Record<string | number, string>, TSyntaxId extends string, P> = {
  readonly [K in keyof TMap]?: RichResult<InferSyntaxParams<TSyntaxId, TMap[K]>, P>;
};

type ListEntryParams<TList extends readonly string[], TSyntaxId extends string> = MergeParams<
  {
    [K in keyof TList & number]: InferSyntaxParams<TSyntaxId, TList[K]>;
  }[keyof TList & number]
>;

/**
 * Values `t.match` accepts for the map `TMap`: its keys, or any string or number when the catalog is
 * erased or generic (`CatalogObject`), where the map is only known as a `CatalogValue`.
 */
type MatchKey<TMap> = string extends TMap ? string | number : keyof TMap & (string | number);

type SafeStringAt<T, K> = K extends keyof T ? (T[K] extends string ? T[K] : string) : string;

type MatchParams<TMap, TVal, TSyntaxId extends string> = MergeParams<
  TVal extends unknown ? InferSyntaxParams<TSyntaxId, SafeStringAt<TMap, TVal>> : never
>;

type ArrayItemKeys<TArr extends readonly object[]> = keyof TArr[number] & (string | number);

type ArrayFieldParams<
  TArr extends readonly object[],
  K extends ArrayItemKeys<TArr>,
  TSyntaxId extends string,
> = MergeParams<
  TArr[number] extends infer Elem
    ? K extends keyof Elem
      ? InferSyntaxParams<TSyntaxId, Elem[K] & string>
      : never
    : never
>;

/**
 * Item passed to a `t.map(key, cb)` callback: one formatter per field of the array element. A field
 * named `then` is left out, so an item is never a thenable: read it with `t("key.0.then")`.
 */
export type MappedObjectItem<TArr extends readonly object[], TSyntaxId extends string> = {
  readonly [K in Exclude<ArrayItemKeys<TArr>, "then">]: <
    P extends ArrayFieldParams<TArr, K, TSyntaxId> = ArrayFieldParams<TArr, K, TSyntaxId>,
  >(
    ...args: ExactParamsArgs<ArrayFieldParams<TArr, K, TSyntaxId>, P>
  ) => RichResult<ArrayFieldParams<TArr, K, TSyntaxId>, P>;
};

/** Params a descriptor must carry: `undefined` for messages without params. */
export type DescriptorParamContract<TParams> = [TParams] extends [never]
  ? undefined
  : [keyof TParams] extends [never]
    ? undefined
    : TParams;

type DescriptorParams<TParams, P> =
  DescriptorParamContract<TParams> extends undefined ? undefined : Exact<P, TParams> & TParams;

type ExtraKeys<TCatalog, TSyntaxId extends string> = TSyntaxId extends keyof SyntaxKeyMap<TCatalog>
  ? SyntaxKeyMap<TCatalog>[TSyntaxId]
  : // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Unknown syntaxes contribute no virtual keys.
    Record<never, never>;

/**
 * Translatable string keys: catalog leaves plus syntax-specific virtual keys. Behind an always-true
 * conditional so the union is not an alias body carrying the catalog as a type argument (see
 * `LeafLevel`): `t.has` and every call re-instantiated all of its members.
 */
export type KeyPaths<TCatalog, TSyntaxId extends string = "simple"> = [TCatalog] extends [unknown]
  ? LeafPaths<TCatalog> | (keyof ExtraKeys<TCatalog, TSyntaxId> & string)
  : never;

/** Params of the string-key `t()` overload over every key of a translator: any, or none. */
type EveryKeyParams = { readonly [key: string]: unknown };

/**
 * Params of a key, or of a union of keys (typed as a union, or narrowed by `t.has`): the params of
 * every member, intersected, since any of them may be the one looked up.
 */
type KeyUnionParams<TCatalog, TSyntaxId extends string, TPath extends string> = MergeParams<
  TPath extends unknown ? KeyParams<TCatalog, TSyntaxId, TPath> : never
>;

/**
 * Params of the string-key `t()` overload: {@link KeyUnionParams}, except when `TPath` is every key
 * of a translator with more than one message. That is `TPath` at its constraint, after a failed
 * inference (a mistyped key, reported on the key), and a plain `string` narrowed by `t.has` over
 * the whole translator: the params of every message would mean parsing all of them (millions of
 * type instantiations on a large catalog, then "excessively deep"), so such a call takes any
 * params, or none.
 */
type KeyParamsBound<TCatalog, TSyntaxId extends string, TPath extends string> =
  // Not `[KeyPaths<…>] extends [TPath]`: the check type is an alias, not a naked type parameter, so
  // it does not distribute anyway, and the tuple wrap made every call relate two tuple types
  // (about a third of a string-key call's check time on a 2,000-key namespace).
  KeyPaths<TCatalog, TSyntaxId> extends TPath
    ? OneMessage<TCatalog> extends true
      ? KeyUnionParams<TCatalog, TSyntaxId, TPath>
      : EveryKeyParams
    : KeyUnionParams<TCatalog, TSyntaxId, TPath>;

/**
 * Whether a catalog (or namespace) holds a single message, whose key is then every key. Walks the
 * object keys level by level rather than the key union, which costs as much as it has keys.
 */
type OneMessage<T> = T extends string
  ? true
  : T extends readonly unknown[]
    ? false
    : [UnionToIntersection<keyof T>] extends [never]
      ? false
      : OneMessage<T[keyof T]>;

/** Params accepted by the message (or virtual key) at `TPath`. */
export type KeyParams<
  TCatalog,
  TSyntaxId extends string,
  TPath extends string,
> = TPath extends keyof ExtraKeys<TCatalog, TSyntaxId>
  ? ExtraKeys<TCatalog, TSyntaxId>[TPath]
  : InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TPath> & string>;

/**
 * The keys of a namespace (or of a catalog's words) whose message takes no params: the ones
 * `t(key)` accepts with no second argument. A message with a placeholder or a tag has params, so it
 * is left out; one whose params are all optional stays. Use it to type a prop that names a message,
 * e.g. `labelKey: ParamFreeKeyOf<typeof checkout>`, which `t(labelKey)` then takes as it is.
 *
 * Pass a section's path as the second argument for the keys inside it, relative to it (the keys
 * `t.scope("payment")`, or a translator of that section, takes): `ParamFreeKeyOf<typeof checkout,
 * "payment">`. Params are read by the registered syntax (`"simple"` without one); name another one
 * as the second argument, or as the third after a section. A second argument is a section only
 * when it is a section's path and no syntax ID (`"icu"`); to read a section of such a name, give
 * the syntax as the third.
 * Costs one lookup per key of the namespace, where it is written, not in `t(key)` calls.
 *
 * @example
 * ```ts
 * import checkout from "#locales/checkout";
 * type CheckoutKey = ParamFreeKeyOf<typeof checkout>; // "title" | "payment.card.label" | ...
 * type PaymentKey = ParamFreeKeyOf<typeof checkout, "payment">; // "card.label" | ...
 * const label = (t: (key: CheckoutKey) => string, key: CheckoutKey) => t(key);
 * ```
 */
export type ParamFreeKeyOf<
  TSource,
  TSectionOrSyntax extends string = RegisteredSyntax,
  TSyntaxId extends string = never,
> = [TSyntaxId] extends [never]
  ? TSectionOrSyntax extends SyntaxId | RegisteredSyntax
    ? ParamFreeKeys<WordsOfSource<TSource>, TSectionOrSyntax>
    : TSectionOrSyntax extends ScopePaths<WordsOfSource<TSource>>
      ? ParamFreeKeys<LookupPath<WordsOfSource<TSource>, TSectionOrSyntax>, RegisteredSyntax>
      : ParamFreeKeys<WordsOfSource<TSource>, TSectionOrSyntax>
  : ParamFreeKeys<LookupPath<WordsOfSource<TSource>, TSectionOrSyntax>, TSyntaxId>;

/** A namespace's words, or the catalog itself. */
type WordsOfSource<TSource> = TSource extends Namespace<infer TWords> ? TWords : TSource;

type ParamFreeKeys<TCatalog, TSyntaxId extends string> = {
  [TKey in KeyPaths<TCatalog, TSyntaxId>]: [] extends ParamsArgs<
    KeyParams<TCatalog, TSyntaxId, TKey>
  >
    ? TKey
    : never;
}[KeyPaths<TCatalog, TSyntaxId>];

/**
 * Typed translation function. `TRich` replaces the rich-text part list in the return type when a
 * provider wraps it (React providers use `ReactNode`). The string-key overload is declared first
 * (most calls stop there) and last (a mistyped key reports against the key union).
 *
 * Covariant in `TCatalog`: a translator over a wider catalog (an app's, holding a shared package's
 * catalog at the same paths) is assignable to one over the narrower catalog, and not the reverse.
 * That holds where the wider catalog is a type parameter too, as in
 * `<C extends Shared>(t: TranslationFn<C>): TranslationFn<Shared> => t`, and costs one comparison
 * of the two catalogs instead of one of every overload.
 */
export interface TranslationFn<
  // `out` declares what TypeScript cannot check: its check of the annotation (TS2636) compares
  // the members with the catalog as a type parameter, where the params and results of a key stay
  // unresolved conditional types, and overloads compare with their type parameters erased to `any`.
  // It holds for the catalogs it relates: a subtype of an `as const` catalog has the same message
  // literal, so the same params, at each of its keys. A block comment, so the declaration files
  // keep the directive (`pack:smoke` checks them with `skipLibCheck: false`).
  /** @ts-expect-error TS2636: `out` is not checkable here; see above. */
  out TCatalog,
  TSyntaxId extends string = "simple",
  TRich = never,
> {
  /**
   * Type-only, never set: makes the syntax part of assignability. Covariant, so a translator of one
   * syntax is not one of another (an ICU translator is not a simple one: its messages take other
   * params), and any translator is one of the syntax `string` (erased instances).
   */
  readonly [TRANSLATOR_SYNTAX]?: TSyntaxId;
  /**
   * Type-only, never set: makes the rich-text result type part of assignability, both ways, since
   * it is both what tag renderers return and what `t()` returns: a React translator (`ReactNode`)
   * is not a plain one (`never`), nor the reverse.
   */
  readonly [TRANSLATOR_RICH]?: (rich: TRich) => TRich;
  /**
   * Translate a serializable `msg()` descriptor. `TKey` defaults to `never` so a call this overload
   * cannot infer (a string key) does not compute the params of every message of the catalog.
   */
  <TKey extends LeafPaths<TCatalog> = never, P = undefined>(
    descriptor: MessageDescriptor<TKey, P> & {
      // `NoInfer`: `P` comes from the descriptor; inferring into this deferred type resolved its
      // constraint, the params of every message (~120k instantiations for 2,000 keys).
      readonly params?: NoInfer<DescriptorParams<KeyParams<TCatalog, TSyntaxId, TKey>, P>>;
    },
  ): RichResult<KeyParams<TCatalog, TSyntaxId, TKey>, P, TRich>;

  /**
   * Translate a dotted string key. Never throws; misses follow the `missing` option.
   *
   * Declared first as well as last: overload resolution stops at the first match, so a string key
   * (nearly every call) no longer tries the selector overload, whose params default is
   * instantiated per translator (~1,200 instantiations per namespace). TypeScript reports a call
   * that matches no overload against the last one, so the copy at the end keeps a mistyped key
   * reported against the key union. The descriptor overload comes first: it is cheap to refuse a
   * string, and a descriptor resolves without trying the string overload.
   */
  <
    TPath extends LeafPaths<TCatalog> | (keyof ExtraKeys<TCatalog, TSyntaxId> & string),
    P extends KeyParamsBound<TCatalog, TSyntaxId, TPath> = KeyParamsBound<
      TCatalog,
      TSyntaxId,
      TPath
    >,
  >(
    key: TPath,
    ...args: ExactParamsArgs<KeyParamsBound<TCatalog, TSyntaxId, TPath>, P>
  ): RichResult<KeyParamsBound<TCatalog, TSyntaxId, TPath>, P, TRich>;

  /**
   * Translate the message chosen by a selector, e.g. `t(($) => $.home.title)`. Selectors must be
   * pure: the key is computed once per selector function and cached.
   */
  <
    TPath extends string,
    TVal extends string,
    P extends InferSyntaxParams<TSyntaxId, TVal> = InferSyntaxParams<TSyntaxId, TVal>,
  >(
    selector: (root: SelectorNode<TCatalog>) => SelectorLeaf<TPath, TVal>,
    ...args: ExactParamsArgs<InferSyntaxParams<TSyntaxId, TVal>, P>
  ): RichResult<InferSyntaxParams<TSyntaxId, TVal>, P, TRich>;

  /**
   * Never matches: a string key called without the params its message needs ends here, as the
   * last overload that takes one argument (the string-key overload below then takes two), so its
   * error names the params, e.g. `'"home.greeting" & { readonly "typedintl: this message needs
   * params": { readonly name: string; }; }'`. Only failing calls reach it.
   */
  <TPath extends LeafPaths<TCatalog> | (keyof ExtraKeys<TCatalog, TSyntaxId> & string)>(
    // Inline, not an alias: the error then shows the property name, which reads as the message.
    key: TPath & {
      readonly "typedintl: this message needs params": KeyParamsBound<TCatalog, TSyntaxId, TPath>;
    },
  ): never;

  /** Translate a dotted string key. Never throws; misses follow the `missing` option. */
  <
    TPath extends LeafPaths<TCatalog> | (keyof ExtraKeys<TCatalog, TSyntaxId> & string),
    P extends KeyParamsBound<TCatalog, TSyntaxId, TPath> = KeyParamsBound<
      TCatalog,
      TSyntaxId,
      TPath
    >,
  >(
    key: TPath,
    ...args: ExactParamsArgs<KeyParamsBound<TCatalog, TSyntaxId, TPath>, P>
  ): RichResult<KeyParamsBound<TCatalog, TSyntaxId, TPath>, P, TRich>;

  /** Format every string of an array message; `[]` when missing. */
  list<
    TPath extends string,
    TVal extends readonly string[],
    P extends ListEntryParams<TVal, TSyntaxId> = ListEntryParams<TVal, TSyntaxId>,
  >(
    selector: (root: SelectorNode<TCatalog>) => SelectorLeaf<TPath, TVal>,
    ...args: ExactParamsArgs<ListEntryParams<TVal, TSyntaxId>, P>
  ): RichList<TVal, TSyntaxId, P>;

  list<
    TPath extends ListPaths<TCatalog>,
    P extends ListEntryParams<ListAt<TCatalog, TPath>, TSyntaxId> = ListEntryParams<
      ListAt<TCatalog, TPath>,
      TSyntaxId
    >,
  >(
    key: TPath,
    ...args: ExactParamsArgs<ListEntryParams<ListAt<TCatalog, TPath>, TSyntaxId>, P>
  ): RichList<ListAt<TCatalog, TPath>, TSyntaxId, P>;

  /**
   * Format every message of a flat object (`{}` when missing), or map an array of message objects
   * through a callback receiving one formatter per field.
   */
  map<
    TPath extends string,
    TMap extends Record<string | number, string>,
    P extends MapEntryParams<TMap, TSyntaxId> = MapEntryParams<TMap, TSyntaxId>,
  >(
    selector: (root: SelectorNode<TCatalog>) => SelectorBranch<TPath, TMap>,
    ...args: ExactParamsArgs<MapEntryParams<TMap, TSyntaxId>, P>
  ): RichMap<TMap, TSyntaxId, P>;

  map<TPath extends string, TArr extends readonly object[], TResult>(
    selector: (root: SelectorNode<TCatalog>) => SelectorLeaf<TPath, TArr>,
    cb: (item: MappedObjectItem<TArr, TSyntaxId>, index: number) => TResult,
  ): readonly TResult[];

  map<TPath extends ArrayMapPaths<TCatalog>, TResult>(
    key: TPath,
    cb: (
      item: MappedObjectItem<LookupPath<TCatalog, TPath> & readonly object[], TSyntaxId>,
      index: number,
    ) => TResult,
  ): readonly TResult[];

  map<
    TPath extends MapPaths<TCatalog>,
    P extends MapEntryParams<MapAt<TCatalog, TPath>, TSyntaxId> = MapEntryParams<
      MapAt<TCatalog, TPath>,
      TSyntaxId
    >,
  >(
    key: TPath,
    ...args: ExactParamsArgs<MapEntryParams<MapAt<TCatalog, TPath>, TSyntaxId>, P>
  ): RichMap<MapAt<TCatalog, TPath>, TSyntaxId, P>;

  /** Translate the entry of a flat object selected by `value` (e.g. an HTTP status). */
  match<
    TPath extends string,
    TMap extends Record<string | number, string>,
    TVal extends keyof TMap & (string | number),
    P extends MatchParams<TMap, TVal, TSyntaxId> = MatchParams<TMap, TVal, TSyntaxId>,
  >(
    selector: (root: SelectorNode<TCatalog>) => SelectorBranch<TPath, TMap>,
    value: TVal,
    ...args: ExactParamsArgs<MatchParams<TMap, TVal, TSyntaxId>, P>
  ): RichResult<MatchParams<TMap, TVal, TSyntaxId>, P, TRich>;

  match<
    TPath extends MapPaths<TCatalog>,
    TVal extends MatchKey<LookupPath<TCatalog, TPath>>,
    P extends MatchParams<LookupPath<TCatalog, TPath>, TVal, TSyntaxId> = MatchParams<
      LookupPath<TCatalog, TPath>,
      TVal,
      TSyntaxId
    >,
  >(
    key: TPath,
    value: TVal,
    ...args: ExactParamsArgs<MatchParams<LookupPath<TCatalog, TPath>, TVal, TSyntaxId>, P>
  ): RichResult<MatchParams<LookupPath<TCatalog, TPath>, TVal, TSyntaxId>, P, TRich>;

  /**
   * Return a translation function over a namespace's words (the default export of its
   * default-locale catalog module), optionally below `subtree`. Synchronous: a namespace that has
   * not loaded reports `not-loaded` misses and starts loading (see `loadNamespace(namespace)`).
   */
  scope<TWords>(namespace: Namespace<TWords>): TranslationFn<TWords, TSyntaxId, TRich>;
  scope<TWords, const TSubtree extends ScopePaths<TWords>>(
    namespace: Namespace<TWords>,
    subtree: TSubtree,
  ): TranslationFn<LookupPath<TWords, TSubtree>, TSyntaxId, TRich>;
  /** Return a translation function whose keys are relative to `namespace`. */
  scope<TScope extends ScopePaths<TCatalog>>(
    namespace: TScope,
  ): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId, TRich>;

  /**
   * Whether a string message exists at `key`, relative to this translator's namespace, in the active
   * locale or its fallback chain: `intl.has` for the joined key. Does not format and does not call
   * `onMissing`. Keys a syntax derives from plural forms exist too (i18next `item` for `item_one`).
   * `t()` keeps what it found per key (found, changed or missing) until a load changes a catalog,
   * and a nested key's walk is cached per catalog too, so a catalog object changed in place after
   * `createIntl` can make `has()` and `t()` differ in either direction.
   *
   * For a key that arrives at runtime (an error code, a server value) before `t(key)`: a `true`
   * answer narrows `key` to the namespace's keys it can be, so `t(key)` needs no cast, and requires
   * the params of every message it may name. A `false` answer narrows nothing: a key of the catalog
   * can still be missing from the active locale. A plain `string` narrows to every key of the
   * translator, whose params are not checked (that would parse every message): narrow by a prefix,
   * or scope the translator, to check them.
   *
   * @example
   * ```ts
   * const key = `reasons.${code}` as const;
   * return t.has(key) ? t(key) : t("reasons.unknown");
   * ```
   */
  has(key: KeyPaths<TCatalog, TSyntaxId>): boolean;
  /** A key that arrives at runtime: a `true` answer narrows it (see the first overload). */
  has<TKey extends string>(key: TKey): key is TKey & HasKey<TCatalog, TSyntaxId>;
}

/**
 * What `t.has` narrows a key to: the keys `t()` takes ({@link KeyPaths}). An `unknown` catalog is
 * the type every instance is assignable to (TypeScript erases an unconstrained catalog parameter
 * to it, as in `createElement(IntlProvider, { intl })`): its `t()` takes no key and its `has`
 * narrows to any string, so a typed instance's narrower answer still fits.
 */
type HasKey<TCatalog, TSyntaxId extends string> = unknown extends TCatalog
  ? string
  : KeyPaths<TCatalog, TSyntaxId>;

/** A message of a {@link Messages} view: `m.greeting({ name })` formats `t("greeting", { name })`. */
export type MessageFn<S extends string, TSyntaxId extends string = "simple", TRich = never> = <
  P extends InferSyntaxParams<TSyntaxId, S> = InferSyntaxParams<TSyntaxId, S>,
>(
  ...args: ExactParamsArgs<InferSyntaxParams<TSyntaxId, S>, P>
) => RichResult<InferSyntaxParams<TSyntaxId, S>, P, TRich>;

/** A flat string map of a {@link Messages} view, callable as `t.match`: `m.status(404)`. */
export type MatchFn<TMap, TSyntaxId extends string = "simple", TRich = never> = <
  TVal extends keyof TMap & (string | number),
  P extends MatchParams<TMap, TVal, TSyntaxId> = MatchParams<TMap, TVal, TSyntaxId>,
>(
  value: TVal,
  ...args: ExactParamsArgs<MatchParams<TMap, TVal, TSyntaxId>, P>
) => RichResult<MatchParams<TMap, TVal, TSyntaxId>, P, TRich>;

/**
 * Property-access view of a catalog, returned by `messagesOf(t)`. Each message is a function and
 * each flat string map is also callable as `t.match`. Arrays are left out (use `t.list` / `t.map`).
 * Types are resolved per property on first use instead of per call, so type-checking costs less
 * than `t("key")` on large catalogs.
 */
export type Messages<TCatalog, TSyntaxId extends string = "simple", TRich = never> = {
  readonly [
    K in keyof TCatalog & (string | number) as TCatalog[K] extends readonly unknown[] ? never : K
  ]: TCatalog[K] extends string
    ? MessageFn<TCatalog[K], TSyntaxId, TRich>
    : IsFlatStringMap<TCatalog[K]> extends true
      ? MatchFn<TCatalog[K], TSyntaxId, TRich> & Messages<TCatalog[K], TSyntaxId, TRich>
      : Messages<TCatalog[K], TSyntaxId, TRich>;
};

/** An isolated translation instance returned by `createIntl`. */
export interface IntlInstance<
  TCatalog,
  TLocale extends string,
  TSyntaxId extends string = "simple",
> {
  /** Typed translation function for the active locale. */
  readonly t: TranslationFn<TCatalog, TSyntaxId>;
  /**
   * Bound reader of the active locale; safe to pass around detached (e.g. `useSyncExternalStore`).
   *
   * @returns The active locale.
   */
  readonly getLocale: () => TLocale;
  /**
   * Switch the active locale, first loading the catalogs its fallback chain needs (the locale, its
   * BCP 47 parents and `fallbackLocale`, when lazy). A newer call wins over a slower older one.
   *
   * Not for per-request locales on a server: the instance is shared by every request in the
   * process, so one request's `setLocale` changes the locale the others see. There, use
   * `i18n.forLocale(locale)`, an instance per request, or `<IntlProvider locale>`.
   *
   * @param locale - Target locale.
   * @returns Resolves once the locale is active (or superseded).
   * @throws Rejects with `[typedintl] Unknown locale "<locale>"` when `locale` is not in `locales`
   * or has no catalog and no `load`; the active locale is unchanged. Rejects with the loader's
   * error when loading fails.
   */
  setLocale(this: void, locale: TLocale): Promise<void>;
  /**
   * Load a locale catalog, and the lazy catalogs of its fallback chain, without activating it.
   *
   * @param locale - Locale to load.
   * @returns Resolves when loaded. Concurrent calls share one request.
   * @throws Rejects with the loader's error; a later call retries.
   */
  preloadLocale(this: void, locale: TLocale): Promise<void>;
  /**
   * Load a namespace (dotted path, e.g. `"checkout.cart"`) and merge it into the catalog. The
   * locales of the fallback chain that do not hold the namespace yet load it too.
   *
   * @param namespace - Namespace passed to `load` and used as the merge path.
   * @param locale - Locale to load into.
   * @default locale The active locale
   * @returns Resolves when merged. Concurrent calls share one request.
   * @throws Rejects with the loader's error; a later call retries.
   */
  loadNamespace(this: void, namespace: string, locale?: TLocale): Promise<void>;
  /**
   * Load a namespace (the default export of its default-locale catalog module) in `locale` and the
   * locales of its fallback chain that need it, then return `t` over its words.
   *
   * @param namespace - The namespace.
   * @param locale - Locale to load into.
   * @default locale The active locale
   * @returns Resolves with the typed translator once loaded. Concurrent calls share one request.
   * @throws Rejects with the loader's error; a later call retries.
   */
  loadNamespace<TWords>(
    this: void,
    namespace: Namespace<TWords>,
    locale?: TLocale,
  ): Promise<TranslationFn<TWords, TSyntaxId>>;
  /**
   * Check whether a string message exists for `locale` or its fallback chain. Does not format and
   * does not call `onMissing`. Keys a syntax derives from a count exist too: with the i18next
   * syntax, `has("item")` is `true` when `item_one` / `item_other` exist (as `t("item", { count })`).
   *
   * @param key - Dotted key.
   * @param locale - Locale whose chain is searched.
   * @default locale The active locale
   * @returns `true` when some locale in the chain has a string at `key`.
   */
  readonly has: (key: string, locale?: string) => boolean;
  /**
   * Version counter for `useSyncExternalStore`: increases whenever anything visible to `t()`
   * changes (locale switch, catalog or namespace load).
   *
   * @returns The current version.
   */
  readonly getSnapshot: () => number;
  /**
   * Listen for changes; called with the active locale on every `getSnapshot()` increment. A bound
   * arrow function with a stable identity, so it can be passed unbound (e.g. to
   * `useSyncExternalStore(intl.subscribe, intl.getSnapshot)`).
   *
   * @param listener - Change callback.
   * @returns Unsubscribe function.
   */
  readonly subscribe: (listener: (locale: TLocale) => void) => () => void;
}

/**
 * An intl instance over catalog `TCatalog`, with the registered locale union and syntax by default:
 * the parameter type of code that takes any instance holding a catalog, such as a shared package's
 * helpers over the catalog it mounts. An instance over a wider catalog (the app's, holding the
 * package's at the same paths) is assignable to it; one with a different syntax is not.
 *
 * @example
 * ```ts
 * import type { IntlOf } from "@typedintl/core";
 * import type { billing } from "./catalog.js";
 *
 * export const invoiceTitle = (intl: IntlOf<{ billing: typeof billing }>, id: string) =>
 *   intl.t("billing.invoice", { id });
 * ```
 */
export type IntlOf<
  TCatalog,
  TLocale extends string = RegisteredLocale,
  TSyntaxId extends string = RegisteredSyntax,
> = IntlInstance<TCatalog, TLocale, TSyntaxId>;

/**
 * Opt-in registry that types the unbound React hooks (`useTranslations`, `T`, `useLocale`,
 * `useOnLocaleChange`), Next's `GetTranslationsFn`, `createErrorResolver` and `tiError` against
 * one app-wide intl instance. Leave it empty to keep the untyped defaults.
 *
 * `maxDepth` raises how many levels of nesting key, scope and selector types expand (default 8),
 * for catalogs keyed by deep folder paths. Set it no higher than the deepest key needs: every
 * declaration typed against a generic catalog expands to it.
 *
 * `syntax` names the message syntax (`"icu"`) when no single instance is registered, as in a
 * monorepo of several apps with one syntax: helpers that read params from messages (`formErrors`,
 * `useTranslations<Catalog>`) then default to it instead of `"simple"`.
 *
 * @example
 * ```ts
 * export const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });
 *
 * declare module "@typedintl/core" {
 *   interface Register {
 *     intl: typeof intl;
 *     maxDepth: 16; // optional: catalogs deeper than 8 levels
 *   }
 * }
 *
 * // Several apps, one syntax, no app-wide instance:
 * declare module "@typedintl/core" {
 *   interface Register {
 *     syntax: "icu";
 *   }
 * }
 * ```
 */
export interface Register {}

/** Catalog, locale and syntax of `Register["intl"]`; `never` when nothing is registered. */
type RegisteredParts = Register extends {
  readonly intl: IntlInstance<
    infer TCatalog,
    infer TLocale extends string,
    infer TSyntaxId extends string
  >;
}
  ? { readonly catalog: TCatalog; readonly locale: TLocale; readonly syntax: TSyntaxId }
  : never;

/** Catalog of the registered intl instance, or `TFallback` when {@link Register} is empty. */
export type RegisteredCatalog<TFallback = CatalogObject> = [RegisteredParts] extends [never]
  ? TFallback
  : RegisteredParts["catalog"];

/** Locale union of the registered intl instance, or `string` when {@link Register} is empty. */
export type RegisteredLocale = [RegisteredParts] extends [never]
  ? string
  : RegisteredParts["locale"];

/**
 * Syntax id of every catalog: `Register["syntax"]`, else the registered intl instance's, else
 * `"simple"`.
 */
export type RegisteredSyntax = Register extends { readonly syntax: infer TSyntaxId extends string }
  ? TSyntaxId
  : [RegisteredParts] extends [never]
    ? "simple"
    : RegisteredParts["syntax"];
