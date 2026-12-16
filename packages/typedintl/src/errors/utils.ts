import { isObj, isSafeKey, parseFieldPath, str } from "@typedintl/shared";
import type { NormalizedFieldError } from "./types.js";

/**
 * Copies safe, non-function entries from a wire `params` object. Values keep their wire types:
 * numeric strings stay strings (an `orderId` of `"1234567"` must not render as `1,234,567`); the
 * ICU syntax converts canonical numeric strings where a number is needed (plural, number).
 *
 * @param raw - Untrusted params value from the wire; non-objects yield `{}`.
 * @returns A fresh params object without prototype-polluting keys.
 */
export function copyParams(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (isObj(raw)) {
    for (const key of Object.keys(raw)) {
      // Skip `__proto__` / `constructor` style keys so wire data cannot pollute prototypes.
      if (!isSafeKey(key)) continue;
      const value = raw[key];
      if (typeof value !== "function") out[key] = value;
    }
  }
  return out;
}

/**
 * Request and support ids from the wire: letters, digits, `_`, `.`, `:`, `/` and `-`, 1 to 128 of
 * them (`/` for a problem `instance` path such as `/requests/req_1`).
 */
const WIRE_ID_RE = /^[\w.:/-]{1,128}$/u;

/**
 * A request or support id from the wire, or `undefined` when it is not one: an id longer than 128
 * characters or with other characters (spaces, markup, control characters) is dropped, so a
 * response cannot put arbitrary text where the page shows a support reference.
 *
 * @param value - Untrusted id.
 * @returns The id, or `undefined`.
 */
export const wireId = (value: unknown): string | undefined =>
  typeof value === "string" && WIRE_ID_RE.test(value) ? value : undefined;

/**
 * A wire `retryAfter` in whole seconds: a non-negative finite number, rounded up and capped at
 * `Number.MAX_SAFE_INTEGER` (so `1e300` cannot reach a timer or a date computation); `undefined`
 * for anything else.
 *
 * @param value - Untrusted seconds.
 * @returns The seconds, or `undefined`.
 */
export const retrySeconds = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.min(Math.ceil(value), Number.MAX_SAFE_INTEGER)
    : undefined;

/** One `{ path | field | name, code, message | reason, params }` item. */
function normalizeFieldItem(item: Record<string, unknown>): NormalizedFieldError {
  return {
    path: parseFieldPath(item["path"] ?? item["field"] ?? item["name"]),
    code: str(item["code"]),
    message: str(item["message"] ?? item["reason"]),
    params: isObj(item["params"]) ? item["params"] : undefined,
  };
}

/** One `"a.b": "message" | { code, message, params }` record entry; `undefined` when unusable. */
function normalizeRecordEntry(key: string, value: unknown): NormalizedFieldError | undefined {
  const path = parseFieldPath(key);
  if (typeof value === "string") return { path, message: value };
  if (!isObj(value)) return undefined;
  return {
    path,
    code: str(value["code"]),
    message: str(value["message"] ?? value["reason"]),
    params: isObj(value["params"]) ? value["params"] : undefined,
  };
}

/**
 * Normalizes `fields` payloads, either an array of `{ path | field | name, code, message | reason }`
 * items or a `{ "a.b": "message" | { code, message, params } }` record.
 *
 * @param raw - Untrusted fields value from the wire.
 * @returns Normalized field errors, or `undefined` when nothing usable was found.
 */
export function normalizeFields(raw: unknown): NormalizedFieldError[] | undefined {
  const out: NormalizedFieldError[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isObj(item)) out.push(normalizeFieldItem(item));
    }
  } else if (isObj(raw)) {
    for (const key of Object.keys(raw)) {
      if (!isSafeKey(key)) continue;
      const entry = normalizeRecordEntry(key, raw[key]);
      if (entry) out.push(entry);
    }
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Wraps a user callback so it never throws (diagnostics and hooks are best effort).
 *
 * @param fn - The callback, if any.
 * @returns A function that calls `fn` and returns `undefined` when it throws or is missing.
 */
export function guarded<TArgs extends unknown[], TResult>(
  fn: ((...args: TArgs) => TResult) | undefined,
): (...args: TArgs) => TResult | undefined {
  return (...args) => {
    try {
      return fn?.(...args);
    } catch {
      return undefined;
    }
  };
}

/**
 * The registry code a `domain` + `reason` pair names: `reason` when it is a registry code, else
 * `<domain>.<reason in lower case>` when that is one (gRPC `ErrorInfo`: `auth` + `EXPIRED`).
 *
 * @param codes - Registry codes.
 * @param code - Code or reason from the wire.
 * @param domain - Error domain from the wire.
 * @returns The registry code, else `code` unchanged.
 */
export function domainCode(
  codes: object,
  code: string | undefined,
  domain: string | undefined,
): string | undefined {
  if (code === undefined || domain === undefined || Object.hasOwn(codes, code)) return code;
  const scoped = `${domain}.${code.toLowerCase()}`;
  return Object.hasOwn(codes, scoped) ? scoped : code;
}
