import { dset } from "dset";
import { toMerged } from "es-toolkit/object";

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Reject keys that can cause prototype pollution or prototype chain lookups. */
export const isSafeKey = (key: PropertyKey): boolean =>
  typeof key === "string" ? !UNSAFE_KEYS.has(key) : typeof key === "number";

export const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Narrow an unknown array without collapsing elements to `any`. */
export const isArr = (v: unknown): v is readonly unknown[] => Array.isArray(v);

export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Convert a primitive value (excluding objects/symbols) into a display string. */
export const primitiveStr = (v: unknown): string | undefined => {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") {
    return String(v);
  }
  return undefined;
};

/** Narrow a value to a callable tag/callback function. */
export const isFn = (v: unknown): v is (...args: readonly unknown[]) => unknown =>
  typeof v === "function";

/** Safe own-property lookup that blocks `__proto__`, `constructor`, `prototype`, and inherited keys. */
export const own = (
  obj: Readonly<Record<string, unknown>> | undefined | null,
  key: string,
): unknown => (obj != null && isSafeKey(key) && Object.hasOwn(obj, key) ? obj[key] : undefined);

/** Safely set a nested property along `path`, rejecting any prototype-polluting segment. */
export function safeSet(
  target: Record<string, unknown>,
  path: readonly (string | number)[],
  value: unknown,
): boolean {
  if (path.length === 0) return false;
  for (const seg of path) {
    if (!isSafeKey(String(seg))) return false;
  }
  dset(target, [...path], value);
  return true;
}

function sanitizeObj(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) {
    if (!isSafeKey(k)) continue;
    const val = obj[k];
    out[k] = isObj(val) ? sanitizeObj(val) : val;
  }
  return out;
}

/** Deep-merge plain objects via `es-toolkit/object` (`toMerged`) after stripping unsafe keys. */
export function mergeObj(
  t: Record<string, unknown>,
  s: Record<string, unknown>,
): Record<string, unknown> {
  return toMerged(sanitizeObj(t), sanitizeObj(s));
}
