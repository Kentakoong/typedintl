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
