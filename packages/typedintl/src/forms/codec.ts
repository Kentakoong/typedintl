import type { InferSyntaxParams, LeafPaths, LookupPath, ParamsArgs } from "../core/types.js";
import type { TypedIntlError } from "./types.js";

export const TI_PREFIX = "\u001Eti:";

/** Create a typed form error descriptor directly against a catalog or custom code. */
export function tiError<TCatalog, TSyntaxId extends string = "simple">(
  ...args: {
    [K in LeafPaths<TCatalog>]: [
      code: K,
      ...params: ParamsArgs<InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, K> & string>>,
    ];
  }[LeafPaths<TCatalog>]
): TypedIntlError<LeafPaths<TCatalog>>;
export function tiError<
  TCode extends string,
  TParams extends Record<string, unknown> | undefined = undefined,
>(
  code: TCode,
  ...args: TParams extends undefined ? [] : [params: TParams]
): TypedIntlError<TCode, TParams>;
export function tiError(code: string, params?: Record<string, unknown>): TypedIntlError {
  return params ? { code, params } : { code };
}

/** Losslessly encode a TypedIntlError into a `\u001Eti:` string for string-only channels. */
export const encodeError = (e: TypedIntlError): string =>
  TI_PREFIX + JSON.stringify(e.params === undefined ? e.code : [e.code, e.params]);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

/** Decode a `\u001Eti:`-encoded string back into a TypedIntlError, or undefined for plain strings. */
export function decodeError(raw: unknown): TypedIntlError | undefined {
  if (typeof raw !== "string" || !raw.startsWith(TI_PREFIX)) return undefined;
  const b = raw.slice(4);
  try {
    const p: unknown = JSON.parse(b);
    if (typeof p === "string") return { code: p };
    if (Array.isArray(p) && typeof p[0] === "string") {
      return isPlainRecord(p[1]) ? { code: p[0], params: p[1] } : { code: p[0] };
    }
    return undefined;
  } catch {
    return b.length > 0 ? { code: b } : undefined;
  }
}
