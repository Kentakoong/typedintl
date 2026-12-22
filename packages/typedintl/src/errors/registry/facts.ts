import {
  codeExtensions,
  type CodeListFieldName,
  type CodeListFieldValue,
  type RegistryWithExtensions,
} from "./code-list.js";
import type {
  CodeOf,
  ErrorOrigin,
  OriginOf,
  ParamDef,
  ParamDefsOf,
  RegistryLike,
  SurfaceOf,
} from "./types.js";

/** `TCode`'s `status`, or `undefined` for a code with none (a client-only one). */
type StatusOf<
  TRegistry extends RegistryLike,
  TCode extends CodeOf<TRegistry>,
> = TRegistry["codes"][TCode] extends { readonly status: infer TStatus extends number }
  ? TStatus
  : undefined;

/** `TCode`'s `retryable`, `false` when it does not say. */
type RetryableOf<
  TRegistry extends RegistryLike,
  TCode extends CodeOf<TRegistry>,
> = TRegistry["codes"][TCode] extends { readonly retryable: infer TValue extends boolean }
  ? TValue
  : false;

type VendorKey = `x-${string}`;
type CodesOf<TRegistry> = TRegistry extends { readonly codes: infer TCodes } ? TCodes : never;
/** `TCode`'s definition; an empty one for a code the registry lacks. */
type DefOf<TRegistry, TCode> = TCode extends keyof CodesOf<TRegistry>
  ? CodesOf<TRegistry>[TCode]
  : object;

/** The vendor field names (`x-*`) the codes `TCode` have, as a union. */
type VendorFieldOf<TRegistry, TCode extends string> = {
  [TName in TCode]: keyof DefOf<TRegistry, TName> & VendorKey;
}[TCode];

/** The values the codes `TCode` give vendor field `TField`, as a union. */
type VendorValueOf<TRegistry, TCode extends string, TField> = {
  [TName in TCode]: TField extends keyof DefOf<TRegistry, TName>
    ? DefOf<TRegistry, TName>[TField]
    : never;
}[TCode];

type ObjectOf<TValue> = Exclude<Extract<TValue, object>, readonly unknown[]>;
type KeyOfAny<TValue> = TValue extends unknown ? keyof TValue : never;
type ValueOfAny<TValue, TKey> = TValue extends unknown
  ? TKey extends keyof TValue
    ? TValue[TKey]
    : undefined
  : never;
/**
 * What a value of the union `TValue` may hold: its objects as one object, its lists as one list, so
 * the codes of a large registry never make a union of a thousand object types (TypeScript gives up
 * on those, TS2590). A key some objects lack may be `undefined`.
 */
type AnyOf<TValue> = unknown extends TValue
  ? unknown
  : | Exclude<TValue, object>
    | ([ObjectOf<TValue>] extends [never]
        ? never
        : {
            readonly [TKey in KeyOfAny<ObjectOf<TValue>>]: AnyOf<
              ValueOfAny<ObjectOf<TValue>, TKey>
            >;
          })
    | ([Extract<TValue, readonly unknown[]>] extends [never]
        ? never
        : readonly AnyOf<Extract<TValue, readonly unknown[]>[number]>[]);

/** `true` when `TCode` is one code, `false` for a union of codes. */
type IsOneCode<TCode, TEach = TCode> = [
  TEach extends unknown ? ([TCode] extends [TEach] ? never : false) : never,
] extends [never]
  ? true
  : false;

/** The code-list fields kept for `TCode`. */
type CodeListFieldsOf<TRegistry, TCode extends string> = {
  readonly [TField in CodeListFieldName<TRegistry, TCode>]?: CodeListFieldValue<
    TRegistry,
    TCode,
    TField
  >;
};

/** The vendor data of one code: exact, with the vendor fields only other codes have `undefined`. */
type OneCodeExtensions<TRegistry, TCode extends string> = CodeListFieldsOf<TRegistry, TCode> & {
  readonly [TField in keyof DefOf<TRegistry, TCode> & VendorKey]: DefOf<TRegistry, TCode>[TField];
} & {
  readonly [
    TField in Exclude<
      VendorFieldOf<TRegistry, keyof CodesOf<TRegistry> & string>,
      keyof DefOf<TRegistry, TCode>
    >
  ]?: undefined;
};

/** The vendor data any of the codes `TCode` may have, as one type. */
type SomeCodeExtensions<TRegistry, TCode extends string> = CodeListFieldsOf<TRegistry, string> & {
  readonly [TField in VendorFieldOf<TRegistry, TCode>]?: AnyOf<
    VendorValueOf<TRegistry, TCode, TField>
  >;
};

/**
 * The vendor data of `TCode`, typed from the registry: its own `x-*` fields under their names, and
 * the code-list fields kept for it. Exact for one code; for a union of codes, one type with what
 * any of them may hold.
 */
export type ErrorCodeExtensions<TRegistry extends RegistryWithExtensions, TCode extends string> =
  IsOneCode<TCode> extends true
    ? OneCodeExtensions<TRegistry, TCode>
    : SomeCodeExtensions<TRegistry, TCode>;

/** The vendor data of a code only known as a `string`: what any code of the registry may hold. */
export type AnyErrorCodeExtensions<TRegistry extends RegistryWithExtensions> = Readonly<
  Record<string, unknown>
