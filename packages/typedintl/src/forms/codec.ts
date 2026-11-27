import { isObj } from "@typedintl/shared";
import type {
  InferSyntaxParams,
  LeafPaths,
  LookupPath,
  ParamsArgs,
  RegisteredCatalog,
  RegisteredSyntax,
} from "../core/types.js";
import type {
  CodeOf,
  ErrorRegistry,
  HasRequiredParams,
  ParamsInputOf,
} from "../errors/registry/types.js";
import type { TypedIntlError } from "./types.js";

/**
 * Prefix marking an encoded error. U+001E (record separator) is a control character that never
 * appears in user-visible strings, so plain messages cannot collide with encoded ones.
 */
export const TI_PREFIX = "\u001Eti:";

/**
 * Create a form error descriptor for a code of an error-contract registry, with params typed by
 * the registry. Use it in refinements (`.refine(check, { params: tiError(apiErrors, code) })`)
 * together with `createZodV4ErrorMap({ registry })`, and render with the error client's `t`.
 *
 * @param registry - Registry from `defineErrors`.
 * @param code - Registry code.
 * @param params - Params; required when the code has required params.
 * @returns `{ code, params? }`.
 * @example
 * ```ts
 * tiError(apiErrors, "auth.email_taken", { email: "a@example.com" });
 * ```
 */
export function tiError<TRegistry extends ErrorRegistry, TCode extends CodeOf<TRegistry>>(
  registry: TRegistry,
  code: TCode,
  ...params: HasRequiredParams<TRegistry, TCode> extends true
    ? [params: ParamsInputOf<TRegistry, TCode>]
    : [params?: ParamsInputOf<TRegistry, TCode>]
): TypedIntlError<TCode, ParamsInputOf<TRegistry, TCode>>;
/**
 * Create a typed form error descriptor directly against a catalog or custom code.
 *
 * @param code - Catalog key (type-checked against the catalog when one is given) or custom code.
 * @param params - Interpolation params; required when the message has placeholders.
 * @returns `{ code, params? }`.
 * @example
 * ```ts
 * tiError("validation.too_small", { minimum: 3 });
 * ```
 */
export function tiError<
  TCatalog = RegisteredCatalog<unknown>,
  TSyntaxId extends string = RegisteredSyntax,
>(
  ...args: {
    [TKey in LeafPaths<TCatalog>]: [
      code: TKey,
      ...params: ParamsArgs<InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TKey> & string>>,
    ];
  }[LeafPaths<TCatalog>]
): TypedIntlError<LeafPaths<TCatalog>>;
/**
 * Create a form error descriptor for a custom code that is not checked against a catalog.
 *
 * @param code - Custom error code.
 * @param args - Params, when `TParams` is given.
 * @returns `{ code, params? }`.
 * @example
 * ```ts
 * tiError<"checkout.card_declined", { brand: string }>("checkout.card_declined", { brand: "Visa" });
 * ```
 */
export function tiError<
  TCode extends string,
  TParams extends Record<string, unknown> | undefined = undefined,
>(
  code: TCode,
  ...args: TParams extends undefined ? [] : [params: TParams]
): TypedIntlError<TCode, TParams>;
export function tiError(...args: readonly unknown[]): TypedIntlError {
  // The registry overload passes the registry first; it is only used for typing.
  const [code, params] = isObj(args[0]) ? args.slice(1) : args;
  return isObj(params) ? { code: String(code), params } : { code: String(code) };
}

/**
 * Alias of {@link tiError}, named after the {@link TypedIntlError} it returns.
 *
 * @see tiError
 */
export const typedIntlError: typeof tiError = tiError;

/**
 * Make params JSON-safe: BigInt becomes a decimal string and Date becomes an ISO string
 * (invalid Date becomes null). NaN/Infinity become null and `undefined` object values are
 * dropped, per JSON semantics. Own `__proto__` keys are dropped.
 */
function toJsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (Array.isArray(value)) return value.map((item) => toJsonSafe(item));
  if (isObj(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      // Assigning an own `__proto__` key would swap `out`'s prototype instead of copying it.
      if (key !== "__proto__") out[key] = toJsonSafe(value[key]);
    }
    return out;
  }
  return value;
}

/**
 * Encode a TypedIntlError into a `\u001Eti:` string for string-only channels
 * (params are JSON-normalized, see `toJsonSafe`).
 *
 * @param error - Error to encode.
 * @returns The encoded string; decode it with {@link decodeError}.
 */
export const encodeError = (error: TypedIntlError): string =>
  TI_PREFIX +
  JSON.stringify(error.params === undefined ? error.code : [error.code, toJsonSafe(error.params)]);

/**
 * Decode a `\u001Eti:`-encoded string back into a TypedIntlError, or undefined for plain strings.
 *
 * @param raw - Any value; non-strings and unprefixed strings yield `undefined`.
 * @returns The decoded error, or `undefined` when `raw` is not a valid encoded error.
 */
export function decodeError(raw: unknown): TypedIntlError | undefined {
  if (typeof raw !== "string" || !raw.startsWith(TI_PREFIX)) return undefined;
  const json = raw.slice(TI_PREFIX.length);
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed === "string") return { code: parsed };
    if (Array.isArray(parsed) && typeof parsed[0] === "string") {
      return isObj(parsed[1]) ? { code: parsed[0], params: parsed[1] } : { code: parsed[0] };
    }
    return undefined;
  } catch {
    // Malformed JSON after the prefix is treated as a plain string.
    return undefined;
  }
}
