import { isObj, isSafeKey } from "@typedintl/shared";
import type { CodeDef, ParamDef, ParamType, RegistryLike } from "./types.js";

/** RFC 3339 UTC timestamp; the date part is checked by `isValidDate`. Hours 00-23, no leap second. */
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?Z$/u;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const CURRENCY_RE = /^[A-Z]{3}$/u;

/** An enum value outside the registry's values, kept as is and reported. */
export interface UnknownEnum {
  /** Param name (dotted for list items, e.g. `items.0.kind`). */
  readonly param: string;
  /** Enum name. */
  readonly enum: string;
  /** The value the server sent. */
  readonly value: string;
}

/** Outcome of decoding the params of one code. */
export interface DecodedParams {
  /** Declared params that decoded (unknown extras are dropped). */
  readonly params: Record<string, unknown>;
  /** Names of required params that are missing or ill-typed, and of optional params that are ill-typed. */
  readonly invalid: readonly string[];
  /** Enum values the registry does not know (they do not degrade). */
  readonly unknownEnums: readonly UnknownEnum[];
}

/** The declared values of each enum of a registry, as sets (see {@link enumSets}). */
export type EnumSets = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * The declared values of each enum, built once per registry by `createProblems`.
 *
 * @param registry - Registry providing enums.
 * @returns A set of values per enum name.
 */
export const enumSets = (registry: RegistryLike): EnumSets =>
  new Map(Object.entries(registry.enums).map(([name, values]) => [name, new Set(values)]));

interface DecodeEnv {
  readonly enums: RegistryLike["enums"];
  readonly unknownEnums: UnknownEnum[];
  /**
   * Set when encoding (server side): an enum value outside its declared values is invalid, as the
   * generated Go and Python runtimes treat it. Decoding (client side) keeps and reports it instead,
   * so a newer server's values still render.
   */
  readonly declared?: EnumSets | undefined;
}

