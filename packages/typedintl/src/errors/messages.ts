import type {
  InferSyntaxParams,
  IntlInstance,
  LookupPath,
  RegisteredSyntax,
  SyntaxId,
} from "../core/types.js";
import type { TransportCodes } from "./registry/transport.js";
import type {
  CodeOf,
  ContextDefsOf,
  ContextNameOf,
  ErrorRegistry,
  MessageArg,
  ParamDefsOf,
  RegistryLike,
} from "./registry/types.js";
import type { ExpectedPlaceholderKeys } from "./types.js";

/** Messages of one code: `message` plus param-free `title` and `action`. */
export interface ErrorMessageEntry {
  /** Message rendered for known problems, and for degraded ones its missing params do not change. */
  readonly message: string;
  /** Param-free title (also rendered for degraded problems). */
  readonly title?: string;
  /** Param-free call to action. */
  readonly action?: string;
}

/** Base shape of an errors catalog section. */
export type ErrorCatalogBase = { readonly [key: string]: unknown };

type Prefix = "[typedintl] errors.";

/**
 * What a registry param may be for `{TKey}` of `TMessage`: its call type, and for an argument only
 * printed plain (a `string` to a call of `t`) a number too. A call can format its own number or
 * write `{n, number}`; a registry param arrives as its declared type, and a syntax without number
 * formats has only `{n}` to print one with, so `{n}` takes a number param, as in `typedintl check`.
 */
type IcuValue<TSyntax extends string, TMessage extends string, TKey extends string> =
  InferSyntaxParams<TSyntax, TMessage> extends infer TParams
    ? TKey extends keyof TParams
      ? PrintedValue<TParams[TKey]>
      : never
    : never;

/** `TValue`, with `number` added when it is the `string` of a plain argument (a select has cases). */
type PrintedValue<TValue> = [string] extends [TValue]
  ? [TValue] extends [string]
    ? [CaseNames<TValue>] extends [never]
      ? TValue | number
      : TValue
    : TValue
  : TValue;

/** Readable explanation of a type mismatch between a placeholder and its param type. */
type TypeIssue<TCode extends string, TKey extends string, TDef> = TDef extends {
  readonly type: infer TType extends string;
}
  ? TType extends "integer" | "number"
    ? `${Prefix}${TCode}.message uses {${TKey}} as text but ${TType} params are numbers: write {${TKey}}, {${TKey}, number} or a plural`
    : TType extends "string"
      ? `${Prefix}${TCode}.message uses {${TKey}} as a number but string params are text: write {${TKey}} or a select`
      : TType extends "boolean"
        ? `${Prefix}${TCode}.message uses {${TKey}} but boolean params arrive as "true" | "false": write {${TKey}, select, true {…} false {…} other {…}}`
        : TType extends "enum"
          ? `${Prefix}${TCode}.message uses {${TKey}} as a number or date but enum params are text: write {${TKey}} (its label) or a select over its values`
          : `${Prefix}${TCode}.message uses {${TKey}} as a number or date but ${TType} params are pre-formatted strings: write {${TKey}}`
  : never;

/**
 * Marks enum `TName` as printed by a message. It travels in the code issue union, so the one pass
 * over every placeholder also tells which enums need labels, and is taken out before reporting.
 */
type PrintedMark<TName extends string> = `#printed ${TName}`;

type Space = " " | "\t" | "\n" | "\r";

type Trimmed<TText extends string> = TText extends `${Space}${infer TRest}`
  ? Trimmed<TRest>
  : TText extends `${infer TRest}${Space}`
    ? Trimmed<TRest>
    : TText;

/** `true` when `TMessage` has a plain `{TKey}`, spaced inside its braces or not. */
type PrintsPlain<
  TMessage extends string,
  TKey extends string,
> = TMessage extends `${string}{${infer TAfter}`
  ? TAfter extends `${infer TInner}}${string}`
    ? Trimmed<TInner> extends TKey
      ? true
      : PrintsPlain<TAfter, TKey>
    : false
  : false;

