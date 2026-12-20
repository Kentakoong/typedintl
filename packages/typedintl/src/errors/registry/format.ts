import { isObj } from "@typedintl/shared";
import { bytes, currencyName, duration, formatDateTime, money, plainDate } from "../formatters.js";
import { matchesParam } from "./decode.js";
import type {
  CodeDef,
  CurrencyCode,
  DateTimeString,
  Money,
  ParamDef,
  ParamType,
  PlainDateString,
  RegistryLike,
} from "./types.js";

/** What a param formatter of the error client's `formatters` option gets besides the value. */
export interface ErrorParamFormatContext {
  /** Active locale. */
  readonly locale: string;
  /** The client's `timeZone` option (the viewer's zone when `undefined`). */
  readonly timeZone: string | undefined;
}

/**
 * Formatters replacing the built-in ones, by param type: each gets the decoded wire value and
 * returns the text messages see. A formatter that throws or returns no string falls back to the
 * built-in one. Enum params are not formatted (a message prints their label or selects on their
 * value), numbers reach messages as numbers, and `list` joins items already formatted by their
 * own type.
 */
export interface ErrorParamFormatters {
  /** RFC 3339 UTC timestamp, e.g. `"2026-09-30T16:59:59Z"`. */
  readonly datetime?:
    | ((value: DateTimeString, context: ErrorParamFormatContext) => string)
    | undefined;
  /** Calendar date, e.g. `"2026-09-30"`. */
  readonly date?:
    | ((value: PlainDateString, context: ErrorParamFormatContext) => string)
    | undefined;
  /** Whole seconds. */
  readonly duration_seconds?:
    | ((seconds: number, context: ErrorParamFormatContext) => string)
    | undefined;
  /** Amount in minor units plus its currency. */
  readonly money?: ((value: Money, context: ErrorParamFormatContext) => string) | undefined;
  /** Byte count. */
  readonly bytes?: ((bytes: number, context: ErrorParamFormatContext) => string) | undefined;
  /** ISO 4217 code. */
  readonly currency?:
    | ((code: CurrencyCode, context: ErrorParamFormatContext) => string)
    | undefined;
  /** The items of a list param, each formatted already. */
  readonly list?:
    | ((items: readonly string[], context: ErrorParamFormatContext) => string)
    | undefined;
}

/** Locale context for turning decoded params into message arguments. */
export interface FormatEnv {
  /** Active locale. */
  readonly locale: string;
  /** Time zone for `datetime` params (viewer's zone when omitted). */
  readonly timeZone?: string | undefined;
  /** Replacements of the built-in formatters. */
  readonly formatters?: ErrorParamFormatters | undefined;
  /**
   * Localized label of an enum value.
   *
   * @param enumName - Registry enum name.
   * @param value - Enum value.
   * @returns The label, or `undefined` when it has none.
   */
  readonly enumLabel: (enumName: string, value: string) => string | undefined;
}

/**
 * Message arguments of one set of params. An enum param stays its wire value here, with its label
 * in `labels`: a message that prints it gets the label, one that only selects on it the value.
 */
export interface FormattedArgs {
  /** Arguments by name; a list param `x` also gives `xCount` unless a param has that name. */
  readonly args: Record<string, unknown>;
  /** Label of every enum param's value (`undefined` when it has none). */
  readonly labels: ReadonlyMap<string, string | undefined>;
  /** `false` when an enum item of a list has no label, so the list cannot be shown. */
  readonly complete: boolean;
}

const NO_PARAMS: Record<string, unknown> = {};

/** State of one {@link formatArgs} call. */
interface State {
  readonly env: FormatEnv;
  complete: boolean;
}

function formatItem(def: ParamDef, value: unknown, state: State): string {
  if (def.type === "object" && isObj(value)) {
    // Objects render through their first declared field.
    const [first] = Object.keys(def.fields ?? {});
    const fieldDef = first === undefined ? undefined : def.fields?.[first];
    return fieldDef === undefined || first === undefined
      ? ""
      : String(formatValue(fieldDef, value[first], state));
  }
  return String(formatValue(def, value, state));
}

type Formatter = (def: ParamDef, value: unknown, env: State) => unknown;