/** `YYYY-MM-DD` naming a real calendar day (no February 30), years 0000 to 9999. */
function isValidDate(value: string): boolean {
  const time = DATE_RE.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN;
  // Engines that roll an out-of-range day over (to March 2) fail the round trip.
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

const isNonNegativeInt = (value: unknown): boolean =>
  Number.isSafeInteger(value) && Number(value) >= 0;

const INVALID = Symbol("invalid");
type Checked = unknown;

function decodeEnum(def: ParamDef, value: unknown, name: string, env: DecodeEnv): Checked {
  if (typeof value !== "string") return INVALID;
  const enumName = def.enum ?? "";
  if (env.declared) return env.declared.get(enumName)?.has(value) === true ? value : INVALID;
  const values = Object.hasOwn(env.enums, enumName) ? env.enums[enumName] : undefined;
  if (values?.includes(value) !== true)
    env.unknownEnums.push({ param: name, enum: enumName, value });
  return value;
}

function decodeObject(def: ParamDef, value: unknown, name: string, env: DecodeEnv): Checked {
  if (!isObj(value)) return INVALID;
  const out: Record<string, unknown> = {};
  for (const [field, fieldDef] of Object.entries(def.fields ?? {})) {
    const raw = value[field];
    if (raw === undefined) {
      if (fieldDef.optional !== true) return INVALID;
      continue;
    }
    const decoded = decodeValue(fieldDef, raw, `${name}.${field}`, env);
    if (decoded === INVALID) return INVALID;
    out[field] = decoded;
  }
  return out;
}

function decodeList(def: ParamDef, value: unknown, name: string, env: DecodeEnv): Checked {
  const itemDef = def.of;
  if (!Array.isArray(value) || !itemDef) return INVALID;
  const items = value.map((item: unknown, index) =>
    decodeValue(itemDef, item, `${name}.${index}`, env),
  );
  return items.includes(INVALID) ? INVALID : items;
}

/** `{ amountMinor, currency }` only: other properties of the object never pass through. */
function decodeMoney(_def: ParamDef, value: unknown): Checked {
  if (!isObj(value)) return INVALID;
  const { amountMinor, currency } = value;
  return Number.isSafeInteger(amountMinor) &&
    typeof currency === "string" &&
    CURRENCY_RE.test(currency)
    ? { amountMinor, currency }
    : INVALID;
}

type Decoder = (def: ParamDef, value: unknown, name: string, env: DecodeEnv) => Checked;

const scalar =
  (check: (value: unknown) => boolean): Decoder =>
  (_def, value) =>
    check(value) ? value : INVALID;

/** One decoder per param type. */
const DECODERS: Readonly<Record<ParamType, Decoder>> = {
  integer: /* @__PURE__ */ scalar((value) => Number.isSafeInteger(value)),
  number: /* @__PURE__ */ scalar((value) => typeof value === "number" && Number.isFinite(value)),
  string: /* @__PURE__ */ scalar((value) => typeof value === "string"),
  boolean: /* @__PURE__ */ scalar((value) => typeof value === "boolean"),
  datetime: /* @__PURE__ */ scalar(
    (value) => typeof value === "string" && isValidDate(DATETIME_RE.exec(value)?.[1] ?? ""),
  ),
  date: /* @__PURE__ */ scalar((value) => typeof value === "string" && isValidDate(value)),
  duration_seconds: /* @__PURE__ */ scalar(isNonNegativeInt),
  bytes: /* @__PURE__ */ scalar(isNonNegativeInt),
  currency: /* @__PURE__ */ scalar((value) => typeof value === "string" && CURRENCY_RE.test(value)),
  money: decodeMoney,
  enum: decodeEnum,
  list: decodeList,
  object: decodeObject,
};

/** Decodes one value against its definition; `INVALID` when it does not match. */
function decodeValue(def: ParamDef, value: unknown, name: string, env: DecodeEnv): Checked {
  return Object.hasOwn(DECODERS, def.type) ? DECODERS[def.type](def, value, name, env) : INVALID;
}

/**
 * `true` when `value` is a valid wire value for `def` (unknown enum values count as valid).
 *
 * @param registry - Registry providing enums.
 * @param def - Param definition.
 * @param value - Candidate value.
 * @returns Whether the value matches.
 */
export function matchesParam(registry: RegistryLike, def: ParamDef, value: unknown): boolean {
  return decodeValue(def, value, "", { enums: registry.enums, unknownEnums: [] }) !== INVALID;
}

/** `true` when the param definition is optional. */
export const isOptionalParam = (def: ParamDef): boolean => def.optional === true;

/**
 * Decode the wire params of a code: keep declared params whose value matches the declared type,
 * drop unknown extras, and collect invalid names (missing required or ill-typed) and unknown enum
 * values.
 *
 * @param registry - Registry providing enums.
 * @param def - Code definition.
 * @param raw - Untrusted params object from the wire.
 * @param declared - Server side: enum values outside these are invalid (else kept and reported).
 * @returns Decoded params plus diagnostics.
 */
export function decodeParams(
  registry: RegistryLike,
  def: CodeDef,
  raw: unknown,
  declared?: EnumSets,
): DecodedParams {
  const params: Record<string, unknown> = {};
  const invalid: string[] = [];
  const env: DecodeEnv = { enums: registry.enums, unknownEnums: [], declared };
  const source = isObj(raw) ? raw : {};
  for (const [name, paramDef] of Object.entries(def.params ?? {})) {
    if (!isSafeKey(name)) continue;
    const value = source[name];
    if (value === undefined || value === null) {
      if (!isOptionalParam(paramDef)) invalid.push(name);
      continue;
    }
    const decoded = decodeValue(paramDef, value, name, env);
    if (decoded === INVALID) invalid.push(name);
    else params[name] = decoded;
  }
  return { params, invalid, unknownEnums: env.unknownEnums };
}

/**
 * Converts one declared value to its JSON-native form: `Date` to RFC 3339 for `datetime`, declared
 * fields only for objects. The result is checked against the declared type afterwards.
 */
function toWire(def: ParamDef, value: unknown): unknown {
  if (def.type === "datetime" && value instanceof Date) return toUtcString(value);
  const itemDef = def.of;
  if (def.type === "list" && itemDef && Array.isArray(value)) {
    return value.map((item: unknown) => toWire(itemDef, item));
  }
  if (def.type === "object" && isObj(value)) {
    const out: Record<string, unknown> = {};
    for (const [field, fieldDef] of Object.entries(def.fields ?? {})) {
      const item = isSafeKey(field) ? value[field] : undefined;
      if (item !== undefined && item !== null) out[field] = toWire(fieldDef, item);
    }
    return out;
  }
  return value;
}

/** Encoding checks enum values against `declared` instead of the registry's lists. */
const ENCODE_REGISTRY: RegistryLike = { codes: {}, enums: {} };

/**
 * Declared params in JSON-native form (`Date` to RFC 3339, declared object fields only), not yet
 * checked against their declared types: what `validateParams` checks.
 *
 * @param def - Code definition.
 * @param params - Params given to `problem()`.
 * @returns The declared params, converted.
 */
export function wireParams(
  def: CodeDef,
  params: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const wire = toWire({ type: "object", fields: def.params }, params);
  return isObj(wire) ? wire : {};
}

/**
 * Encode server-side params for the wire. Only declared params are kept (and only the declared
 * fields of objects, list items and `money` values), so an object passed as is
 * (`problem(code, user)`) never ships its other properties; `Date` values of `datetime` params
 * become RFC 3339 UTC strings (without milliseconds when they are zero). A value that still does
 * not match its declared type (an enum value the registry does not declare included) is dropped,
 * even when `validateParams` is off.
 *
 * @param def - Code definition.
 * @param params - Params given to `problem()`.
 * @param declared - Declared values of each enum ({@link enumSets}).
 * @returns JSON-native params.
 */
export function encodeParams(
  def: CodeDef,
  params: Readonly<Record<string, unknown>> | undefined,
  declared: EnumSets,
): Record<string, unknown> {
  return decodeParams(ENCODE_REGISTRY, def, wireParams(def, params), declared).params;
}

function collectUndeclared(
  defs: Readonly<Record<string, ParamDef>>,
  value: unknown,
  prefix: string,
  out: string[],
): void {
  if (!isObj(value)) return;
  for (const [name, item] of Object.entries(value)) {
    const def = Object.hasOwn(defs, name) ? defs[name] : undefined;
    if (def === undefined) {
      if (item !== undefined) out.push(prefix + name);
    } else if (def.type === "list" && def.of?.type === "object" && Array.isArray(item)) {
      const fields = def.of.fields ?? {};
      item.forEach((entry: unknown, index) => {
        collectUndeclared(fields, entry, `${prefix}${name}.${index}.`, out);
      });
    }
  }
}

/**
 * Names of params that {@link encodeParams} drops because the code does not declare them
 * (dotted for list items, e.g. `items.0.costPrice`).
 *
 * @param def - Code definition.
 * @param params - Params given to `problem()`.
 * @returns The undeclared names; empty when every param is declared.
 */
export function undeclaredParams(
  def: CodeDef,
  params: Readonly<Record<string, unknown>> | undefined,
): string[] {
  const out: string[] = [];
  collectUndeclared(def.params ?? {}, params, "", out);
  return out;
}

/** RFC 3339 UTC without zero milliseconds, e.g. `2026-09-30T16:59:59Z`. */
function toUtcString(date: Date): string {
  const iso = Number.isNaN(date.getTime()) ? "" : date.toISOString();
  return iso.endsWith(".000Z") ? `${iso.slice(0, -5)}Z` : iso;
}