/**
 * The issue of a boolean param (definition `TDef`) that message `TMessage` (at catalog path
 * `TWhere`) prints as `{TKey}`: it shows "true" or "false". ICU only, as in `typedintl check`: a
 * syntax without select has no other way to use one.
 */
type PrintedBooleanIssue<
  TWhere extends string,
  TKey extends string,
  TDef,
  TMessage extends string,
  TSyntax extends string,
> = [TSyntax] extends ["icu"]
  ? TDef extends { readonly optional: true }
    ? never
    : TDef extends { readonly type: "boolean" }
      ? PrintsPlain<TMessage, TKey> extends true
        ? `${Prefix}${TWhere} uses {${TKey}} but boolean params arrive as "true" | "false": write {${TKey}, select, true {…} false {…} other {…}}`
        : never
      : never
  : never;

/** The case names of a `select`'s ICU value type (`"a" | "b" | AnyString`: `"a" | "b"`). */
type CaseNames<TValue> = TValue extends string ? (string extends TValue ? never : TValue) : never;

/** The values of enum `TName` in registry enums `TEnums`. */
type EnumValues<TEnums, TName extends string> = TEnums extends {
  readonly [TEnum in TName]: readonly (infer TValue)[];
}
  ? TValue
  : never;

/**
 * One issue per case of a select over `{TKey}` (in `TWhere`, a catalog path) that is not one of
 * `TAllowed` or `other`; `TWhich` names what the cases may be.
 */
type CaseIssue<
  TWhere extends string,
  TKey extends string,
  TValue,
  TAllowed,
  TWhich extends string,
> =
  Exclude<CaseNames<TValue>, "other" | TAllowed> extends infer TCase extends string
    ? TCase extends unknown
      ? `${Prefix}${TWhere} selects on {${TKey}} with case "${TCase}", which is not ${TWhich}`
      : never
    : never;

/**
 * For an enum param a message (at catalog path `TWhere`) prints, or a list of enums, the mark of
 * its enum; for a select over an enum or a boolean, an issue per case that is not one of its
 * values, and for an enum it both prints (its label) and selects on (its wire value), also that
 * issue. A `select` alone takes no number (`TValue`, its ICU value type); a plain `{key}` does, and
 * a number or date format (`plural`, `selectordinal`, `number`, `date`) takes nothing else: on an
 * enum or a boolean that is a type issue (a code's message reports it before, in `ParamIssue`).
 */
type EnumIssue<
  TWhere extends string,
  TKey extends string,
  TDef,
  TValue,
  TMessage extends string,
  TEnums,
> = TDef extends { readonly type: "enum"; readonly enum: infer TName extends string }
  ? string extends TValue
    ? number extends TValue
      ? PrintedMark<TName>
      : | CaseIssue<TWhere, TKey, TValue, EnumValues<TEnums, TName>, `a value of enum "${TName}"`>
        | (PrintsPlain<TMessage, TKey> extends true
            ? | PrintedMark<TName>
              | `${Prefix}${TWhere} both prints {${TKey}} and selects on it: a select on an enum param sees its wire value and printing it shows its label, so do one`
            : never)
    : | PrintedMark<TName>
      | `${Prefix}${TWhere} uses {${TKey}} as a number or date but enum params are text: write {${TKey}} (its label) or a select over its values`
  : TDef extends { readonly type: "boolean" }
    ? string extends TValue
      ? CaseIssue<TWhere, TKey, TValue, "true" | "false", "true, false or other">
      : `${Prefix}${TWhere} uses {${TKey}} but boolean params arrive as "true" | "false": write {${TKey}, select, true {…} false {…} other {…}}`
    : TDef extends { readonly type: "list"; readonly of: infer TOf }
      ? PrintedMark<LabelledEnum<TOf>>
      : never;

