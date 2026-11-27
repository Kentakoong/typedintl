import {
  createBoundedCache,
  isFn,
  isObj,
  own,
  primitiveStr,
  toFiniteNumber,
} from "@typedintl/shared";
import type { MessagePart, SyntaxAdapter } from "../../core/types.js";
import { getDateTimeFormat, getNumberFormat } from "../../intl/cache.js";
import { getPluralRules } from "../plural-rules.js";
import { ICUSyntaxError } from "./errors.js";
import type { ICUNamedStyles, IRMatch, IRMessage, IRPart } from "./ir.js";

/** Options shared by `createICUSyntax` and `createICURuntimeSyntax`. */
export interface ICUSyntaxOptions {
  /** Custom named styles for `{n, number, name}`, `{d, date, name}` and `{t, time, name}`. */
  readonly styles?: ICUNamedStyles | undefined;
  /**
   * Maximum number of `Intl` formatter instances kept by this adapter. Compiled templates are
   * kept separately, once per distinct template.
   *
   * @default 256
   */
  readonly cacheSize?: number | undefined;
}

type FormatPart = Extract<IRPart, { type: "format" }>;
type Params = Record<string, unknown> | undefined;

/** Formatters and plural rules resolved once per locale, so the hot path does one Map lookup. */
interface LocaleTools {
  readonly numberFormat: Intl.NumberFormat;
  readonly dateFormat: Intl.DateTimeFormat;
  readonly cardinal: Intl.PluralRules;
  readonly ordinal: Intl.PluralRules;
}

const NUMBER_PRESETS: Readonly<Record<string, Intl.NumberFormatOptions>> = {
  integer: { maximumFractionDigits: 0 },
  percent: { style: "percent" },
  decimal: { style: "decimal" },
  scientific: { notation: "scientific" },
  compact: { notation: "compact" },
};

/** Constant option objects, so named styles never allocate and hit the identity cache tier. */
const DATE_PRESETS: Readonly<Record<string, Intl.DateTimeFormatOptions>> = {
  short: { dateStyle: "short" },
  medium: { dateStyle: "medium" },
  long: { dateStyle: "long" },
  full: { dateStyle: "full" },
};
const TIME_PRESETS: Readonly<Record<string, Intl.DateTimeFormatOptions>> = {
  short: { timeStyle: "short" },
  medium: { timeStyle: "medium" },
  long: { timeStyle: "long" },
  full: { timeStyle: "full" },
};
const NO_OPTIONS: Intl.NumberFormatOptions = {};

/** `{<…>}`, quotes and stray `}` all need the parser (a stray `}` must raise, not pass through). */
const NEEDS_PARSE_RE = /[<{}'\\]/u;

function isPartList(val: unknown): val is readonly IRPart[] {
  return Array.isArray(val);
}

function asNumberFormatOptions(val: unknown): Intl.NumberFormatOptions | undefined {
  return isObj(val) ? val : undefined;
}

function asDateTimeFormatOptions(val: unknown): Intl.DateTimeFormatOptions | undefined {
  return isObj(val) ? val : undefined;
}

/**
 * Plural input: numbers, bigints and canonical numeric strings (`"3"`, as servers often send counts);
 * anything else is `NaN` (missing).
 */
function toPluralNumber(raw: unknown): number {
  if (typeof raw === "number") return raw;
  if (typeof raw === "bigint") return Number(raw);
  return toFiniteNumber(raw) ?? Number.NaN;
}

const coalesce = (out: unknown[]): string | unknown[] => {
  const merged: unknown[] = [];
  for (const item of out) {
    const prev = merged.at(-1);
    if (typeof item === "string" && typeof prev === "string") {
      merged[merged.length - 1] = prev + item;
    } else if (item !== "") {
      merged.push(item);
    }
  }
  return merged.some((v) => typeof v !== "string") ? merged : merged.join("");
};

const coalesceParts = (parts: MessagePart[]): MessagePart[] => {
  const out: MessagePart[] = [];
  for (const part of parts) {
    const prev = out.at(-1);
    if (part.type === "text" && prev?.type === "text") {
      out[out.length - 1] = { type: "text", value: prev.value + part.value };
    } else if (part.type !== "text" || part.value !== "") {
      out.push(part);
    }
  }
  return out;
};

function getCaseBranch(
  cases: Readonly<Record<string, readonly IRPart[]>>,
  key: string,
): readonly IRPart[] {
  const raw = own(cases, key) ?? own(cases, "other");
  return isPartList(raw) ? raw : [];
}

function memoPerPart<TFormatter>(
  cache: WeakMap<object, Map<string, TFormatter>>,
  part: object,
  locale: string,
  create: () => TFormatter,
): TFormatter {
  let byLocale = cache.get(part);
  if (byLocale === undefined) {
    byLocale = new Map();
    cache.set(part, byLocale);
  }
  let formatter = byLocale.get(locale);
  if (formatter === undefined) {
    formatter = create();
    byLocale.set(locale, formatter);
  }
  return formatter;
}

/** Runs an evaluation, re-throwing non-syntax failures (e.g. RangeError) with context. */
function guarded<TResult>(template: string, locale: string, run: () => TResult): TResult {
  try {
    return run();
  } catch (error) {
    if (error instanceof ICUSyntaxError) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `[typedintl] Cannot format ICU message "${template}" for locale "${locale}": ${reason}`,
      { cause: error },
    );
  }
}

