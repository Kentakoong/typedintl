import { isObj } from "@typedintl/shared";
import { TRANSPORT_CODES, TRANSPORT_DOMAINS } from "./transport.js";
import { DEFAULT_SURFACES } from "./validate.js";

/** JSON Schema id of the registry format. */
export const REGISTRY_SCHEMA_URL = "https://typedintl.dev/schema/errors-registry-1.json";

/** Options for {@link toRegistryJson}. */
export interface RegistryJsonOptions {
  /**
   * Public projection: strips `description`, domain `owner`, `extensions` and codes with
   * `visibility: "internal"`.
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

const CODE_DEFAULTS = { origin: "server", retryable: false, safeDetails: false, surface: "toast" };

/**
 * An empty map without a prototype: a `__proto__` key stays an own property (validation then
 * reports it) and `constructor` or `prototype` never resolve to `Object.prototype` members.
 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.create(null) is typed any; the map starts empty
const map = <TValue>(): Record<string, TValue> => Object.create(null) as Record<string, TValue>;

function sortKeys(value: Record<string, Json>): Record<string, Json> {
  const out = map<Json>();
  for (const key of Object.keys(value).toSorted()) {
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

function normalizeDomains(raw: unknown, isPublic: boolean): Record<string, unknown>[] {
  const list: readonly unknown[] = Array.isArray(raw) ? raw : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of [...list, ...TRANSPORT_DOMAINS]) {
    const domain: unknown = typeof entry === "string" ? { id: entry } : entry;
    if (isObj(domain) && typeof domain["id"] === "string" && !byId.has(domain["id"])) {
      byId.set(domain["id"], isPublic ? omit(domain, ["owner", "description"]) : domain);
    }
  }
  return [...byId.values()].toSorted((left, right) =>
    String(left["id"]).localeCompare(String(right["id"])),
  );
}

function normalizeCodes(raw: unknown, isPublic: boolean): Record<string, unknown> {
  const out = map<unknown>();
  const all: Record<string, unknown> = { ...TRANSPORT_CODES, ...(isObj(raw) ? raw : {}) };
  for (const code of Object.keys(all).toSorted()) {
    const def = all[code];
    if (!isObj(def) || (isPublic && def["visibility"] === "internal")) continue;
    const full = { ...CODE_DEFAULTS, params: {}, ...def };
    out[code] = isPublic
      ? {
          ...omit(full, ["description"]),
          params: stripParams(isObj(full.params) ? full.params : {}),
        }
      : full;
  }
  return out;
}

function normalizeRetired(raw: unknown): unknown[] {
  const list = Array.isArray(raw) ? raw.filter((entry) => isObj(entry)) : [];
  return list.toSorted((left, right) => String(left["code"]).localeCompare(String(right["code"])));
}

/**
 * Canonical JSON projection of a registry (`typedintl/errors-registry@1`): sorted keys, defaults
 * filled in (`origin`, `surface`, `retryable`, `safeDetails`, `params`), domains as objects,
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
  const projection: Record<string, unknown> = {
    $schema: REGISTRY_SCHEMA_URL,
    name: source["name"],
    version: source["version"],
    typeBase: source["typeBase"],
    surfaces: source["surfaces"] ?? DEFAULT_SURFACES,
    domains: normalizeDomains(source["domains"], isPublic),
    enums: source["enums"] ?? {},
    codes: normalizeCodes(source["codes"], isPublic),
    retired: normalizeRetired(source["retired"]),
    extensions: isPublic ? undefined : source["extensions"],
  };
  const out = map<Json>();
  for (const [key, value] of Object.entries(projection)) {
    const json = toJson(value);
    if (json !== undefined) out[key] = json;
  }
  return sortKeys(out);
}
