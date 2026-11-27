import { isObj } from "@typedintl/shared";
import { bytes, currencyName, duration, formatDateTime, money, plainDate } from "../formatters.js";
import { matchesParam } from "./decode.js";
import type { CodeDef, ParamDef, ParamType, RegistryLike } from "./types.js";

/** Locale context for turning decoded params into message arguments. */
export interface FormatEnv {
  /** Active locale. */
  readonly locale: string;
  /** Time zone for `datetime` params (viewer's zone when omitted). */
  readonly timeZone?: string | undefined;
  /**
   * Localized label of an enum value.
   *
   * @param enumName - Registry enum name.
   * @param value - Enum value.
   * @returns The label (or the raw value when there is none).
   */
  readonly enumLabel: (enumName: string, value: string) => string;
}

const NO_PARAMS: Record<string, unknown> = {};

function formatItem(def: ParamDef, value: unknown, env: FormatEnv): string {
  if (def.type === "object" && isObj(value)) {
    // Objects render through their first declared field.
    const [first] = Object.keys(def.fields ?? {});
    const fieldDef = first === undefined ? undefined : def.fields?.[first];
    return fieldDef === undefined || first === undefined
      ? ""
      : String(formatValue(fieldDef, value[first], env));
  }
  return String(formatValue(def, value, env));
}

type Formatter = (def: ParamDef, value: unknown, env: FormatEnv) => unknown;

const identity: Formatter = (_def, value) => value;
const byLocale =
  (
    format: (value: unknown, locale: string, params: Record<string, unknown>) => unknown,
  ): Formatter =>
  (_def, value, env) =>
    format(value, env.locale, NO_PARAMS);

function formatList(def: ParamDef, value: unknown, env: FormatEnv): unknown {
  const itemDef = def.of;
  if (!Array.isArray(value) || !itemDef) return value;
  return new Intl.ListFormat(env.locale, { style: "long", type: "conjunction" }).format(
    value.map((item: unknown) => formatItem(itemDef, item, env)),
  );
}

/** One formatter per param type, per the A1 table. */
const FORMATTERS: Readonly<Record<ParamType, Formatter>> = {
  integer: identity,
  number: identity,
  string: identity,
  object: identity,
  boolean: (_def, value) => String(value),
  enum: (def, value, env) =>
    typeof value === "string" ? env.enumLabel(def.enum ?? "", value) : value,
  list: formatList,
  datetime: (_def, value, env) => formatDateTime(value, env.locale, env.timeZone),
  date: /* @__PURE__ */ byLocale(plainDate),
  duration_seconds: /* @__PURE__ */ byLocale(duration),
  money: (_def, value, env) =>
    isObj(value)
      ? money(
          { minorUnits: value["amountMinor"], currency: value["currency"] },
          env.locale,
          NO_PARAMS,
        )
      : value,
  bytes: /* @__PURE__ */ byLocale(bytes),
  currency: /* @__PURE__ */ byLocale(currencyName),
};

/** Formats one decoded value by its declared type. */
function formatValue(def: ParamDef, value: unknown, env: FormatEnv): unknown {
  return Object.hasOwn(FORMATTERS, def.type) ? FORMATTERS[def.type](def, value, env) : value;
}

/**
 * Turn decoded params into message arguments: numbers stay numbers, booleans become
 * `"true" | "false"`, every other type becomes a localized string. Values that do not match their
 * declared type (for example arguments that were formatted already) pass through unchanged.
 *
 * @param registry - Registry providing enums.
 * @param def - Code definition.
 * @param params - Decoded params.
 * @param env - Locale context.
 * @returns Message arguments.
 */
export function formatArgs(
  registry: RegistryLike,
  def: CodeDef,
  params: Readonly<Record<string, unknown>> | undefined,
  env: FormatEnv,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...params };
  for (const [name, paramDef] of Object.entries(def.params ?? {})) {
    const value = params?.[name];
    if (value === undefined || !matchesParam(registry, paramDef, value)) continue;
    out[name] = formatValue(paramDef, value, env);
  }
  return out;
}
