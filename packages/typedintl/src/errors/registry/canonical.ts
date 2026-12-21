import { isObj } from "@typedintl/shared";
import { DEFAULT_SURFACES } from "../define.js";
import { TRANSPORT_CODES, TRANSPORT_DOMAINS } from "./transport.js";

/** JSON Schema id of the registry format: the schema file of the published `@typedintl/core` package. */
export const REGISTRY_SCHEMA_URL =
  "https://unpkg.com/@typedintl/core/schema/errors-registry-1.json";

/** Options for {@link toRegistryJson}. */
export interface RegistryJsonOptions {
  /**
   * Public projection: strips `description`, domain `owner`, `extensions`, the codes' vendor
   * fields (`x-*`), codes with
   * `visibility: "internal"` (and the domains and enums only they use), deprecation and
   * retirement `reason`s, and `deprecated.replacedBy` pointing at a code it strips. The result
   * still validates.
   */
  readonly public?: boolean | undefined;
}

/** A JSON value. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };
type Json = JsonValue;
/** The canonical registry JSON document. */
export type RegistryJson = { readonly [key: string]: JsonValue };

/** A vendor field of a code: `x-` and at least one more character (`x-acme`). */
const VENDOR_KEY_RE = /^x-./u;

/**
 * Whether `key` is a code's vendor field (`x-*`): passed through like the top-level
 * `extensions`, never interpreted, left out of the contract hash and of the public projection.
 *
 * @param key - A code field name.
 * @returns `true` for `x-` followed by at least one character.
 */
export const isVendorKey = (key: string): boolean => VENDOR_KEY_RE.test(key);

const CODE_DEFAULTS = { origin: "server", retryable: false, safeDetails: false, surface: "toast" };

/**
 * An empty map without a prototype: a `__proto__` key stays an own property (validation then
 * reports it) and `constructor` or `prototype` never resolve to `Object.prototype` members.
 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.create(null) is typed any; the map starts empty
const map = <TValue>(): Record<string, TValue> => Object.create(null) as Record<string, TValue>;

/**
 * Code-unit order of strings. Never `localeCompare`: the canonical form (and the contract hash
 * computed from it) must not depend on the host's ICU locale.
 *
 * @param left - First string.
 * @param right - Second string.
 * @returns Negative, zero or positive, as `Array.prototype.sort` expects.
 */
function compareCodeUnits(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function sortKeys(value: Record<string, Json>): Record<string, Json> {
  const out = map<Json>();
  for (const key of Object.keys(value).toSorted(compareCodeUnits)) {
    const entry = value[key];
    if (entry !== undefined) out[key] = entry;
  }
  return out;
}

/** Plain JSON copy with sorted keys; functions (the `optional()` builders) and `undefined` are dropped. */
function toJson(value: unknown): Json | undefined {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (Array.isArray(value)) return value.map((item: unknown) => toJson(item) ?? null);
  if (!isObj(value)) return undefined;
  const out = map<Json>();
  for (const [key, entry] of Object.entries(value)) {
    const json = toJson(entry);
    if (json !== undefined) out[key] = json;
  }
  return sortKeys(out);
}

/** Copy of `value` without the given keys. */
function omit(value: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out = map<unknown>();
  for (const [key, entry] of Object.entries(value)) {
    if (!keys.includes(key)) out[key] = entry;
  }
  return out;
}

/** Param definition without `description` (recursively through `of` and `fields`). */
function stripParam(def: unknown): unknown {
  if (!isObj(def)) return def;
  const out = omit(def, ["description"]);
  if (isObj(def["of"])) out["of"] = stripParam(def["of"]);
  if (isObj(def["fields"])) out["fields"] = stripParams(def["fields"]);
  return out;
}

function stripParams(params: Record<string, unknown>): Record<string, unknown> {
  const out = map<unknown>();
  for (const [name, def] of Object.entries(params)) out[name] = stripParam(def);
  return out;
}

/** First segment of a code (its domain). */
const domainOf = (code: string): string => code.split(".", 1)[0] ?? "";

function normalizeDomains(
  raw: unknown,
  isPublic: boolean,
  codes: Record<string, unknown>,
): Record<string, unknown>[] {
  const list: readonly unknown[] = Array.isArray(raw) ? raw : [];
  const used = new Set(Object.keys(codes).map((code) => domainOf(code)));
  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of [...list, ...TRANSPORT_DOMAINS]) {
    const domain: unknown = typeof entry === "string" ? { id: entry } : entry;
    if (isObj(domain) && typeof domain["id"] === "string" && !byId.has(domain["id"])) {
      byId.set(domain["id"], isPublic ? omit(domain, ["owner", "description"]) : domain);
    }
  }
  // The public projection declares only the domains of its (public) codes.
  return [...byId.values()]
    .filter((domain) => !isPublic || used.has(String(domain["id"])))
    .toSorted((left, right) => compareCodeUnits(String(left["id"]), String(right["id"])));
}

/** Adds the enum names a param definition references (through list items and object fields). */
function collectEnumRefs(def: unknown, out: Set<string>): void {
  if (!isObj(def)) return;
  if (def["type"] === "enum" && typeof def["enum"] === "string") out.add(def["enum"]);
  collectEnumRefs(def["of"], out);
  if (isObj(def["fields"])) {
    for (const field of Object.values(def["fields"])) collectEnumRefs(field, out);
  }
}

