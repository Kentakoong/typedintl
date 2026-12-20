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
  /** Message rendered for known problems. */
  readonly message: string;
  /** Param-free title (also rendered for degraded problems). */
  readonly title?: string;
  /** Param-free call to action. */
  readonly action?: string;
}

/** Base shape of an errors catalog section. */
export type ErrorCatalogBase = { readonly [key: string]: unknown };

type Prefix = "[typedintl] errors.";

type IcuValue<TSyntax extends string, TMessage extends string, TKey extends string> =
  InferSyntaxParams<TSyntax, TMessage> extends infer TParams
    ? TKey extends keyof TParams
      ? TParams[TKey]
      : never
    : never;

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
        : `${Prefix}${TCode}.message uses {${TKey}} as a number or date but ${TType} params are pre-formatted strings: write {${TKey}}`
  : never;

type ArgIssue<
  TCode extends string,
  TKey extends string,
  TParams,
  TValue,
  TContext,
> = TKey extends keyof TParams
  ? TParams[TKey] extends { readonly optional: true }
    ? `${Prefix}${TCode}.message uses {${TKey}}: optional params cannot appear in messages`
    : [MessageArg<TParams[TKey]>] extends [TValue]
      ? never
      : TypeIssue<TCode, TKey, TParams[TKey]>
  : TKey extends keyof TContext
    ? [MessageArg<TContext[TKey]>] extends [TValue]
      ? never
      : TypeIssue<TCode, TKey, TContext[TKey]>
    : `${Prefix}${TCode}.message uses {${TKey}}, which is not a param of ${TCode}`;

type PlaceholderIssues<
  TRegistry extends RegistryLike,
  TCode extends CodeOf<TRegistry>,
  TMessage extends string,
  TSyntax extends string,
> = {
  [TKey in ExpectedPlaceholderKeys<TMessage, TSyntax>]: ArgIssue<
    TCode,
    TKey,
    ParamDefsOf<TRegistry, TCode>,
    IcuValue<TSyntax, TMessage, TKey>,
    ContextDefsOf<TRegistry>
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

type ParamFreeIssue<
  TCode extends string,
  TCatalog,
  Part extends string,
  TSyntax extends string,
  TContext extends string,
> =
  LookupPath<TCatalog, `${TCode}.${Part}`> extends infer TMessage
    ? [TMessage] extends [never]
      ? never
      : TMessage extends string
        ? [Exclude<ExpectedPlaceholderKeys<TMessage, TSyntax>, TContext>] extends [never]
          ? never
          : `${Prefix}${TCode}.${Part} must be param-free (it also renders degraded problems)`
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
    | ParamFreeIssue<TCode, TCatalog, "title", TSyntax, ContextNameOf<TRegistry>>
    | ParamFreeIssue<TCode, TCatalog, "action", TSyntax, ContextNameOf<TRegistry>>;
}[CodeOf<TRegistry>];

type EnumIssues<TRegistry extends RegistryLike, TCatalog> = {
  [
    TEnum in keyof TRegistry["enums"] & string
  ]: TRegistry["enums"][TEnum][number] extends infer TValue extends string
    ? TValue extends unknown
      ? [LookupPath<TCatalog, `enums.${TEnum}.${TValue}`>] extends [never]
        ? `${Prefix}enums.${TEnum}.${TValue} label is missing`
        : never
      : never
    : never;
}[keyof TRegistry["enums"] & string];

type SectionIssue<TCatalog, TKey extends string> = [LookupPath<TCatalog, TKey>] extends [never]
  ? `${Prefix}${TKey} is missing`
  : LookupPath<TCatalog, TKey> extends string
    ? never
    : `${Prefix}${TKey} must be a string`;

type SupportIssue<TCatalog, TSyntax extends string, TContext extends string> =
  LookupPath<TCatalog, "support"> extends infer TMessage extends string
    ? [Exclude<ExpectedPlaceholderKeys<TMessage, TSyntax>, "id" | TContext>] extends [never]
      ? never
      : `${Prefix}support may only use {id}`
    : never;

