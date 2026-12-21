import type { TRANSPORT_DOMAINS, TransportCodes } from "./registry/transport.js";
import type {
  CodeDef,
  CodesRecord,
  ContextRecord,
  EnumsRecord,
  ErrorRegistry,
  RegistryInput,
} from "./registry/types.js";

/** Types of `defineErrors`: what it infers from a registry literal, and the type-level checks. */

type Flatten<TType> = { [TKey in keyof TType]: TType[TKey] };
// oxlint-disable-next-line typescript/no-generated-empty-object-type -- Neutral element of the code/enum intersections below.
type Empty = Record<never, never>;

type OmitKeys<TType, TKey> = {
  [TProp in keyof TType as TProp extends TKey ? never : TProp]: TType[TProp];
};
type FieldOf<TRegistry, TField extends "codes" | "enums" | "context"> = TRegistry extends {
  readonly [TProp in TField]: infer TValue;
}
  ? TValue
  : Empty;

/**
 * Codes or enums of the `extends` parents; the first parent defining a name wins, as at runtime
 * (parents that define it differently are reported by the development-time validation).
 */
type ExtendsField<
  TExtends,
  TField extends "codes" | "enums" | "context",
> = TExtends extends readonly [infer THead, ...infer Rest]
  ? FieldOf<THead, TField> & OmitKeys<ExtendsField<Rest, TField>, keyof FieldOf<THead, TField>>
  : Empty;

type ExtendsOf<TRegistry> = TRegistry extends { readonly extends: infer TExtends } ? TExtends : [];
type OwnEnums<TRegistry> = TRegistry extends { readonly enums: infer TExtends } ? TExtends : Empty;
type OwnContext<TRegistry> = TRegistry extends { readonly context: infer TContext }
  ? TContext
  : Empty;

/** Codes of `defineErrors(TRegistry)`: own codes, then `extends` codes, then transport codes. */
export type MergedCodes<TRegistry extends RegistryInput> = Flatten<
  TRegistry["codes"] &
    OmitKeys<ExtendsField<ExtendsOf<TRegistry>, "codes">, keyof TRegistry["codes"]> &
    OmitKeys<
      TransportCodes,
      keyof TRegistry["codes"] | keyof ExtendsField<ExtendsOf<TRegistry>, "codes">
    >
>;

/** Enums of `defineErrors(TRegistry)`: own enums plus `extends` enums. */
export type MergedEnums<TRegistry extends RegistryInput> = Flatten<
  OwnEnums<TRegistry> &
    OmitKeys<ExtendsField<ExtendsOf<TRegistry>, "enums">, keyof OwnEnums<TRegistry>>
>;

/** Context params of `defineErrors(TRegistry)`: own context params plus those of `extends`. */
export type MergedContext<TRegistry extends RegistryInput> = Flatten<
  OwnContext<TRegistry> &
    OmitKeys<ExtendsField<ExtendsOf<TRegistry>, "context">, keyof OwnContext<TRegistry>>
>;

type DefaultSurface = "toast" | "field" | "form" | "screen";
type SurfacesOf<TRegistry, TFallback> = TRegistry extends {
  readonly surfaces: readonly (infer TSurface extends string)[];
}
  ? TSurface
  : TFallback;

/** Surfaces of `defineErrors(TRegistry)`: its own (else the default set) plus those of `extends`. */
export type MergedSurfaces<TRegistry extends RegistryInput> =
  | SurfacesOf<TRegistry, DefaultSurface>
  | SurfacesOf<ExtendsOf<TRegistry>[number], never>;

/** `extensions` of a registry input or registry, kept literal (`as const`), else nothing. */
type OwnExtensionsOf<TRegistry> = TRegistry extends {
  readonly extensions: infer TExtensions extends Readonly<Record<string, unknown>>;
}
  ? { readonly extensions: TExtensions }
  : unknown;

/**
 * `extensions` of a registry input as written, else those of its one parent (a client registry
 * wrapping a pulled one keeps them, as `buildRegistry` does), else nothing.
 */
type ExtensionsOf<TRegistry> = TRegistry extends { readonly extensions: object }
  ? OwnExtensionsOf<TRegistry>
  : TRegistry extends { readonly extends: readonly [infer TParent] }
    ? OwnExtensionsOf<TParent>
    : unknown;

/** Registry type produced by `defineErrors(TRegistry)`. */
export type DefinedRegistry<TRegistry extends RegistryInput> = ErrorRegistry<
  MergedCodes<TRegistry> extends CodesRecord ? MergedCodes<TRegistry> : CodesRecord,
  MergedEnums<TRegistry> extends EnumsRecord ? MergedEnums<TRegistry> : EnumsRecord,
  MergedSurfaces<TRegistry>,
  MergedContext<TRegistry> extends ContextRecord ? MergedContext<TRegistry> : ContextRecord
> &
  ExtensionsOf<TRegistry>;

type DomainId<TDomain> = TDomain extends string
  ? TDomain
  : TDomain extends { readonly id: infer TId extends string }
    ? TId
    : never;