/** Per-adapter caches shared by every `format()` call. */
interface ICUState {
  readonly intlCache: ReturnType<typeof createBoundedCache<object>>;
  readonly styles: ICUNamedStyles | undefined;
  readonly toolsByLocale: Map<string, LocaleTools>;
  readonly numberFormatters: WeakMap<object, Map<string, Intl.NumberFormat>>;
  readonly dateFormatters: WeakMap<object, Map<string, Intl.DateTimeFormat>>;
}

/** One evaluation's inputs: the adapter state plus the call's params and locale. */
interface EvalEnv {
  readonly state: ICUState;
  readonly params: Params;
  readonly locale: string;
}

const toolsFor = (state: ICUState, locale: string): LocaleTools => {
  let tools = state.toolsByLocale.get(locale);
  if (tools === undefined) {
    tools = {
      numberFormat: getNumberFormat(locale, undefined, state.intlCache),
      dateFormat: getDateTimeFormat(locale, undefined, state.intlCache),
      cardinal: getPluralRules(locale, "cardinal"),
      ordinal: getPluralRules(locale, "ordinal"),
    };
    state.toolsByLocale.set(locale, tools);
  }
  return tools;
};

type Branch = { readonly branch: readonly IRPart[]; readonly nextPound?: number | undefined };

const pickBranch = (env: EvalEnv, part: IRMatch, raw: unknown): Branch => {
  const { cases, kind } = part;
  if (kind === "select") return { branch: getCaseBranch(cases, primitiveStr(raw) ?? "") };
  const count = toPluralNumber(raw);
  if (Number.isNaN(count)) return { branch: getCaseBranch(cases, "other") };
  const adjusted = count - (part.offset ?? 0);
  const exactRaw = own(cases, `=${count === 0 ? 0 : count}`);
  if (isPartList(exactRaw)) return { branch: exactRaw, nextPound: adjusted };
  const tools = toolsFor(env.state, env.locale);
  const rules = kind === "selectordinal" ? tools.ordinal : tools.cardinal;
  return { branch: getCaseBranch(cases, rules.select(adjusted)), nextPound: adjusted };
};

/** Applies the skeleton scale (and percent adjustment) to a number before formatting. */
const scaleNumber = (part: Extract<FormatPart, { kind: "number" }>, value: unknown): number => {
  const num = typeof value === "string" ? (toFiniteNumber(value) ?? Number.NaN) : Number(value);
  if (!part.parsedOptions) return num;
  const scale = part.skeletonScale ?? 1;
  if (part.skeletonPercent === true) return scale === 100 ? num : (num * scale) / 100;
  return scale === 1 ? num : num * scale;
};

const formatNumber = (
  env: EvalEnv,
  part: Extract<FormatPart, { kind: "number" }>,
  value: unknown,
): string => {
  const { state, locale } = env;
  const formatter = memoPerPart(state.numberFormatters, part, locale, () =>
    getNumberFormat(
      locale,
      part.parsedOptions ??
        asNumberFormatOptions(own(state.styles?.number, part.style ?? "")) ??
        NUMBER_PRESETS[part.style ?? ""] ??
        NO_OPTIONS,
      state.intlCache,
    ),
  );
  return formatter.format(scaleNumber(part, value));
};

const toDate = (value: unknown): Date | undefined => {
  if (value instanceof Date) return value;
  return typeof value === "number" || typeof value === "string" ? new Date(value) : undefined;
};

const formatDateTime = (
  env: EvalEnv,
  part: Extract<FormatPart, { kind: "date" | "time" }>,
  value: unknown,
): string | undefined => {
  const date = toDate(value);
  if (date === undefined) return undefined;
  const { state, locale } = env;
  const formatter = memoPerPart(state.dateFormatters, part, locale, () => {
    const presets = part.kind === "date" ? DATE_PRESETS : TIME_PRESETS;
    const style = part.style ?? "";
    const opts =
      part.parsedOptions ??
      asDateTimeFormatOptions(own(state.styles?.[part.kind], style)) ??
      presets[style] ??
      presets["medium"];
    return getDateTimeFormat(locale, opts, state.intlCache);
  });
  return formatter.format(date);
};

