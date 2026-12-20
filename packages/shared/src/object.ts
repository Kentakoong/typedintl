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
 * `Object.hasOwn` already rules out inherited members, so an own `constructor` or `prototype`
 * (a param name, or a key of a catalog passed to `createIntl` directly, which is not scanned) is
 * readable. Catalogs may not use those keys: the build plugins refuse `__proto__`, `constructor`
 * and `prototype` in every catalog they see, and loaded catalogs drop them (see
 * {@link isSafeTree}). `__proto__` is refused here too, as defense in depth: an own `__proto__`
 * data property only exists on objects built from untrusted JSON. Writes must keep using
 * {@link isSafeKey}.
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
 * Deepest nesting {@link isSafeTree} accepts and {@link mergeObj} copies. Catalogs nest a few
 * levels; past this, a loader's result is not a catalog (or is cyclic), and recursing further could
 * overflow the stack.
 */
export const MAX_TREE_DEPTH = 64;

/**
 * Whether every key of `value`'s nested plain objects passes {@link isSafeKey}, checked in place
 * (no allocation). Arrays are not walked: {@link mergeObj} copies them without sanitizing either.
 * A tree nested deeper than {@link MAX_TREE_DEPTH} (a cyclic one included) is not safe.
 *
 * @param value - Object to check.
 * @param depth - Nesting level of `value` (internal).
 * @returns `true` when `mergeObj({}, value)` would drop nothing.
 */
export function isSafeTree(value: Record<string, unknown>, depth = 0): boolean {
  if (depth > MAX_TREE_DEPTH) return false;
  // `Object.keys` and inline comparisons: ~2x faster than `for...in` + `hasOwn` + a Set lookup on
  // an 8k-key catalog. Same keys as `mergeObj` reads (own, enumerable, string).
  for (const key of Object.keys(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") return false;
    const child = value[key];
    if (isObj(child) && !isSafeTree(child, depth + 1)) return false;
  }
  return true;
}

/** {@link mergeObj} below the objects in `path` (its ancestors, to cut cycles). */
function mergeBelow(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  path: object[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const input of [target, source]) {
    for (const key of Object.keys(input)) {
      if (!isSafeKey(key)) continue;
      const value = input[key];
      if (isObj(value)) {
        // A cycle, or nesting past the bound, is dropped (and never recursed into).
        if (path.length > MAX_TREE_DEPTH || path.includes(value)) continue;
        const previous = Object.hasOwn(out, key) ? out[key] : undefined;
        path.push(value);
        out[key] = mergeBelow(isObj(previous) ? previous : {}, value, path);
        path.pop();
      } else out[key] = isArr(value) ? [...value] : value;
    }
  }
  return out;
}

/**
 * Immutable deep merge of plain objects: nested objects merge recursively, arrays and
 * other values from `source` replace those in `target`, and unsafe keys are skipped. Objects
 * nested deeper than {@link MAX_TREE_DEPTH}, and an object inside itself (a cycle), are dropped.
 *
 * @param target - Base object.
 * @param source - Object whose values win on conflict.
 * @returns A new merged object; inputs are not mutated.
 */
export function mergeObj(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  return mergeBelow(target, source, [source]);
}

/**
 * Marks a params object whose values the caller checks itself (the error resolver renders an API's
 * params and reports what is missing): `createIntl`'s development param check skips the call.
 * `Symbol.for`, so it works across copies of the package.
 */
export const UNCHECKED_PARAMS: unique symbol = /* @__PURE__ */ Symbol.for(
  "typedintl.uncheckedParams",
);

/** How many {@link quietly} calls are running: renders checking a message report nothing. */
let quiet = 0;

/** Whether a {@link quietly} call is running. */
export const isQuiet = (): boolean => quiet > 0;

/**
 * Runs `run` (synchronous) with `t()` reporting no misses: the error client renders a message
 * several times to tell what it depends on, and only the render it keeps may report.
 */
export function quietly<TResult>(run: () => TResult): TResult {
  quiet++;
  try {
    return run();
  } finally {
    quiet--;
  }
}
