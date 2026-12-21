/**
 * Types of the error contract: param definitions, the registry shape (`typedintl/errors-registry@1`)
 * and the type utilities derived from a registry (`CodeOf`, `ParamsOf`, ...).
 */

/** The 13 param types of the registry. Each has exactly one JSON wire encoding. */
export type ParamType =
  | "integer"
  | "number"
  | "string"
  | "boolean"
  | "enum"
  | "list"
  | "object"
  | "datetime"
  | "date"
  | "duration_seconds"
  | "money"
  | "bytes"
  | "currency";

/** Who produces a code: the server, the client (transport, client-side validation) or both. */
export type ErrorOrigin = "server" | "client" | "both";

/** Plain-data param definition, as found in a JSON registry. */
export interface ParamDef {
  /** Param type; decides the wire encoding, the decoded TS type and how it is formatted. */
  readonly type: ParamType;
  /**
   * `true` for optional params. Params are required by default. Builders from `p` carry an
   * `optional()` method here instead, which is skipped by the JSON projection.
   */
  readonly optional?: boolean | (() => ParamDef) | undefined;
  /** Enum name (key of the registry `enums`) for `enum` params. */
  readonly enum?: string | undefined;
  /** Item definition for `list` params. */
  readonly of?: ParamDef | undefined;
  /** Field definitions for `object` params (only allowed as `list` items). */
  readonly fields?: Readonly<Record<string, ParamDef>> | undefined;
  /** Documentation only. */
  readonly description?: string | undefined;
}

/** Deprecation notice of a code. */
export interface CodeDeprecation {
  /** Contract version that deprecated the code. */
  readonly since?: string | undefined;
  /** Code to use instead. */
  readonly replacedBy?: string | undefined;
  /** Why it was deprecated. */
  readonly reason?: string | undefined;
}

/** One code of the registry. Defaults: `origin: "server"`, `retryable: false`, `safeDetails: false`, `params: {}`, `surface: "toast"`. */
export interface CodeDef {
  /** Who produces the code. */
  readonly origin?: ErrorOrigin | undefined;
  /** HTTP status. Required unless `origin` is `"client"`. */
  readonly status?: number | undefined;
  /** Where the client shows it; one of the registry `surfaces`. */
  readonly surface?: string | undefined;
  /** Whether retrying the same request may succeed. */
  readonly retryable?: boolean | undefined;
  /** Whether `detail` may carry server text (never on 5xx). */
  readonly safeDetails?: boolean | undefined;
  /** Typed params, required unless marked optional. */
  readonly params?: Readonly<Record<string, ParamDef>> | undefined;
  /** Contract version that added the code. */
  readonly since?: string | undefined;
  /** Developer-facing English title (sent as problem `title` unless the server localizes). */
  readonly title?: string | undefined;
  /** Documentation only; stripped from the public projection. */
  readonly description?: string | undefined;
  /**
   * `"internal"` codes are stripped from the public projection, and never go on the wire: a server
   * problem with one (or a field with one) is sent as `internal.unexpected` and reported to
   * `onInternal`.
   */
  readonly visibility?: "public" | "internal" | undefined;
  /** Deprecation notice. */
  readonly deprecated?: CodeDeprecation | undefined;
  /**
   * Vendor fields (`"x-acme": { ... }`), passed through like the registry `extensions` and never
   * interpreted: not part of the contract hash nor of the public projection.
   */
  readonly [vendor: `x-${string}`]: unknown;
}

/** A declared domain (first code segment). */
export interface DomainDef {
  /** Domain id, e.g. `"auth"`. */
  readonly id: string;
  /** Owning team; stripped from the public projection. */
  readonly owner?: string | undefined;
  /** Documentation only. */
  readonly description?: string | undefined;
}

/** A retired code. Retired codes can never be defined again. */
export interface RetiredCode {
  /** The retired code. */
  readonly code: string;
  /** Contract version that retired it. */
  readonly since?: string | undefined;
  /** Why it was retired. */
  readonly reason?: string | undefined;
}

/** Codes record of a registry. */
export type CodesRecord = Readonly<Record<string, CodeDef>>;
/** Enums record of a registry: enum name to its values. */
export type EnumsRecord = Readonly<Record<string, readonly string[]>>;
/**
 * Context params of a registry: values the client fills in and a server never sends (a product
 * name the app may rename, a limit the app keeps in one constant). Every message, title, action
 * and generic message may use them; their values come from the error client's `context` option.
 */
