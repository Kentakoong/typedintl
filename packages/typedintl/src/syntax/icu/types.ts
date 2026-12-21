// `TagRenderers` comes from the root entry on purpose: the `declare module` augmentation at the end
// of this file only applies in a program that has loaded the root, and this import makes the
// published chunk load it, so an app importing only `/syntax/icu` still gets typed params.
import type { TagRenderers } from "@typedintl/core";
import type { Prettify } from "../../core/types.js";

type WS = " " | "\t" | "\n" | "\r";

type TrimLeft<S extends string> = S extends `${WS}${infer R}` ? TrimLeft<R> : S;
type TrimRight<S extends string> = S extends `${infer L}${WS}` ? TrimRight<L> : S;
type Trim<S extends string> = TrimLeft<TrimRight<S>>;

type QuoteTrigger = "{" | "}" | "<" | ">";

/**
 * Param key emitted when a message exceeds the type-level parser's limits. The key is required, so
 * calls fail to type-check instead of silently accepting any params.
 */
type TooComplexKey = "[typedintl] message too complex";
/** Param key emitted for argument types the runtime cannot format (spellout, duration, …). */
type UnsupportedKey = "[typedintl] unsupported ICU argument type";
/** Param key emitted for a select/plural/selectordinal without the `other` case ICU requires. */
type MissingOtherKey = "[typedintl] select/plural needs an `other` case";
type TooComplex<Reason extends string> = [TooComplexKey, Reason];
/** Returned by `ParseCases` when a select/plural has more cases than it expands. */
type TooManyCases = "too many cases";
/** Matches any string while keeping literal suggestions (`Keys | (string & {})`). */
type AnyString = string & Record<never, never>;

type ConsumeQuoted<S extends string, Depth extends 1[] = []> = Depth["length"] extends 40
  ? ""
  : S extends `${string}'${infer After}`
    ? After extends `'${infer Rest}`
      ? ConsumeQuoted<Rest, [...Depth, 1]>
      : After
    : "";

type StripQuoted<
  S extends string,
  Acc extends string = "",
  Depth extends 1[] = [],
> = Depth["length"] extends 40
  ? `${Acc}${S}`
  : S extends `${infer Before}'${infer After}`
    ? After extends `'${infer Rest}`
      ? StripQuoted<Rest, `${Acc}${Before}`, [...Depth, 1]>
      : After extends `${QuoteTrigger}${string}`
        ? StripQuoted<ConsumeQuoted<After>, `${Acc}${Before}`, [...Depth, 1]>
        : StripQuoted<After, `${Acc}${Before}'`, [...Depth, 1]>
    : `${Acc}${S}`;

type IsValidTagName<T extends string> = T extends ""
  ? false
  : T extends
        | `${string}${WS}${string}`
        | `${string}<${string}`
        | `${string}>${string}`
        | `${string}/${string}`
    ? false
    : T extends `${"0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"}${string}`
      ? false
      : true;

type ExtractTagsChunked<
  S extends string,
  Acc extends string = never,
  Depth extends 1[] = [],
> = Depth["length"] extends 64
  ? Acc
  : S extends `${string}<${infer AfterLt}`
    ? AfterLt extends `${infer Tag}>${infer Rest}`
      ? Tag extends `${infer Name}/`
        ? IsValidTagName<TrimRight<Name>> extends true
          ? ExtractTagsChunked<Rest, Acc | TrimRight<Name>, [...Depth, 1]>
          : ExtractTagsChunked<AfterLt, Acc, [...Depth, 1]>
        : IsValidTagName<Tag> extends true
          ? Rest extends `${infer Inner}</${Tag}>${string}`
            ? ExtractTagsChunked<
                Rest,
                | Acc
                | (Inner extends `${string}</${string}` | `${string}/>${string}`
                    ? `<${Tag}>`
                    : Tag),
                [...Depth, 1]
              >
            : ExtractTagsChunked<Rest, Acc, [...Depth, 1]>
          : ExtractTagsChunked<AfterLt, Acc, [...Depth, 1]>
      : Acc
    : Acc;

/** Returned by `TakeBraceBlock` when a `{…}` block has more than 128 nested braces. */
type BlockTooLong = "block too long";

type TakeBraceBlock<
  S extends string,
  Acc extends string = "",
  Stack extends 1[] = [1],
  Guard extends 1[] = [],