const formatVar = (env: EvalEnv, name: string, value: unknown): string => {
  const tools = toolsFor(env.state, env.locale);
  if (typeof value === "number") return tools.numberFormat.format(value);
  if (value instanceof Date) return tools.dateFormat.format(value);
  return primitiveStr(value) ?? `{${name}}`;
};

const evalLeaf = (
  env: EvalEnv,
  part: Exclude<IRPart, { type: "match" | "tag" }>,
  pound: number | undefined,
): string => {
  if (part.type === "text") return part.value;
  if (part.type === "pound") {
    return pound === undefined ? "#" : toolsFor(env.state, env.locale).numberFormat.format(pound);
  }
  const value = own(env.params, part.name);
  if (part.type === "var") return formatVar(env, part.name, value);
  if (value == null) return `{${part.name}}`;
  const out =
    part.kind === "number" ? formatNumber(env, part, value) : formatDateTime(env, part, value);
  return out ?? `{${part.name}}`;
};

const evalTag = (
  env: EvalEnv,
  part: Extract<IRPart, { type: "tag" }>,
  pound: number | undefined,
): unknown[] => {
  const inner = part.children.length > 0 ? coalesce(evalParts(env, part.children, pound)) : "";
  const fn = own(env.params, part.name);
  if (isFn(fn)) return [fn(inner)];
  if (Array.isArray(inner)) return [...inner];
  return inner === "" ? [] : [inner];
};

const evalParts = (env: EvalEnv, parts: readonly IRPart[], pound?: number): unknown[] => {
  const out: unknown[] = [];
  for (const part of parts) {
    if (part.type === "match") {
      const { branch, nextPound } = pickBranch(env, part, own(env.params, part.name));
      out.push(...evalParts(env, branch, part.kind === "select" ? pound : nextPound));
    } else if (part.type === "tag") {
      out.push(...evalTag(env, part, pound));
    } else {
      out.push(evalLeaf(env, part, pound));
    }
  }
  return out;
};

const evalToMessageParts = (
  env: EvalEnv,
  parts: readonly IRPart[],
  pound?: number,
): MessagePart[] => {
  const out: MessagePart[] = [];
  for (const part of parts) {
    if (part.type === "match") {
      const { branch, nextPound } = pickBranch(env, part, own(env.params, part.name));
      out.push(...evalToMessageParts(env, branch, part.kind === "select" ? pound : nextPound));
    } else if (part.type === "tag") {
      out.push({
        type: "tag",
        name: part.name,
        children: evalToMessageParts(env, part.children, pound),
      });
    } else {
      out.push({ type: "text", value: evalLeaf(env, part, pound) });
    }
  }
  return coalesceParts(out);
};

const stringOrEmpty = (result: unknown): string => (typeof result === "string" ? result : "");

/**
 * Build an ICU adapter around a template resolver. `resolve` maps a template that needs parsing
 * to its IR (parsing it, or looking it up in a precompiled map) and may throw; the error then
 * reaches `createIntl` as a `"format-error"`. Plain templates never reach `resolve`.
 *
 * @param options - Named styles and formatter cache size.
 * @param resolve - Template to IR.
 * @returns A `SyntaxAdapter<"icu">` owning its formatter caches.
 */
export function createICUAdapter(
  options: ICUSyntaxOptions | undefined,
  resolve: (template: string) => IRMessage,
): SyntaxAdapter<"icu"> {
  const state: ICUState = {
    intlCache: createBoundedCache<object>(options?.cacheSize ?? 256),
    styles: options?.styles,
    toolsByLocale: new Map(),
    numberFormatters: new WeakMap(),
    dateFormatters: new WeakMap(),
  };

  return {
    id: "icu",
    format(template, params, locale) {
      if (!NEEDS_PARSE_RE.test(template)) return template;
      const ir = resolve(template);
      return guarded(template, locale, () => {
        const result = coalesce(evalParts({ state, params, locale }, ir.parts));
        return ir.meta.hasMarkup ? result : stringOrEmpty(result);
      });
    },
    formatToParts(template, params, locale) {
      if (!NEEDS_PARSE_RE.test(template)) {
        return template.length > 0 ? [{ type: "text", value: template }] : [];
      }
      const ir = resolve(template);
      return guarded(template, locale, () =>
        evalToMessageParts({ state, params, locale }, ir.parts),
      );
    },
  };
}
