import { isObj, own } from "@typedintl/shared";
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
  /** The client's `timeZone` option, read for this message (the viewer's zone when `undefined`). */
  readonly timeZone: string | undefined;
}

/**
 * What a param formatter returns: the text messages see; `null` when the value cannot be shown
 * (the message then falls back to the code's title or the generic copy, as for an enum value
 * without a label); `undefined` to use the built-in formatter.
 */
export type ErrorParamText = string | null | undefined;

/**
 * Formatters replacing the built-in ones, by param type: each gets the decoded wire value and
 * returns the text messages see (see {@link ErrorParamText}). A formatter that throws falls back
 * to the built-in one. Enum params are not formatted (a message prints their label or selects on
 * their value), numbers reach messages as numbers, and `list` joins items already formatted by
 * their own type.
 */
export interface ErrorParamFormatters {
  /** RFC 3339 UTC timestamp, e.g. `"2026-09-30T16:59:59Z"`. */
  readonly datetime?:
    | ((value: DateTimeString, context: ErrorParamFormatContext) => ErrorParamText)
    | undefined;
  /** Calendar date, e.g. `"2026-09-30"`. */
  readonly date?:
    | ((value: PlainDateString, context: ErrorParamFormatContext) => ErrorParamText)
    | undefined;
  /** Whole seconds. */
  readonly duration_seconds?:
    | ((seconds: number, context: ErrorParamFormatContext) => ErrorParamText)
    | undefined;
  /** Amount in minor units plus its currency. */
  readonly money?: ((value: Money, context: ErrorParamFormatContext) => ErrorParamText) | undefined;
  /** Byte count. */
  readonly bytes?:
    | ((bytes: number, context: ErrorParamFormatContext) => ErrorParamText)
    | undefined;
  /** ISO 4217 code. */
  readonly currency?:
    | ((code: CurrencyCode, context: ErrorParamFormatContext) => ErrorParamText)
    | undefined;
  /** The items of a list param, each formatted already. */
  readonly list?:
    | ((items: readonly string[], context: ErrorParamFormatContext) => ErrorParamText)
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
  /**
   * Params without a value to show, with their definitions: declared params that were not given
   * (and the `xCount` of such a list `x`), and those a formatter returned `null` for or a list with
   * an enum item without a label. A message that prints one cannot be shown.
   */
  readonly absent: ReadonlyMap<string, ParamDef>;
}

const NO_PARAMS: Record<string, unknown> = {};

/** State of formatting one param. */
interface State {
  readonly env: FormatEnv;
  /** Set when the value cannot be shown (a formatter returned `null`, an item has no label). */
  hidden: boolean;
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
    custom(state, "list", items) ??
    new Intl.ListFormat(state.env.locale, { style: "long", type: "conjunction" }).format(items)
  );
}

/**
 * The `formatters` replacement's text for `value` (`null`: it cannot be shown, which hides the
 * param), or `undefined` to use the built-in one. Only the replaceable types' own properties count.
 */
function custom(state: State, type: string, value: unknown): string | undefined {
  const { env } = state;
  try {
    const { formatters } = env;
    if (
      formatters === undefined ||
      !Object.hasOwn(FORMATTERS, type) ||
      FIXED.has(type) ||
      !Object.hasOwn(formatters, type)
    )
      return undefined;
    const format: unknown = Reflect.get(formatters, type);
    if (typeof format !== "function") return undefined;
    const text: unknown = Reflect.apply(format, undefined, [
      value,
      { locale: env.locale, timeZone: env.timeZone },
    ]);
    if (text !== null) return typeof text === "string" ? text : undefined;
    state.hidden = true;
    return "";
  } catch {
    // A throwing replacement never breaks a message: the built-in formatter takes over.
    return undefined;
  }
}

/** One formatter per param type; the `formatters` option replaces all but the {@link FIXED} ones. */
const FORMATTERS: Readonly<Record<ParamType, Formatter>> = {
  integer: identity,
  number: identity,
  string: identity,
  object: identity,
  boolean: (_def, value) => String(value),
  // Only list items reach this (an enum param keeps its wire value): an item without a label
  // hides the list.
  enum: (def, value, state) => {
    if (typeof value !== "string") return value;
    const label = state.env.enumLabel(def.enum ?? "", value);
    state.hidden ||= label === undefined;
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

/** The param types the `formatters` option does not replace. */
const FIXED: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "integer",
  "number",
  "string",
  "object",
  "boolean",
  "enum",
]);

/**
 * Formats one decoded value by its declared type, through the `formatters` replacement for that
 * type when there is one (a list's joins its formatted items, in `formatList`).
 */
function formatValue(def: ParamDef, value: unknown, state: State): unknown {
  const replaced = def.type === "list" ? undefined : custom(state, def.type, value);
  if (replaced !== undefined) return replaced;
  return Object.hasOwn(FORMATTERS, def.type) ? FORMATTERS[def.type](def, value, state) : value;
}

/** Suffix of the argument holding a list param's length. */
const COUNT_SUFFIX = "Count";

/** Definition of a list param's length. */
const COUNT_DEF: ParamDef = { type: "integer" };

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
 * @returns Message arguments, enum labels and the params without a value to show.
 */
export function formatArgs(
  registry: RegistryLike,
  def: CodeDef,
  params: Readonly<Record<string, unknown>> | undefined,
  env: FormatEnv,
): FormattedArgs {
  const args: Record<string, unknown> = { ...params };
  const labels = new Map<string, string | undefined>();
  const absent = new Map<string, ParamDef>();
  const defs = def.params ?? {};
  for (const [name, paramDef] of Object.entries(defs)) {
    const value = own(params, name);
    const count = name + COUNT_SUFFIX;
    const counted = paramDef.type === "list" && !Object.hasOwn(defs, count);
    if (value === undefined) {
      absent.set(name, paramDef);
      if (counted) absent.set(count, COUNT_DEF);
    }
    if (value === undefined || !matchesParam(registry, paramDef, value)) continue;
    if (paramDef.type === "enum" && typeof value === "string") {
      labels.set(name, env.enumLabel(paramDef.enum ?? "", value));
      continue;
    }
    const state: State = { env, hidden: false };
    args[name] = formatValue(paramDef, value, state);
    if (state.hidden) {
      args[name] = undefined;
      absent.set(name, paramDef);
    }
    if (counted && Array.isArray(value)) args[count] = value.length;
  }
  return { args, labels, absent };
}