/** The issue of `{TKey}` with param definition `TDef` and ICU value type `TValue`, if any. */
type ParamIssue<
  TCode extends string,
  TKey extends string,
  TDef,
  TValue,
  TMessage extends string,
  TEnums,
> = TDef extends { readonly optional: true }
  ? `${Prefix}${TCode}.message uses {${TKey}}: optional params cannot appear in messages`
  : [MessageArg<TDef>] extends [TValue]
    ? EnumIssue<`${TCode}.message`, TKey, TDef, TValue, TMessage, TEnums>
    : TypeIssue<TCode, TKey, TDef>;

/** The `{xCount}` a list param `x` gives messages: an integer, optional when the list is. */
type CountDef<TList> = TList extends { readonly optional: true }
  ? { readonly type: "integer"; readonly optional: true }
  : { readonly type: "integer" };

type ArgIssue<
  TCode extends string,
  TKey extends string,
  TParams,
  TValue,
  TContext,
  TMessage extends string,
  TEnums,
> = TKey extends keyof TParams
  ? ParamIssue<TCode, TKey, TParams[TKey], TValue, TMessage, TEnums>
  : TKey extends keyof TContext
    ? [MessageArg<TContext[TKey]>] extends [TValue]
      ? EnumIssue<`${TCode}.message`, TKey, TContext[TKey], TValue, TMessage, TEnums>
      : TypeIssue<TCode, TKey, TContext[TKey]>
    : TKey extends `${infer TList extends keyof TParams & string}Count`
      ? TParams[TList] extends { readonly type: "list" }
        ? ParamIssue<TCode, TKey, CountDef<TParams[TList]>, TValue, TMessage, TEnums>
        : `${Prefix}${TCode}.message uses {${TKey}}, which is not a param of ${TCode}`
      : `${Prefix}${TCode}.message uses {${TKey}}, which is not a param of ${TCode}`;

type PlaceholderIssues<
  TRegistry extends RegistryLike,
  TCode extends CodeOf<TRegistry>,
  TMessage extends string,
  TSyntax extends string,
> = {
  [TKey in ExpectedPlaceholderKeys<TMessage, TSyntax>]:
    | ArgIssue<
        TCode,
        TKey,
        ParamDefsOf<TRegistry, TCode>,
        IcuValue<TSyntax, TMessage, TKey>,
        ContextDefsOf<TRegistry>,
        TMessage,
        TRegistry["enums"]
      >
    | PrintedBooleanIssue<
        `${TCode}.message`,
        TKey,
        TKey extends keyof ParamDefsOf<TRegistry, TCode>
          ? ParamDefsOf<TRegistry, TCode>[TKey]
          : TKey extends keyof ContextDefsOf<TRegistry>
            ? ContextDefsOf<TRegistry>[TKey]
            : never,
        TMessage,
        TSyntax
      >;
}[ExpectedPlaceholderKeys<TMessage, TSyntax>];

type MessageIssues<
  TRegistry extends RegistryLike,
  TCode extends CodeOf<TRegistry>,
  TCatalog,
  TSyntax extends string,
  TPart extends boolean = false,
> =
  LookupPath<TCatalog, `${TCode}.message`> extends infer TMessage
    ? [TMessage] extends [never]
      ? TCode extends keyof TransportCodes
        ? never
        : TPart extends true
          ? never
          : `${Prefix}${TCode}.message is missing (code ${TCode})`
      : TMessage extends string
        ? PlaceholderIssues<TRegistry, TCode, TMessage, TSyntax>
        : `${Prefix}${TCode}.message must be a string`
    : never;

/**
 * The issues of message `TMessage` (at catalog path `TPath`) that uses only context params (and
 * `{id}`): a boolean or enum one formatted as a number or date (`{flag, selectordinal, …}`), a
 * select case it cannot take, a context enum both printed and selected on. Printed enums (their
 * labels) are collected apart. Each needs a formatted argument (`{x, …}`), so a message without one
 * costs next to nothing. A boolean one printed as `{flag}` is an issue too (ICU only).
 */
