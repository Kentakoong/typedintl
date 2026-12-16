import { dset } from "dset";

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Matches a `{name}` placeholder; group 1 is the name. Global: use with `replaceAll` / `matchAll`. */
export const PLACEHOLDER_RE = /\{([^{}]+)\}/gu;

/**
 * Reject keys that can cause prototype pollution or prototype chain lookups.
 *
 * @param key - Property key to check.
 * @returns `false` for `__proto__`, `constructor` and `prototype`; `true` for other strings and numbers.
 */
export const isSafeKey = (key: PropertyKey): boolean =>
  typeof key === "string" ? !UNSAFE_KEYS.has(key) : typeof key === "number";

/**
 * Narrow to a non-null, non-array object.
 *
 * @param value - Value to test.
 * @returns `true` for plain-ish objects.
 */
export const isObj = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Narrow an unknown array without collapsing elements to `any`.
 *
 * @param value - Value to test.
 * @returns `true` for arrays.
 */
export const isArr = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/**
 * Return the value when it is a string.
 *
 * @param value - Value to test.
 * @returns The string, or `undefined` for anything else.
 */
export const str = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/**
 * Convert a primitive value (excluding objects/symbols) into a display string.
 *
 * @param value - Value to convert.
 * @returns The string form of strings, numbers, booleans and bigints; `undefined` otherwise.
 */
export const primitiveStr = (value: unknown): string | undefined => {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return undefined;
};

/** Canonical decimal: optional minus, no leading zeros, optional fraction (`-12`, `3.5`). */
const NUMERIC_STR_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u;

/**
 * Read a number where one is required: finite numbers as-is, canonical decimal strings
 * (`"42"`, `"-3.5"`, as sent by servers) converted. Padded, hex, exponent or blank strings do not count.
 *
 * @param value - Value to convert.
 * @returns The finite number, or `undefined`.
 */
export const toFiniteNumber = (value: unknown): number | undefined => {
  const num = typeof value === "string" && NUMERIC_STR_RE.test(value) ? Number(value) : value;
  return typeof num === "number" && Number.isFinite(num) ? num : undefined;
};

/**
 * Narrow a value to a callable tag/callback function.
 *
 * @param value - Value to test.
 * @returns `true` for functions.
 */
export const isFn = (value: unknown): value is (...args: readonly unknown[]) => unknown =>
  typeof value === "function";

/**
 * Own-property read that never reaches the prototype chain.
 *
 * `Object.hasOwn` already rules out inherited members, so own `constructor` and `prototype`
 * keys (legitimate catalog or param names) are readable. `__proto__` is still refused as
 * defense in depth: an own `__proto__` data property only exists on objects built from
 * untrusted JSON, and merges drop it anyway. Writes must keep using {@link isSafeKey}.
 *
 * @param record - Object to read from; `null`/`undefined` yield `undefined`.
 * @param key - Property name.
 * @returns The own value, or `undefined` when missing, inherited, or `__proto__`.
 * @example
 * ```ts
 * own({ constructor: "Builder" }, "constructor"); // "Builder"
 * own({}, "constructor"); // undefined (inherited, not own)
 * ```
 */
export const own = (
  record: Readonly<Record<string, unknown>> | undefined | null,
  key: string,
): unknown =>
  record != null && key !== "__proto__" && Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * Safely set a nested property along `path`, rejecting any prototype-polluting segment.
 *
 * @param target - Object to mutate.
 * @param path - Path segments; intermediate containers are created as needed.
 * @param value - Value to assign.
 * @returns `true` when set; `false` for an empty path or an unsafe segment (nothing is written).
 */
export function safeSet(
  target: Record<string, unknown>,
  path: readonly (string | number)[],
  value: unknown,
): boolean {
  if (path.length === 0) return false;
  for (const segment of path) {
    if (!isSafeKey(String(segment))) return false;
  }
  dset(target, [...path], value);
  return true;
}

/**
 * Whether every key of `value`'s nested plain objects passes {@link isSafeKey}, checked in place
 * (no allocation). Arrays are not walked: {@link mergeObj} copies them without sanitizing either.
 *
 * @param value - Object to check.
 * @returns `true` when `mergeObj({}, value)` would drop nothing.
 */
export function isSafeTree(value: Record<string, unknown>): boolean {
  // `Object.keys` and inline comparisons: ~2x faster than `for...in` + `hasOwn` + a Set lookup on
  // an 8k-key catalog. Same keys as `mergeObj` reads (own, enumerable, string).
  for (const key of Object.keys(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") return false;
    const child = value[key];
    if (isObj(child) && !isSafeTree(child)) return false;
  }
  return true;
}

/**
 * Immutable deep merge of plain objects: nested objects merge recursively, arrays and
 * other values from `source` replace those in `target`, and unsafe keys are skipped.
 *
 * @param target - Base object.
 * @param source - Object whose values win on conflict.
 * @returns A new merged object; inputs are not mutated.
 */
export function mergeObj(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const input of [target, source]) {
    for (const key of Object.keys(input)) {
      if (!isSafeKey(key)) continue;
      const value = input[key];
      const previous = Object.hasOwn(out, key) ? out[key] : undefined;
      if (isObj(value)) out[key] = mergeObj(isObj(previous) ? previous : {}, value);
      else out[key] = isArr(value) ? [...value] : value;
    }
  }
  return out;
}
