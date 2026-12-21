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

/** The code-list fields kept for `TCode`, each typed from the registry. */
export type ErrorCodeExtensions<TRegistry extends RegistryWithExtensions, TCode extends string> = {
  readonly [TField in CodeListFieldName<TRegistry, TCode>]?: CodeListFieldValue<
    TRegistry,
    TCode,
    TField
  >;
};

/** What a registry says about one code, read without an error client. */
export interface ErrorFacts<
  TRegistry extends RegistryLike & RegistryWithExtensions,
  TCode extends CodeOf<TRegistry> = CodeOf<TRegistry>,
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
  /** The `extensions["x-code-list"]` fields kept for the code: `fields[code]` and the per-code maps. */
  readonly extensions: ErrorCodeExtensions<TRegistry, TCode>;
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
  /** The `extensions["x-code-list"]` fields kept for the code. */
  readonly extensions: Readonly<Record<string, unknown>>;
}

/** Facts of `TCode`: exact for a code the registry lists, general for any other string. */
export type ErrorFactsOf<
  TRegistry extends RegistryLike & RegistryWithExtensions,
  TCode extends string,
> = string extends TCode
  ? AnyErrorFacts<TRegistry>
  : TCode extends CodeOf<TRegistry>
    ? ErrorFacts<TRegistry, TCode>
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
 * `retryable`, `surface`, `origin`, the `params` definitions and the code-list `extensions` kept
 * for it. Messages, titles and domains are not part of it (they live in the catalog and the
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