type ContextUseIssues<
  TRegistry extends RegistryLike,
  TPath extends string,
  TMessage extends string,
  TSyntax extends string,
> =
  | (TMessage extends `${string}{${string},${string}}${string}`
      ? ContextSelectIssues<TRegistry, TPath, TMessage, TSyntax>
      : never)
  | ContextPrintedBooleans<ContextDefsOf<TRegistry>, TPath, TMessage, TSyntax>;

/** The boolean context params message `TMessage` (at `TPath`) prints as `{flag}` (ICU only). */
type ContextPrintedBooleans<
  TContext,
  TPath extends string,
  TMessage extends string,
  TSyntax extends string,
> = [TSyntax] extends ["icu"]
  ? {
      [
        TKey in ExpectedPlaceholderKeys<TMessage, TSyntax> & keyof TContext & string
      ]: PrintedBooleanIssue<TPath, TKey, TContext[TKey], TMessage, TSyntax>;
    }[ExpectedPlaceholderKeys<TMessage, TSyntax> & keyof TContext & string]
  : never;

type ContextSelectIssues<
  TRegistry extends RegistryLike,
  TPath extends string,
  TMessage extends string,
  TSyntax extends string,
> = Exclude<
  {
    [TKey in ExpectedPlaceholderKeys<TMessage, TSyntax>]: EnumIssue<
      TPath,
      TKey,
      ContextDefsOf<TRegistry>[TKey],
      IcuValue<TSyntax, TMessage, TKey>,
      TMessage,
      TRegistry["enums"]
    >;
  }[ExpectedPlaceholderKeys<TMessage, TSyntax>],
  PrintedMark<string>
>;

/** A title or action that uses a code param, or a context param as its type does not allow. */
type ParamFreeIssue<
  TRegistry extends RegistryLike,
  TCode extends string,
  TCatalog,
  TPart extends string,
  TSyntax extends string,
> =
  LookupPath<TCatalog, `${TCode}.${TPart}`> extends infer TMessage
    ? [TMessage] extends [never]
      ? never
      : TMessage extends string
        ? [ExpectedPlaceholderKeys<TMessage, TSyntax>] extends [never]
          ? never
          : [
                Exclude<ExpectedPlaceholderKeys<TMessage, TSyntax>, ContextNameOf<TRegistry>>,
              ] extends [never]
            ? ContextUseIssues<TRegistry, `${TCode}.${TPart}`, TMessage, TSyntax>
            : `${Prefix}${TCode}.${TPart} must be param-free (it also renders degraded problems)`
        : never
    : never;

type CodeIssues<
  TRegistry extends RegistryLike,
  TCatalog,
  TSyntax extends string,
  TPart extends boolean = false,
> = {
  [TCode in CodeOf<TRegistry>]:
    | MessageIssues<TRegistry, TCode, TCatalog, TSyntax, TPart>
    | ParamFreeIssue<TRegistry, TCode, TCatalog, "title", TSyntax>
    | ParamFreeIssue<TRegistry, TCode, TCatalog, "action", TSyntax>;
}[CodeOf<TRegistry>];

/**
 * The enum whose labels printing a param of definition `TDef` shows: an enum param's or a list of
 * enums'. (A list of objects prints its first field, which the types cannot tell: `typedintl
 * check` covers it.)
 */
type LabelledEnum<TDef> = TDef extends {
  readonly type: "enum";
  readonly enum: infer TName extends string;
}
  ? TName
  : TDef extends { readonly type: "list"; readonly of: infer TOf }
    ? LabelledEnum<TOf>
    : never;

/** Enums the marks in `TIssues` name. */
type MarkedEnums<TIssues> = TIssues extends PrintedMark<infer TName> ? TName : never;