const identity: Formatter = (_def, value) => value;
const byLocale =
  (
    format: (value: unknown, locale: string, params: Record<string, unknown>) => unknown,
  ): Formatter =>
  (_def, value, { env }) =>
    format(value, env.locale, NO_PARAMS);

function formatList(def: ParamDef, value: unknown, state: State): unknown {
  const itemDef = def.of;
  if (!Array.isArray(value) || !itemDef) return value;
  const items = value.map((item: unknown) => formatItem(itemDef, item, state));
  return (
    custom(state.env, "list", items) ??
    new Intl.ListFormat(state.env.locale, { style: "long", type: "conjunction" }).format(items)
  );
}

/** The `formatters` replacement's text for `value`, or `undefined` to use the built-in one. */
function custom(env: FormatEnv, type: string, value: unknown): string | undefined {
  const format: unknown = Reflect.get(env.formatters ?? NO_PARAMS, type);
  if (typeof format !== "function") return undefined;
  try {
    const text: unknown = Reflect.apply(format, undefined, [
      value,
      { locale: env.locale, timeZone: env.timeZone },
    ]);
    return typeof text === "string" ? text : undefined;
  } catch {
    // A throwing replacement never breaks a message: the built-in formatter takes over.
    return undefined;
  }
}

/** One formatter per param type, per the A1 table. */
const FORMATTERS: Readonly<Record<ParamType, Formatter>> = {
  integer: identity,
  number: identity,
  string: identity,
  object: identity,
  boolean: (_def, value) => String(value),
  // Only list items reach this (an enum param keeps its wire value): an item without a label
  // makes the list unshowable.
  enum: (def, value, state) => {
    if (typeof value !== "string") return value;
    const label = state.env.enumLabel(def.enum ?? "", value);
    state.complete &&= label !== undefined;
    return label ?? "";
  },
  list: formatList,
  datetime: (_def, value, { env }) => formatDateTime(value, env.locale, env.timeZone),
  date: /* @__PURE__ */ byLocale(plainDate),
  duration_seconds: /* @__PURE__ */ byLocale(duration),
  money: (_def, value, { env }) =>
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

/**
 * Formats one decoded value by its declared type, through the `formatters` replacement for that
 * type when there is one (a list's joins its formatted items, in `formatList`).
 */
function formatValue(def: ParamDef, value: unknown, state: State): unknown {
  const own = def.type === "list" ? undefined : custom(state.env, def.type, value);
  if (own !== undefined) return own;
  return Object.hasOwn(FORMATTERS, def.type) ? FORMATTERS[def.type](def, value, state) : value;
}

/** Suffix of the argument holding a list param's length. */
const COUNT_SUFFIX = "Count";

/**
 * Turn decoded params into message arguments: numbers stay numbers, booleans become
 * `"true" | "false"`, enum params stay their wire value (labels on the side), a list param `x`
 * also gives its length as `xCount`, every other type becomes a localized string. Values that do
 * not match their declared type (for example arguments that were formatted already) pass through
 * unchanged.
 *
 * @param registry - Registry providing enums.
 * @param def - Code definition.
 * @param params - Decoded params.
 * @param env - Locale context.
 * @returns Message arguments, enum labels and whether every list item has its label.
 */
export function formatArgs(
  registry: RegistryLike,
  def: CodeDef,
  params: Readonly<Record<string, unknown>> | undefined,
  env: FormatEnv,
): FormattedArgs {
  const args: Record<string, unknown> = { ...params };
  const labels = new Map<string, string | undefined>();
  const state: State = { env, complete: true };
  const defs = def.params ?? {};
  for (const [name, paramDef] of Object.entries(defs)) {
    const value = params?.[name];
    if (value === undefined || !matchesParam(registry, paramDef, value)) continue;
    if (paramDef.type === "enum" && typeof value === "string") {
      labels.set(name, env.enumLabel(paramDef.enum ?? "", value));
      continue;
    }
    args[name] = formatValue(paramDef, value, state);
    const count = name + COUNT_SUFFIX;
    if (Array.isArray(value) && !Object.hasOwn(defs, count)) args[count] = value.length;
  }
  return { args, labels, complete: state.complete };
}