type SectionIssues<TCatalog, TSyntax extends string, TContext extends string> =
  | SectionIssue<TCatalog, "generic.client">
  | SectionIssue<TCatalog, "generic.server">
  | SectionIssue<TCatalog, "generic.network">
  | SectionIssue<TCatalog, "support">
  | SupportIssue<TCatalog, TSyntax, TContext>;

/** Every problem of catalog section `TCatalog` against registry `TRegistry` under syntax `TSyntax`, as a union of messages. */
export type ErrorCatalogIssues<
  TRegistry extends RegistryLike,
  TCatalog,
  TSyntax extends string = RegisteredSyntax,
> =
  | CodeIssues<TRegistry, TCatalog, TSyntax>
  | EnumIssues<TRegistry, TCatalog>
  | SectionIssues<TCatalog, TSyntax, ContextNameOf<TRegistry>>;

/**
 * Dotted paths of the leaves of `TCatalog`, e.g. `"auth.email_taken.message"`, built from the leaves
 * up (no prefix carried down, so a string leaf instantiates nothing).
 */
type LeafPaths<TCatalog> = {
  [TKey in keyof TCatalog & string]: TCatalog[TKey] extends string
    ? TKey
    : TCatalog[TKey] extends object
      ? `${TKey}.${LeafPaths<TCatalog[TKey]>}`
      : TKey;
}[keyof TCatalog & string];

type EnumLabelPaths<TRegistry extends RegistryLike> = {
  [TEnum in keyof TRegistry["enums"] & string]: `enums.${TEnum}.${
    | TRegistry["enums"][TEnum][number]
    | "_other"}`;
}[keyof TRegistry["enums"] & string];

/** Every key an errors catalog section may have; `fields.*` is free for field labels. */
type ContractPaths<TRegistry extends RegistryLike> =
  | `${CodeOf<TRegistry>}.${keyof ErrorMessageEntry}`
  | EnumLabelPaths<TRegistry>
  | `generic.${"client" | "server" | "network"}`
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
 * none (context params aside), `support` uses only `{id}`, and no key is unknown to the registry.
 * Completeness is checked where the parts meet (`defineI18n({ errors })`, `typedintl check`).
 */
export type CheckErrorMessagePart<
  TRegistry extends RegistryLike,
  TCatalog,
  TSyntax extends string = RegisteredSyntax,
> = [
  | CodeIssues<TRegistry, TCatalog, TSyntax, true>
  | SupportIssue<TCatalog, TSyntax, ContextNameOf<TRegistry>>
  | ExcessIssues<TRegistry, TCatalog>,
] extends [never]
  ? unknown
  : {
      readonly [
        TKey in
          | CodeIssues<TRegistry, TCatalog, TSyntax, true>
          | SupportIssue<TCatalog, TSyntax, ContextNameOf<TRegistry>>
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
 * required params in a way their type allows (money, dates and other formatted types must be
 * plain `{x}`); `title` and `action` use no params but the registry's context params; enum labels,
 * `generic.{client,server,network}`
 * and `support` exist; and no key is unknown to the registry (stale codes, typos). `fields.*` is
 * free for field labels. Mistakes are readable type errors naming the exact key. Transport-code
 * messages are optional (they fall back to `generic`).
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
 *   generic: { client: "Check and try again.", server: "Something went wrong.", network: "You are offline." },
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
): <const TCatalog extends ErrorCatalogBase>(
  messages: TCatalog &
    (TPart extends true
      ? CheckErrorMessagePart<TRegistry, TCatalog, TSyntax>
      : CheckErrorMessages<TRegistry, TCatalog, TSyntax>),
) => TCatalog {
  void registry;
  void syntax;
  void options;
  return (messages) => messages;
}