/** `true` when a registry has an enum (or list of enums) context param. */
type HasContextEnum<TRegistry extends RegistryLike> = [
  {
    [TKey in keyof ContextDefsOf<TRegistry>]: LabelledEnum<ContextDefsOf<TRegistry>[TKey]>;
  }[keyof ContextDefsOf<TRegistry>],
] extends [never]
  ? false
  : true;

/** Marks of the context enums a title, action, generic or support message prints. */
type ContextMarks<TRegistry extends RegistryLike, TCatalog, TSyntax extends string> =
  | LookupPath<TCatalog, `${CodeOf<TRegistry>}.${"title" | "action"}`>
  | LookupPath<
      TCatalog,
      `generic.${GenericKeyOf<TCatalog>}.${GenericPart}` | "support"
    > extends infer TMessage
  ? TMessage extends string
    ? {
        [
          TKey in ExpectedPlaceholderKeys<TMessage, TSyntax> & keyof ContextDefsOf<TRegistry>
        ]: EnumIssue<
          "",
          TKey,
          ContextDefsOf<TRegistry>[TKey],
          IcuValue<TSyntax, TMessage, TKey>,
          TMessage,
          TRegistry["enums"]
        >;
      }[ExpectedPlaceholderKeys<TMessage, TSyntax> & keyof ContextDefsOf<TRegistry>]
    : never
  : never;

/**
 * Missing labels of the enums `TLabelled`: those some message of catalog section `TCatalog` prints
 * as text (the marks of its code issues, plus context enums a title, action or generic message
 * prints). An enum a message only selects on reaches it as its wire value and needs none.
 */
type EnumIssues<
  TRegistry extends RegistryLike,
  TCatalog,
  TSyntax extends string,
  TCodeIssues,
  TLabelled = MarkedEnums<
    | TCodeIssues
    | (HasContextEnum<TRegistry> extends true ? ContextMarks<TRegistry, TCatalog, TSyntax> : never)
  >,
> = {
  [
    TEnum in keyof TRegistry["enums"] & TLabelled & string
  ]: TRegistry["enums"][TEnum][number] extends infer TValue extends string
    ? TValue extends unknown
      ? [LookupPath<TCatalog, `enums.${TEnum}.${TValue}`>] extends [never]
        ? `${Prefix}enums.${TEnum}.${TValue} label is missing`
        : never
      : never
    : never;
}[keyof TRegistry["enums"] & TLabelled & string];

type SectionIssue<TCatalog, TKey extends string> = TKey extends unknown
  ? [LookupPath<TCatalog, TKey>] extends [never]
    ? `${Prefix}${TKey} is missing`
    : LookupPath<TCatalog, TKey> extends string
      ? never
      : `${Prefix}${TKey} must be a string`
  : never;

/** A support text that uses a param other than `{id}` and context params, or one of those badly. */
type SupportIssue<TRegistry extends RegistryLike, TCatalog, TSyntax extends string> =
  LookupPath<TCatalog, "support"> extends infer TMessage extends string
    ? [
        Exclude<ExpectedPlaceholderKeys<TMessage, TSyntax>, "id" | ContextNameOf<TRegistry>>,
      ] extends [never]
      ? ContextUseIssues<TRegistry, "support", TMessage, TSyntax>
      : `${Prefix}support may only use {id}`
    : never;

type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** The status classes of the generic copy, which every catalog has. */
type GenericClass = "client" | "server" | "network";

/**
 * Keys of the generic copy: the status classes and any 4xx or 5xx status (`generic.404`), tried
 * first for a problem of that status.
 */
type GenericKey = GenericClass | `${4 | 5}${Digit}${Digit}`;

type GenericPart = "message" | "title";

/** The generic keys catalog section `TCatalog` has. */
type GenericKeyOf<TCatalog> = TCatalog extends { readonly generic: infer TGeneric }
  ? `${keyof TGeneric & (string | number)}` & GenericKey
  : never;

/**
 * A generic message or title that uses a param other than the registry's context params, or
 * selects on a boolean or enum context param with a case it cannot take.
 */