/** A string list is a set: sorted copy. Anything else is kept as is (validation reports it). */
function sortedSet(value: unknown): unknown {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return value;
  return value.toSorted(compareCodeUnits);
}

/**
 * Enums with sorted values; the public projection keeps only those its codes and context params
 * reference.
 */
function normalizeEnums(
  raw: unknown,
  isPublic: boolean,
  codes: Record<string, unknown>,
  context: unknown,
): unknown {
  if (!isObj(raw)) return raw;
  const used = new Set<string>();
  for (const def of Object.values(codes)) {
    if (isObj(def) && isObj(def["params"])) {
      for (const param of Object.values(def["params"])) collectEnumRefs(param, used);
    }
  }
  if (isObj(context)) for (const param of Object.values(context)) collectEnumRefs(param, used);
  const out = map<unknown>();
  for (const [name, values] of Object.entries(raw)) {
    if (!isPublic || used.has(name)) out[name] = sortedSet(values);
  }
  return out;
}

/**
 * Public deprecation notice: no `reason`, and no `replacedBy` pointing outside the public codes
 * (it would leak an internal code, and the projection would not validate).
 */
function publicDeprecation(deprecated: unknown, codes: Record<string, unknown>): unknown {
  if (!isObj(deprecated)) return deprecated;
  const target = deprecated["replacedBy"];
  const keep = typeof target === "string" && Object.hasOwn(codes, target);
  return omit(deprecated, keep ? ["reason"] : ["reason", "replacedBy"]);
}

function normalizeCodes(raw: unknown, isPublic: boolean): Record<string, unknown> {
  const out = map<Record<string, unknown>>();
  const all: Record<string, unknown> = { ...TRANSPORT_CODES, ...(isObj(raw) ? raw : {}) };
  for (const code of Object.keys(all).toSorted(compareCodeUnits)) {
    const def = all[code];
    if (!isObj(def) || (isPublic && def["visibility"] === "internal")) continue;
    const full = { ...CODE_DEFAULTS, params: {}, ...def };
    out[code] = isPublic
      ? {
          ...omit(full, ["description", ...Object.keys(full).filter((key) => isVendorKey(key))]),
          params: stripParams(isObj(full.params) ? full.params : {}),
        }
      : full;
  }
  if (isPublic) {
    for (const def of Object.values(out)) {
      if (def["deprecated"] !== undefined) {
        def["deprecated"] = publicDeprecation(def["deprecated"], out);
      }
    }
  }
  return out;
}

/** Context params (descriptions stripped in the public projection); `undefined` when there are none. */
function normalizeContext(raw: unknown, isPublic: boolean): unknown {
  if (raw === undefined || (isObj(raw) && Object.keys(raw).length === 0)) return undefined;
  return isPublic && isObj(raw) ? stripParams(raw) : raw;
}

/** Retired entries sorted by code; the public projection drops their `reason`. */
function normalizeRetired(raw: unknown, isPublic: boolean): unknown[] {
  const list = Array.isArray(raw) ? raw.filter((entry) => isObj(entry)) : [];
  return list
    .map((entry) => (isPublic ? omit(entry, ["reason"]) : entry))
    .toSorted((left, right) => compareCodeUnits(String(left["code"]), String(right["code"])));
}

/**
 * Canonical JSON projection of a registry (`typedintl/errors-registry@1`): sorted keys, sets
 * sorted (`surfaces`, enum values, domains by id, retired by code; code-unit order, independent
 * of the host locale), defaults filled in (`origin`, `surface`, `retryable`, `safeDetails`,
 * `params`), domains as objects, context params only when there are any,
 * transport codes and domains included (as `defineErrors` merges them), `extends` already merged. Use it to serve
 * `/.well-known/errors.registry.json` or to share the contract with other languages; the CLI's
 * `gen errors --lang json` writes it.
 *
 * @param registry - A registry from `defineErrors`, or a plain registry object.
 * @param options - `public` strips documentation, owners, extensions and internal codes.
 * @returns The canonical JSON value.
 */
export function toRegistryJson(registry: unknown, options: RegistryJsonOptions = {}): RegistryJson {
  const source = isObj(registry) ? registry : {};
  const isPublic = options.public === true;
  const codes = normalizeCodes(source["codes"], isPublic);
  const projection: Record<string, unknown> = {
    $schema: REGISTRY_SCHEMA_URL,
    name: source["name"],
    version: source["version"],
    typeBase: source["typeBase"],
    surfaces: sortedSet(source["surfaces"] ?? DEFAULT_SURFACES),
    domains: normalizeDomains(source["domains"], isPublic, codes),
    enums: normalizeEnums(source["enums"] ?? {}, isPublic, codes, source["context"]),
    codes,
    // Absent unless the registry has context params, so other registries hash as before.
    context: normalizeContext(source["context"], isPublic),
    retired: normalizeRetired(source["retired"], isPublic),
    extensions: isPublic ? undefined : source["extensions"],
  };
  const out = map<Json>();
  for (const [key, value] of Object.entries(projection)) {
    const json = toJson(value);
    if (json !== undefined) out[key] = json;
  }
  return sortKeys(out);
}