type FirstSegment<TCode> = TCode extends `${infer Head}.${string}` ? Head : never;
type DeclaredDomains<TRegistry extends RegistryInput> =
  | DomainId<TRegistry["domains"][number]>
  | FirstSegment<keyof ExtendsField<ExtendsOf<TRegistry>, "codes">>
  | (typeof TRANSPORT_DOMAINS)[number]["id"];

type ReservedSegment = "enums" | "generic" | "support" | "fields";
type BadChar = " " | "-" | "/" | ":" | "@" | "#" | "$" | "*" | "+" | "," | "'" | '"';
// prettier-ignore
type LowerLetter = "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m"
  | "n" | "o" | "p" | "q" | "r" | "s" | "t" | "u" | "v" | "w" | "x" | "y" | "z";
/** `true` when a dot-separated segment of `TCode` does not start with a lowercase letter. */
type HasBadSegment<TCode extends string> = TCode extends `${infer Head}.${infer Rest}`
  ? Head extends `${LowerLetter}${string}`
    ? HasBadSegment<Rest>
    : true
  : TCode extends `${LowerLetter}${string}`
    ? false
    : true;
type Retired<TRegistry> = TRegistry extends { readonly retired: readonly (infer TExtends)[] }
  ? TExtends extends { readonly code: infer TCode extends string }
    ? TCode
    : never
  : never;

/**
 * Type-level naming issue of code `TKey`, or `never`. Characters outside `[a-z0-9_]` that are not
 * in `BadChar` and the no-prefix rule are runtime/CLI only (`validateRegistry`).
 */
type CodeIssue<TKey extends string, TDomain extends string, Ret extends string> = TKey extends Ret
  ? `[typedintl] code "${TKey}" is retired and can never be redefined`
  : TKey extends Lowercase<TKey>
    ? TKey extends `${infer Head}.${infer Rest}`
      ? Head extends ReservedSegment
        ? `[typedintl] code "${TKey}": "${Head}" is reserved for catalog sections`
        : Head extends TDomain
          ? Rest extends `${string}.${string}.${string}.${string}`
            ? `[typedintl] code "${TKey}" has more than 4 segments`
            : TKey extends `${string}${BadChar}${string}`
              ? `[typedintl] code "${TKey}" must match ^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*){1,3}$`
              : HasBadSegment<TKey> extends true
                ? `[typedintl] code "${TKey}": every segment must start with a lowercase letter`
                : never
          : `[typedintl] code "${TKey}": first segment "${Head}" is not a declared domain`
      : `[typedintl] code "${TKey}" needs 2 to 4 dot-separated segments`
    : `[typedintl] code "${TKey}" must be lowercase`;

/** Params of `TDef` declared as top-level objects. */
type ObjectParams<TDef> = TDef extends { readonly params: infer TParams }
  ? {
      [TName in keyof TParams & string]: TParams[TName] extends { readonly type: "object" }
        ? TName
        : never;
    }[keyof TParams & string]
  : never;

/** Fields of `TDef` the format does not know (`additionalProperties: false`), e.g. `retriable`. */
type UnknownFieldIssue<TKey extends string, TDef> =
  Exclude<keyof TDef, keyof CodeDef> extends infer TName extends string
    ? TName extends unknown
      ? `[typedintl] code "${TKey}": unknown field "${TName}"`
      : never
    : never;

/** Type-level definition issues of code `TKey`: status, surface, top-level objects, unknown fields. */
type DefIssue<TKey extends string, TDef, TSurface extends string> =
  | UnknownFieldIssue<TKey, TDef>
  | (TDef extends { readonly status: number }
      ? never
      : TDef extends { readonly origin: "client" }
        ? never
        : `[typedintl] code "${TKey}" needs a status (required unless origin is "client")`)
  | (TDef extends { readonly surface: infer TValue extends string }
      ? TValue extends TSurface
        ? never
        : `[typedintl] code "${TKey}": surface "${TValue}" is not one of the registry surfaces`
      : never)
  | (ObjectParams<TDef> extends infer TName extends string
      ? TName extends unknown
        ? `[typedintl] code "${TKey}": param "${TName}" is an object; objects are only allowed as list items`
        : never
      : never);

type CodeIssues<TRegistry extends RegistryInput> = {
  [TKey in keyof TRegistry["codes"] & string]:
    | CodeIssue<TKey, DeclaredDomains<TRegistry>, Retired<TRegistry>>
    | DefIssue<TKey, TRegistry["codes"][TKey], MergedSurfaces<TRegistry>>;
};

type BadCodes<TRegistry extends RegistryInput> = {
  [TKey in keyof CodeIssues<TRegistry>]: [CodeIssues<TRegistry>[TKey]] extends [never]
    ? never
    : TKey;
}[keyof CodeIssues<TRegistry>];

/**
 * Type-level registry check: code pattern, declared domain, reserved segments, retired reuse,
 * required status, closed surfaces and objects outside lists.
 * Resolves to `unknown` when valid; otherwise each offending code requires a `[typedintl] …`
 * property, so the error names the problem at that code.
 */
export type ValidateRegistry<TRegistry extends RegistryInput> = [BadCodes<TRegistry>] extends [
  never,
]
  ? unknown
  : {
      readonly codes: {
        readonly [TKey in BadCodes<TRegistry>]: {
          readonly [TMessage in CodeIssues<TRegistry>[TKey]]: true;
        };
      };
    };