type GenericIssue<
  TRegistry extends RegistryLike,
  TCatalog,
  TPath extends string,
  TSyntax extends string,
> = TPath extends unknown
  ? LookupPath<TCatalog, TPath> extends infer TMessage extends string
    ? [Exclude<ExpectedPlaceholderKeys<TMessage, TSyntax>, ContextNameOf<TRegistry>>] extends [
        never,
      ]
      ? ContextUseIssues<TRegistry, TPath, TMessage, TSyntax>
      : `${Prefix}${TPath} may only use context params (it stands in for any problem)`
    : never
  : never;

/** Issues of the generic copy and support text a catalog section (or part of one) has. */
type SharedIssues<TRegistry extends RegistryLike, TCatalog, TSyntax extends string> =
  | GenericIssue<TRegistry, TCatalog, `generic.${GenericKeyOf<TCatalog>}.${GenericPart}`, TSyntax>
  | SupportIssue<TRegistry, TCatalog, TSyntax>;

type SectionIssues<TRegistry extends RegistryLike, TCatalog, TSyntax extends string> =
  | SectionIssue<TCatalog, `generic.${GenericClass}.message`>
  | SectionIssue<TCatalog, "support">
  | SharedIssues<TRegistry, TCatalog, TSyntax>;

/** Every problem of catalog section `TCatalog` against registry `TRegistry` under syntax `TSyntax`, as a union of messages. */
export type ErrorCatalogIssues<
  TRegistry extends RegistryLike,
  TCatalog,
  TSyntax extends string = RegisteredSyntax,
> =
  CodeIssues<TRegistry, TCatalog, TSyntax> extends infer TCodeIssues extends string
    ? | Exclude<TCodeIssues, PrintedMark<string>>
      | EnumIssues<TRegistry, TCatalog, TSyntax, TCodeIssues>
      | SectionIssues<TRegistry, TCatalog, TSyntax>
    : never;

/**
 * Dotted paths of the leaves of `TCatalog`, e.g. `"auth.email_taken.message"`, built from the leaves
 * up (no prefix carried down, so a string leaf instantiates nothing).
 */
type LeafPaths<TCatalog> = {
  [TKey in keyof TCatalog & (string | number)]: TCatalog[TKey] extends string
    ? `${TKey}`
    : TCatalog[TKey] extends object
      ? `${TKey}.${LeafPaths<TCatalog[TKey]>}`
      : `${TKey}`;
}[keyof TCatalog & (string | number)];

type EnumLabelPaths<TRegistry extends RegistryLike> = {
  [TEnum in keyof TRegistry["enums"] & string]: `enums.${TEnum}.${
    | TRegistry["enums"][TEnum][number]
    | "_other"}`;
}[keyof TRegistry["enums"] & string];

/** Every key an errors catalog section may have; `fields.*` is free for field labels. */
type ContractPaths<TRegistry extends RegistryLike> =
  | `${CodeOf<TRegistry>}.${keyof ErrorMessageEntry}`
  | EnumLabelPaths<TRegistry>
  | `generic.${GenericKey}.${GenericPart}`
  | "support"
  | `fields.${string}`;

/**
 * Keys of catalog section `TCatalog` that registry `TRegistry` does not know: stale codes (removed
 * from the contract), misspelled codes or parts, enum values that do not exist.
 */
export type ExcessErrorKeys<TRegistry extends RegistryLike, TCatalog> = Exclude<
  LeafPaths<TCatalog>,
  ContractPaths<TRegistry>
>;

type ExcessIssues<TRegistry extends RegistryLike, TCatalog> =
  ExcessErrorKeys<TRegistry, TCatalog> extends infer TPath extends string
    ? TPath extends unknown
      ? `${Prefix}${TPath} is not in the contract (a stale or misspelled code, part or enum value)`
      : never
    : never;

/**
 * `unknown` when catalog section `TCatalog` is complete and placeholder-compatible with registry `TRegistry`;
 * otherwise an object requiring one `[typedintl] …` property per problem, so the type error
 * names each problem.
 */
