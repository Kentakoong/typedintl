import { dset } from "dset";
import { toMerged } from "es-toolkit/object";

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Reject keys that can cause prototype pollution or prototype chain lookups. */
export const isSafeKey = (key: PropertyKey): boolean =>
  typeof key === "string" ? !UNSAFE_KEYS.has(key) : typeof key === "number";

export const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Safe own-property lookup that blocks `__proto__`, `constructor`, `prototype`, and inherited keys. */
export const own = <T = unknown>(
  obj: Readonly<Record<string, unknown>> | undefined | null,
  key: string,
): T | undefined =>
  obj != null && isSafeKey(key) && Object.hasOwn(obj, key) ? (obj[key] as T) : undefined;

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
  dset(target, path as (string | number)[], value);
  return true;
}

function sanitizeValue(v: unknown): unknown {
  if (!isObj(v)) return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v)) {
    if (isSafeKey(k)) {
      out[k] = sanitizeValue(v[k]);
    }
  }
  return out;
}

/** Deep-merge plain objects via `es-toolkit/object` (`toMerged`) after stripping unsafe keys. */
export function mergeObj(
  t: Record<string, unknown>,
  s: Record<string, unknown>,
): Record<string, unknown> {
  return toMerged(
    sanitizeValue(t) as Record<string, unknown>,
    sanitizeValue(s) as Record<string, unknown>,
  );
}