export type ContextRecord = Readonly<Record<string, ParamDef>>;

/** A registry built by `defineErrors`: presets and transport codes are merged in. */
export interface ErrorRegistry<
  TCodes extends CodesRecord = CodesRecord,
  TEnums extends EnumsRecord = EnumsRecord,
  TSurface extends string = string,
  TContext extends ContextRecord = ContextRecord,
> {
  /** Contract id, e.g. `"example-api"`. */
  readonly name: string;
  /** Semver of the contract. */
  readonly version: string;
  /** Problem `type` is `typeBase + code`. */
  readonly typeBase?: string | undefined;
  /** Closed set of surfaces. */
  readonly surfaces: readonly TSurface[];
  /** Declared domains. */
  readonly domains: readonly DomainDef[];
  /** Enums referenced by `enum` params. */
  readonly enums: TEnums;
  /** Every code, including presets and transport codes. */
  readonly codes: TCodes;
  /** Context params (absent when there are none): filled in by the client, never sent by a server. */
  readonly context?: TContext | undefined;
  /** Retired codes. */
  readonly retired: readonly RetiredCode[];
  /** Vendor fields, passed through and never interpreted. */
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

/** Input of `defineErrors`: the registry format plus `extends` presets. */
export interface RegistryInput {
  /** JSON Schema reference; ignored. */
  readonly $schema?: string | undefined;
  /** Contract id, e.g. `"example-api"`. */
  readonly name: string;
  /** Semver of the contract. */
  readonly version: string;
  /** Problem `type` is `typeBase + code`. */
  readonly typeBase?: string | undefined;
  /** Closed set of surfaces. @default ["toast", "field", "form", "screen"] */
  readonly surfaces?: readonly string[] | undefined;
  /** Declared domains, as ids or `{ id, owner, description }`. */
  readonly domains: readonly (string | DomainDef)[];
  /** Enums referenced by `enum` params. */
  readonly enums?: EnumsRecord | undefined;
  /** Registries whose codes, domains and enums are merged in, e.g. `[validationCodes]`. */
  readonly extends?: readonly ErrorRegistry[] | undefined;
  /** The codes. */
  readonly codes: CodesRecord;
  /**
   * Context params: values the client fills in and a server never sends, such as a product name
   * the app may rename or a limit kept in one constant. Messages, titles, actions and generic
   * messages may use them; the error client's `context` option supplies their values. No code
   * may declare a param of the same name, and none is optional. For a registry pulled from a
   * server, declare them in a client registry that extends it (`defineErrors({ name, version,
   * domains: [], extends: [apiErrors], codes: {}, context })`): they are not part of the contract
   * hash, so it keeps the server's name, version and hash.
   */
  readonly context?: ContextRecord | undefined;
  /** Retired codes. */
  readonly retired?: readonly RetiredCode[] | undefined;
  /** Vendor fields, passed through and never interpreted. */
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}

/** The registry shape the type utilities read. */
export interface RegistryLike {
  /** Codes record. */
  readonly codes: CodesRecord;
  /** Enums record. */
  readonly enums: EnumsRecord;
  /** Context params, when the registry has any. */
  readonly context?: ContextRecord | undefined;
}

/** RFC 3339 UTC timestamp, the wire form of `datetime` params, e.g. `"2026-09-30T16:59:59Z"`. */
export type DateTimeString = `${number}-${number}-${number}T${string}Z`;
/** Calendar date, the wire form of `date` params, e.g. `"2026-09-30"`. */
export type PlainDateString = `${number}-${number}-${number}`;
/** ISO 4217 currency code, e.g. `"THB"`: uppercase (three letters, checked at runtime). */
export type CurrencyCode = Uppercase<string>;
/** Wire form of `money` params: an integer amount in minor units plus its currency. */
export interface Money {
  /** Amount in minor units (satang, cents). */
  readonly amountMinor: number;
  /** ISO 4217 currency code. */
  readonly currency: CurrencyCode;
}
/** An enum value the registry does not know yet (a newer server); kept as is. */
export type UnknownEnumValue = string & Record<never, never>;

type Prettify<T> = { [K in keyof T]: T[K] };

/** `true` when a param definition is optional. */
type IsOptional<D> = D extends { readonly optional: true } ? true : false;

type EnumValues<E, N> = N extends keyof E
  ? E[N] extends readonly (infer V extends string)[]
    ? V
    : string
  : string;

/** Decoded (client-side) TS type of one param. */
type DecodedParam<D, E> = D extends {
  readonly type: "integer" | "number" | "duration_seconds" | "bytes";
}
  ? number
  : D extends { readonly type: "string" }
    ? string
    : D extends { readonly type: "boolean" }
      ? boolean
      : D extends { readonly type: "enum"; readonly enum: infer N }
        ? EnumValues<E, N> | UnknownEnumValue
        : D extends { readonly type: "list"; readonly of: infer O }
          ? readonly DecodedParam<O, E>[]
          : D extends { readonly type: "object"; readonly fields: infer F }
            ? DecodedRecord<F, E>
            : D extends { readonly type: "datetime" }
              ? DateTimeString
              : D extends { readonly type: "date" }
                ? PlainDateString
                : D extends { readonly type: "money" }
                  ? Money
                  : D extends { readonly type: "currency" }
                    ? CurrencyCode
                    : unknown;

/**
 * Server-side input TS type of one param: strict enums, `Date` or an RFC 3339 UTC string for
 * `datetime`, `YYYY-MM-DD` for `date`, an uppercase code for `currency`. Values the types cannot
 * express (negative bytes, fractional minor units, impossible dates) are rejected at runtime.
 */
type InputParam<D, E> = D extends {
  readonly type: "integer" | "number" | "duration_seconds" | "bytes";
}
  ? number
  : D extends { readonly type: "string" }
    ? string
    : D extends { readonly type: "boolean" }
      ? boolean
      : D extends { readonly type: "enum"; readonly enum: infer N }
        ? EnumValues<E, N>
        : D extends { readonly type: "list"; readonly of: infer O }
          ? readonly InputParam<O, E>[]
          : D extends { readonly type: "object"; readonly fields: infer F }
            ? InputRecord<F, E>
            : D extends { readonly type: "datetime" }
              ? DateTimeString | Date
              : D extends { readonly type: "date" }
                ? PlainDateString
                : D extends { readonly type: "currency" }
                  ? CurrencyCode
                  : D extends { readonly type: "money" }
                    ? Money
                    : unknown;

type RequiredKeys<P> = {
  [K in keyof P]: IsOptional<P[K]> extends true ? never : K;
}[keyof P];
type OptionalKeys<P> = {
  [K in keyof P]: IsOptional<P[K]> extends true ? K : never;
}[keyof P];

type DecodedRecord<P, E> = Prettify<
  { readonly [K in RequiredKeys<P>]: DecodedParam<P[K], E> } & {
    readonly [K in OptionalKeys<P>]?: DecodedParam<P[K], E>;
  }
>;
type InputRecord<P, E> = Prettify<
  { readonly [K in RequiredKeys<P>]: InputParam<P[K], E> } & {
    readonly [K in OptionalKeys<P>]?: InputParam<P[K], E>;
  }
>;

/**
 * What ICU sees for one param: numbers stay numbers, booleans become `"true" | "false"`, enums
 * their label (printed) or wire value (selected on), the rest are pre-formatted strings.
 */
export type MessageArg<D> = D extends { readonly type: "integer" | "number" }
  ? number
  : D extends { readonly type: "string" }
    ? string
    : D extends { readonly type: "boolean" }
      ? "true" | "false"
      : string;

/** Every code of a registry (including presets and transport codes). */
export type CodeOf<R extends RegistryLike> = keyof R["codes"] & string;

/** Param definitions of code `C`. */
export type ParamDefsOf<R extends RegistryLike, C extends CodeOf<R>> = R["codes"][C] extends {
  readonly params: infer P extends Readonly<Record<string, ParamDef>>;
}
  ? P
  : // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Codes without params have an empty param map.
    Record<never, never>;

/**
 * The `xCount` argument each list param `x` gives messages (its length), unless a param has that
 * name: an integer, optional when the list is.
 */
type ListCounts<P> = {
  readonly [
    K in keyof P as P[K] extends { readonly type: "list" }
      ? `${K & string}Count` extends keyof P
        ? never
        : `${K & string}Count`
      : never
  ]: IsOptional<P[K]> extends true
    ? { readonly type: "integer"; readonly optional: true }
    : { readonly type: "integer" };
};

/** Param definitions a message of code `C` may use: its params plus each list's `xCount`. */
export type MessageParamDefsOf<R extends RegistryLike, C extends CodeOf<R>> = ParamDefsOf<R, C> &
  ListCounts<ParamDefsOf<R, C>>;

/** Decoded params of code `C`: JSON-native values, required keys required. */
export type ParamsOf<R extends RegistryLike, C extends CodeOf<R>> = DecodedRecord<
  ParamDefsOf<R, C>,
  R["enums"]
>;

/** Params a server passes for code `C` (strict enum values; `Date` is accepted for `datetime`). */
export type ParamsInputOf<R extends RegistryLike, C extends CodeOf<R>> = InputRecord<
  ParamDefsOf<R, C>,
  R["enums"]
>;

/** Context param definitions of a registry (an empty map when it has none). */
export type ContextDefsOf<R extends RegistryLike> = R extends {
  readonly context?: infer P extends ContextRecord | undefined;
}
  ? string extends keyof Exclude<P, undefined>
    ? // oxlint-disable-next-line typescript/no-generated-empty-object-type -- A registry without context params has none.
      Record<never, never>
    : Exclude<P, undefined>
  : // oxlint-disable-next-line typescript/no-generated-empty-object-type -- A registry without context params has none.
    Record<never, never>;

/** Names of a registry's context params. */
export type ContextNameOf<R extends RegistryLike> = keyof ContextDefsOf<R> & string;

/** `true` when a registry declares context params. */
export type HasContext<R extends RegistryLike> = [ContextNameOf<R>] extends [never] ? false : true;

/**
 * Values of a registry's context params, as the error client's `context` option takes them (the
 * same types a server passes for code params: `Date` or an RFC 3339 string for `datetime`, ...).
 */
export type ContextInputOf<R extends RegistryLike> = InputRecord<ContextDefsOf<R>, R["enums"]>;

/**
 * Message arguments of code `C`: required params only, formatted by type, each list's `xCount`,
 * plus context params.
 */
export type MessageArgsOf<R extends RegistryLike, C extends CodeOf<R>> = Prettify<
  {
    readonly [K in RequiredKeys<MessageParamDefsOf<R, C>>]: MessageArg<MessageParamDefsOf<R, C>[K]>;
  } & { readonly [K in ContextNameOf<R>]: MessageArg<ContextDefsOf<R>[K]> }
>;

/** `true` when code `C` has at least one required param. */
export type HasRequiredParams<R extends RegistryLike, C extends CodeOf<R>> = [
  RequiredKeys<ParamDefsOf<R, C>>,
] extends [never]
  ? false
  : true;

/** Surface of code `C` (`"toast"` when not declared); all surfaces when `C` is omitted. */
export type SurfaceOf<R extends RegistryLike, C extends CodeOf<R> = CodeOf<R>> = C extends unknown
  ? R["codes"][C] extends { readonly surface: infer S extends string }
    ? S
    : "toast"
  : never;

/** Origin of code `C` (`"server"` when not declared). */
export type OriginOf<R extends RegistryLike, C extends CodeOf<R> = CodeOf<R>> = C extends unknown
  ? R["codes"][C] extends { readonly origin: infer O extends ErrorOrigin }
    ? O
    : "server"
  : never;

/** Codes a server may send: origin `"server"` (the default) or `"both"`, never `"client"`. */
export type ServerCodeOf<R extends RegistryLike> =
  string extends CodeOf<R>
    ? string
    : { [C in CodeOf<R>]: OriginOf<R, C> extends "client" ? never : C }[CodeOf<R>];

/** Codes whose surface is `"field"`, usable in `errors[]`. */
export type FieldCodeOf<R extends RegistryLike> = {
  [C in CodeOf<R>]: SurfaceOf<R, C> extends "field" ? C : never;
}[CodeOf<R>];

/** Enum names of a registry. */
export type EnumOf<R extends RegistryLike> = keyof R["enums"] & string;