export type CheckErrorCatalog<
  TRegistry extends RegistryLike,
  TCatalog,
  TSyntax extends string = RegisteredSyntax,
> = [ErrorCatalogIssues<TRegistry, TCatalog, TSyntax>] extends [never]
  ? unknown
  : { readonly [TKey in ErrorCatalogIssues<TRegistry, TCatalog, TSyntax>]: true };

/**
 * `unknown` when the typed catalog of intl instance `TIntl` has a complete `errors` section for
 * registry `TRegistry` (or when `TIntl` is not typed); otherwise the same `[typedintl] …` requirements as
 * {@link CheckErrorCatalog}.
 */
export type CatalogHasErrorMessages<
  TIntl,
  TRegistry extends RegistryLike,
  TNamespace extends string = "errors",
> =
  TIntl extends IntlInstance<infer TCode, string, infer TSyntax>
    ? LookupPath<TCode, TNamespace> extends infer TCatalog
      ? string extends keyof TCatalog
        ? unknown
        : [TCatalog] extends [never]
          ? unknown
          : CheckErrorCatalog<TRegistry, TCatalog, TSyntax>
      : unknown
    : unknown;

/**
 * {@link CheckErrorCatalog} plus {@link ExcessErrorKeys}: what `errorMessages` requires of every
 * locale's errors catalog.
 */
export type CheckErrorMessages<
  TRegistry extends RegistryLike,
  TCatalog,
  TSyntax extends string = RegisteredSyntax,
> = [ErrorCatalogIssues<TRegistry, TCatalog, TSyntax> | ExcessIssues<TRegistry, TCatalog>] extends [
  never,
]
  ? unknown
  : {
      readonly [
        TKey in ErrorCatalogIssues<TRegistry, TCatalog, TSyntax> | ExcessIssues<TRegistry, TCatalog>
      ]: true;
    };

/**
 * What `errorMessages(registry, syntax, { part: true })` requires of one part of an errors catalog
 * spread over several namespaces: the messages it has fit their params, titles and actions take
 * none (context params aside, used as their types allow), its generic copy uses only context
 * params, `support` uses only `{id}`, and no key is unknown to the registry.
 * Completeness is checked where the parts meet (`defineI18n({ errors })`, `typedintl check`).
 */
export type CheckErrorMessagePart<
  TRegistry extends RegistryLike,
  TCatalog,
  TSyntax extends string = RegisteredSyntax,
> = [
  | Exclude<CodeIssues<TRegistry, TCatalog, TSyntax, true>, PrintedMark<string>>
  | SharedIssues<TRegistry, TCatalog, TSyntax>
  | ExcessIssues<TRegistry, TCatalog>,
] extends [never]
  ? unknown
  : {
      readonly [
        TKey in
          | Exclude<CodeIssues<TRegistry, TCatalog, TSyntax, true>, PrintedMark<string>>
          | SharedIssues<TRegistry, TCatalog, TSyntax>
          | ExcessIssues<TRegistry, TCatalog>
      ]: true;
    };

/** Options for {@link errorMessages}. */
export interface ErrorMessagesOptions<TPart extends boolean = boolean> {
  /**
   * `true` for one part of an errors catalog spread over several namespaces
   * (`bindErrors(registry, { namespace: [errors, sharedErrors] })`): the part need not hold every
   * code, enum label or generic message, but what it holds is checked as usual.
   */
  readonly part?: TPart | undefined;
}

/** `unknown` for a loaded syntax id; otherwise a `[typedintl] …` requirement naming the fix. */
type LoadedSyntax<TSyntax extends string> = TSyntax extends SyntaxId
  ? unknown
  : {
      readonly [
        TKey in `[typedintl] syntax "${TSyntax}" is not loaded: import "@typedintl/core/syntax/${TSyntax}" or pass its adapter (e.g. icuSyntax)`
      ]: true;
    };