> = Guard["length"] extends 128
  ? BlockTooLong
  : S extends `${infer BeforeOpen}{${infer AfterOpen}`
    ? BeforeOpen extends `${infer BeforeClose}}${infer AfterClose}`
      ? Stack extends [1]
        ? readonly [`${Acc}${BeforeClose}`, `${AfterClose}{${AfterOpen}`]
        : Stack extends [1, ...infer NextStack extends 1[]]
          ? TakeBraceBlock<
              `${AfterClose}{${AfterOpen}`,
              `${Acc}${BeforeClose}}`,
              NextStack,
              [...Guard, 1]
            >
          : readonly [Acc, ""]
      : TakeBraceBlock<AfterOpen, `${Acc}${BeforeOpen}{`, [1, ...Stack], [...Guard, 1]>
    : S extends `${infer BeforeClose}}${infer AfterClose}`
      ? Stack extends [1]
        ? readonly [`${Acc}${BeforeClose}`, AfterClose]
        : Stack extends [1, ...infer NextStack extends 1[]]
          ? TakeBraceBlock<AfterClose, `${Acc}${BeforeClose}}`, NextStack, [...Guard, 1]>
          : readonly [Acc, ""]
      : readonly [`${Acc}${S}`, ""];

type ParseCases<
  S extends string,
  Keys extends string = never,
  Bodies extends readonly string[] = [],
  Guard extends 1[] = [],
> = Guard["length"] extends 40
  ? S extends `${string}{${string}`
    ? TooManyCases
    : readonly [Keys, Bodies]
  : S extends `${infer RawHeader}{${infer AfterOpen}`
    ? TakeBraceBlock<AfterOpen> extends readonly [
        infer Body extends string,
        infer Rest extends string,
      ]
      ? Trim<RawHeader> extends `offset:${string}${WS}${infer RealKey}`
        ? ParseCases<Rest, Keys | Trim<RealKey>, [...Bodies, Body], [...Guard, 1]>
        : ParseCases<Rest, Keys | Trim<RawHeader>, [...Bodies, Body], [...Guard, 1]>
      : TooManyCases
    : readonly [Keys, Bodies];

/** Select values: the case keys, or any string when an `other` case exists. */
type SelectValue<Keys extends string> = [Keys] extends [never]
  ? string
  : "other" extends Keys
    ? Keys | AnyString
    : Keys;

/** `Result` when the cases include `other`; otherwise a required `[typedintl] …` key naming the argument. */
type RequireOther<Keys extends string, Result, Name extends string> = "other" extends Keys
  ? Result
  : readonly [[MissingOtherKey, Name], []];

/**
 * Entry value of a plain `{name}` use: a brand no other entry can have. {@link MergeEntryValue}
 * leaves it out of the intersection of an argument's uses, so one that is also formatted keeps the
 * formatted type (`{n, plural, …} {n}` is a `number`), and one only ever printed plain is a `string`.
 */
interface PlainUse {
  readonly "[typedintl] plain argument": never;
}

type ParseArgBlock<Block extends string> = Block extends `${infer RawName},${infer AfterComma}`
  ? Trim<RawName> extends ""
    ? readonly [never, []]
    : TrimLeft<AfterComma> extends `${infer RawType},${infer Rest}`
      ? Trim<RawType> extends "number"
        ? readonly [[Trim<RawName>, number], []]
        : Trim<RawType> extends "date" | "time"
          ? readonly [[Trim<RawName>, Date | number], []]
          : Trim<RawType> extends "plural" | "selectordinal"
            ? ParseCases<Rest> extends readonly [
                infer PluralKeys extends string,
                infer Bodies extends readonly string[],
              ]
              ? RequireOther<PluralKeys, readonly [[Trim<RawName>, number], Bodies], Trim<RawName>>
              : readonly [TooComplex<"more than 40 plural cases">, []]
            : Trim<RawType> extends "select"
              ? ParseCases<Rest> extends readonly [
                  infer Keys extends string,
                  infer Bodies extends readonly string[],
                ]
                ? RequireOther<
                    Keys,
                    readonly [[Trim<RawName>, SelectValue<Keys>], Bodies],
                    Trim<RawName>
                  >
                : readonly [TooComplex<"more than 40 select cases">, []]
              : readonly [[UnsupportedKey, Trim<RawType>], []]
      : Trim<AfterComma> extends "number"
        ? readonly [[Trim<RawName>, number], []]
        : Trim<AfterComma> extends "date" | "time"
          ? readonly [[Trim<RawName>, Date | number], []]
          : readonly [[UnsupportedKey, Trim<AfterComma>], []]
  : Trim<Block> extends ""
    ? readonly [never, []]
    : readonly [[Trim<Block>, PlainUse], []];

type ScanQueue<
  Queue extends readonly string[],
  Entries = never,
  Tags extends string = never,
  Depth extends 1[] = [],