> &
  SomeCodeExtensions<TRegistry, keyof CodesOf<TRegistry> & string>;

/** What a registry says about one code, read without an error client. */
export interface ErrorFacts<
  TRegistry extends RegistryLike & RegistryWithExtensions,
  TCode extends CodeOf<TRegistry> = CodeOf<TRegistry>,
  /** Every code the lookup may be for; `extensions` is exact when it is one. */
  TAsked extends string = TCode,
> {
  /** The code. */
  readonly code: TCode;
  /** HTTP status; `undefined` for a code the client alone produces. */
  readonly status: StatusOf<TRegistry, TCode>;
  /** Whether retrying the same request may succeed (`false` unless the code says so). */
  readonly retryable: RetryableOf<TRegistry, TCode>;
  /** Where the client shows it (`"toast"` unless the code says so). */
  readonly surface: SurfaceOf<TRegistry, TCode>;
  /** Who produces it (`"server"` unless the code says so). */
  readonly origin: OriginOf<TRegistry, TCode>;
  /** Param definitions (`type`, `enum`, `of`, `fields`); empty for a code with none. */
  readonly params: ParamDefsOf<TRegistry, TCode>;
  /**
   * The code's own vendor fields (`extensions["x-acme"]`), and the code-list fields kept for it (its
   * own `"x-code-list"` fields and the per-code maps) by their own names.
   */
  readonly extensions: ErrorCodeExtensions<TRegistry, TAsked>;
}

/** Facts of a code only known as a `string`: the same fields, typed for any code. */
export interface AnyErrorFacts<TRegistry extends RegistryLike & RegistryWithExtensions> {
  /** The code. */
  readonly code: string;
  /** HTTP status; `undefined` for a code the client alone produces. */
  readonly status: number | undefined;
  /** Whether retrying the same request may succeed. */
  readonly retryable: boolean;
  /** Where the client shows it. */
  readonly surface: SurfaceOf<TRegistry>;
  /** Who produces it. */
  readonly origin: ErrorOrigin;
  /** Param definitions. */
  readonly params: Readonly<Record<string, ParamDef>>;
  /** The code's own `x-*` fields and the code-list fields kept for it. */
  readonly extensions: AnyErrorCodeExtensions<TRegistry>;
}

/** Facts of `TCode`: exact for a code the registry lists, general for any other string. */
export type ErrorFactsOf<
  TRegistry extends RegistryLike & RegistryWithExtensions,
  TCode extends string,
  TAsked extends string = TCode,
> = string extends TCode
  ? AnyErrorFacts<TRegistry>
  : TCode extends CodeOf<TRegistry>
    ? ErrorFacts<TRegistry, TCode, TAsked>
    : AnyErrorFacts<TRegistry>;

/** The facts of each code, made on the first call for it and kept. */
const cache = new WeakMap<object, Map<string, unknown>>();

/**
 * Whether the registry lists `code` (its own codes, its `extends` and the transport codes).
 * Reads the registry's code table directly, so it does not load an error client.
 *
 * @param registry - A registry from `defineErrors`.
 * @param code - Any string, e.g. the `code` of a response body.
 * @returns `true` when the registry has the code; narrows `code` to the registry's codes.
 * @example
 * ```ts
 * if (isKnownCode(apiErrors, body.code)) body.code; // "auth.denied" | "team.full" | ...
 * ```
 */
export function isKnownCode<TRegistry extends RegistryLike>(
  registry: TRegistry,
  code: string,
): code is CodeOf<TRegistry> {
  return Object.hasOwn(registry.codes, code);
}

/**
 * What the registry says about one code, synchronously and without an error client: `status`,
 * `retryable`, `surface`, `origin`, the `params` definitions and its vendor data (`extensions`: its
 * own `x-*` fields and the code-list fields kept for it). Messages, titles and domains are not part of it (they live in the catalog and the
 * client). The first call for a code reads its definition; later calls return the same object.
 * Typed per code from a registry defined `as const`.
 *
 * @param registry - A registry from `defineErrors`.
 * @param code - The code.
 * @returns The facts, or `undefined` when the registry does not list the code.
 * @example
 * ```ts
 * errorFacts(apiErrors, "team.denied")?.status; // 403
 * errorFacts(apiErrors, "team.denied")?.extensions.sessionEffect; // "refused"
 * ```
 */
export function errorFacts<
  TRegistry extends RegistryLike & RegistryWithExtensions,
  const TCode extends string,
>(registry: TRegistry, code: TCode): ErrorFactsOf<TRegistry, TCode> | undefined {
  if (!Object.hasOwn(registry.codes, code)) return undefined;
  let facts = cache.get(registry);
  if (facts === undefined) {
    facts = new Map();
    cache.set(registry, facts);
  }
  let known = facts.get(code);
  if (known === undefined) {
    const def = registry.codes[code];
    known = {
      code,
      status: def?.status,
      retryable: def?.retryable ?? false,
      surface: def?.surface ?? "toast",
      origin: def?.origin ?? "server",
      params: def?.params ?? {},
      extensions: codeExtensions(registry, code),
    };
    facts.set(code, known);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The facts are made from the registry's own definition, which the type describes.
  return known as ErrorFactsOf<TRegistry, TCode>;
}