/**
 * Check one locale's errors catalog section against a registry, at definition time. Use it for
 * every locale, not only the default one: every code has a `message`; messages use only declared,
 * required params (and `{xCount}`, the length of a list param `x`) in a way their type allows
 * (money, dates and other formatted types must be plain `{x}`; an enum is printed `{x}` or
 * selected on, not both); `title` and `action` use no params but the registry's context params;
 * a select over an enum has only its values and `other` as cases; the labels of every enum a
 * message prints, `generic.{client,server,network}.message` and `support` exist; generic copy
 * (`generic.<class or status>.{message,title}`) uses only context params; and no key is unknown
 * to the registry (stale codes, typos). `fields.*` is free for field labels. Mistakes are
 * readable type errors naming the exact key. Transport-code messages are optional (they fall back
 * to `generic`).
 *
 * @param registry - Registry from `defineErrors`.
 * @param syntax - Message syntax adapter, or the id of a syntax whose module is imported (a
 *   string id of a syntax that is not loaded is a type error, since its placeholders could not be
 *   checked). Defaults to the registered syntax.
 * @param options - `part: true` for one namespace of messages spread over several: what it holds
 *   is checked, but not that it holds everything.
 * @returns An identity function that checks and returns the catalog section.
 * @example
 * ```ts
 * export const errors = errorMessages(apiErrors, "icu")({
 *   auth: { email_taken: { message: "{email} is already registered." } },
 *   generic: {
 *     client: { title: "Request not processed", message: "Check and try again." },
 *     server: { title: "Unexpected error", message: "Something went wrong." },
 *     network: { message: "You are offline." },
 *     404: { title: "Not found", message: "This item doesn't exist or was deleted." },
 *   },
 *   support: "Error ID: {id}",
 * });
 * ```
 */
export function errorMessages<
  TRegistry extends ErrorRegistry,
  TSyntax extends string = RegisteredSyntax,
  TPart extends boolean = false,
>(
  registry: TRegistry,
  syntax?: (TSyntax & LoadedSyntax<TSyntax>) | { readonly id: TSyntax },
  options?: ErrorMessagesOptions<TPart>,
): ErrorMessagesChecker<TRegistry, TSyntax, TPart>;
/**
 * The same check from the registry's type alone, so a catalog never imports the registry's value
 * (an app that loads its registry on first use keeps it out of the first load). Pass the syntax
 * and `part` as type arguments.
 *
 * @param options - `part: true` for one namespace of messages spread over several.
 * @returns An identity function that checks and returns the catalog section.
 * @example
 * ```ts
 * import type { apiErrors } from "./api-errors";
 *
 * export const errors = errorMessages<typeof apiErrors, "icu">()({
 *   auth: { email_taken: { message: "{email} is already registered." } },
 *   // ...
 * });
 * ```
 */
export function errorMessages<
  TRegistry extends ErrorRegistry = never,
  TSyntax extends SyntaxId = RegisteredSyntax,
  TPart extends boolean = false,
>(options?: ErrorMessagesOptions<TPart>): ErrorMessagesChecker<TRegistry, TSyntax, TPart>;
export function errorMessages(): <TCatalog>(messages: TCatalog) => TCatalog {
  return (messages) => messages;
}

/** What {@link errorMessages} returns: the catalog section, checked against the registry. */
export type ErrorMessagesChecker<
  TRegistry extends ErrorRegistry,
  TSyntax extends string,
  TPart extends boolean,
> = [TRegistry] extends [never]
  ? (
      messages: "Pass the registry type: errorMessages<typeof myRegistry>()(...), or pass the registry value.",
    ) => never
  : <const TCatalog extends ErrorCatalogBase>(
      messages: TCatalog &
        (TPart extends true
          ? CheckErrorMessagePart<TRegistry, TCatalog, TSyntax>
          : CheckErrorMessages<TRegistry, TCatalog, TSyntax>),
    ) => TCatalog;