> = Depth["length"] extends 80
  ? readonly [Entries | TooComplex<"more than 80 arguments and branches">, Tags]
  : Queue extends readonly [infer Head extends string, ...infer Tail extends readonly string[]]
    ? Head extends `${string}{${infer AfterOpen}`
      ? TakeBraceBlock<AfterOpen> extends readonly [
          infer Block extends string,
          infer Rest extends string,
        ]
        ? ParseArgBlock<Block> extends readonly [
            infer Entry,
            infer SubBodies extends readonly string[],
          ]
          ? ScanQueue<
              [...SubBodies, Rest, ...Tail],
              Entries | Entry,
              Tags | ExtractTagsChunked<Head>,
              [...Depth, 1]
            >
          : ScanQueue<[Rest, ...Tail], Entries, Tags | ExtractTagsChunked<Head>, [...Depth, 1]>
        : ScanQueue<
            Tail,
            Entries | TooComplex<"argument block nests more than 128 braces">,
            Tags | ExtractTagsChunked<Head>,
            [...Depth, 1]
          >
      : ScanQueue<Tail, Entries, Tags | ExtractTagsChunked<Head>, [...Depth, 1]>
    : readonly [Entries, Tags];

/** The formatted uses of argument `K`, each as a function of its value; plain uses are left out. */
type FormattedUses<Entries, K extends string> = Entries extends readonly [K, infer V]
  ? [V] extends [PlainUse]
    ? never
    : (value: V) => void
  : never;

/**
 * Intersects every type an argument is formatted with (contravariant inference over a union of
 * functions): `{x, number} {x}` gives `number`, `{n, plural…} {n, select…}` gives `never`. An
 * argument with plain uses only ({@link PlainUse}) gives `string`.
 */
type MergeEntryValue<Entries, K extends string> = [FormattedUses<Entries, K>] extends [never]
  ? string
  : [FormattedUses<Entries, K>] extends [(value: infer R) => void]
    ? R
    : never;

type BuildICUParams<Entries, Tags extends string> = [Entries] extends [never]
  ? [Tags] extends [never]
    ? // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty parameter map requires keyof = never for HasRequiredParams.
      Record<never, never>
    : TagRenderers<Tags>
  : Prettify<
      {
        readonly [
          K in Entries extends readonly [infer N extends string, unknown] ? N : never
        ]: MergeEntryValue<Entries, K>;
      } & ([Tags] extends [never] ? unknown : TagRenderers<Tags>)
    >;

/** Characters that end a plain `{name}` argument: anything else goes through the full scan. */
type SimpleArgStop = "{" | "}" | "<" | "'" | "," | WS;

/**
 * Names of the arguments of a message whose only syntax is `{name}` (no format, select, plural,
 * tag, quote or padding), else `false`. Such messages are about half of those with params; their
 * params (a `string` each) are read without the full scan, at about a quarter of its cost.
 */
type SimpleArgNames<
  S extends string,
  Acc extends string = never,
  Depth extends 1[] = [],
> = Depth["length"] extends 40
  ? false
  : S extends `${infer Before}{${infer Name}}${infer Rest}`
    ? Before extends `${string}}${string}`
      ? false
      : Name extends "" | `${string}${SimpleArgStop}${string}`
        ? false
        : SimpleArgNames<Rest, Acc | Name, [...Depth, 1]>
    : S extends `${string}${"{" | "}"}${string}`
      ? false
      : Acc;

/** {@link SimpleArgNames}, skipped at once for messages with a tag, a quote or a formatted argument. */
type SimpleArgs<S extends string> = S extends
  | `${string}{${string},${string}`
  | `${string}${"<" | "'"}${string}`
  ? false
  : SimpleArgNames<S>;

/**
 * Params of an ICU message: `number` for number/plural/selectordinal, `Date | number` for
 * date/time, select keys (plus any string when `other` exists), `string` for an argument only ever
 * printed plain (`{name}`: a number goes through `{n, number}`, so it is formatted for the
 * locale), and renderers for tags. Unsupported argument types and messages beyond the parser's
 * limits produce a required `[typedintl] …` key so calls fail to type-check.
 */
export type ParseICUParams<S extends string> = string extends S
  ? { readonly [key: string]: unknown }
  : S extends `${string}${"{" | "<"}${string}`
    ? SimpleArgs<S> extends infer Names extends string
      ? { readonly [K in Names]: string }
      : ScanQueue<[StripQuoted<S>]> extends readonly [infer Entries, infer Tags extends string]
        ? BuildICUParams<Entries, Tags>
        : { readonly [key: string]: unknown }
    : // Plain text (no argument or tag can start without `{` or `<`): skip the scan.
      // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty parameter map requires keyof = never for HasRequiredParams.
      Record<never, never>;

declare module "@typedintl/core" {
  interface SyntaxParamMap<S extends string> {
    icu: ParseICUParams<S>;
  }
}
