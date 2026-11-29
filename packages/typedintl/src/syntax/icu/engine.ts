import {
  createBoundedCache,
  DEFAULT_CACHE_SIZE,
  isFn,
  isObj,
  own,
  primitiveStr,
  toFiniteNumber,
  type BoundedCache,
} from "@typedintl/shared";
import type { MessagePart, SyntaxAdapter } from "../../core/types.js";
import {
  createNumberMemo,
  DEFAULT_MEMO_SIZE,
  memoGet,
  memoSet,
  type NumberMemo,
} from "../../intl/plural.js";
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
   * @default 4096
   */
  readonly cacheSize?: number | undefined;
  /**
   * Memoized plural categories and `#` / `{n}` number texts kept per locale, besides the counts
   * 0-1023 (held in an array). Results are pure, so this only trades memory for speed: `Infinity`
   * never evicts, `0` turns every memo off.
   *
   * @default 65536
   */
  readonly memoSize?: number | undefined;
}

type FormatPart = Extract<IRPart, { type: "format" }>;
type NumberPart = Extract<FormatPart, { kind: "number" }>;
type Leaf = Exclude<IRPart, { type: "text" | "match" | "tag" }>;
type Params = Record<string, unknown> | undefined;
type DateStyle = NonNullable<Intl.DateTimeFormatOptions["dateStyle"]>;
/** Both accept a number: a count, or a date's epoch milliseconds. */
type Formatter = Intl.NumberFormat | Intl.DateTimeFormat;

/** Formatters of one locale, each created on first use. */
interface LocaleTools {
  card?: Intl.PluralRules;
  ord?: Intl.PluralRules;
  /** Memoized plural categories (cardinal, ordinal) and default number texts (`#`, `{n}`). */
  readonly cardOf: NumberMemo;
  readonly ordOf: NumberMemo;
  readonly numOf: NumberMemo;
  /** The formatter of each format part (and of the two defaults below). */
  readonly fmts: WeakMap<object, Formatter>;
}

/** Per-adapter state shared by every `format()` call. */
interface ICUState {
  /** Formatters by locale and options, shared by parts with equal options; bounded. */
  readonly cache: BoundedCache<object>;
  readonly styles: ICUNamedStyles | undefined;
  readonly locales: Map<string, LocaleTools>;
  readonly memoSize: number;
}

/** One evaluation: the call's params and locale, and where its output goes. */
interface Env {
  readonly st: ICUState;
  readonly params: Params;
  readonly locale: string;
  /** `formatToParts`: tags become tag parts instead of calling the tag callbacks. */
  readonly toParts: boolean;
  tools?: LocaleTools | undefined;
}

const DATE_STYLES: readonly DateStyle[] = ["short", "medium", "long", "full"];
const NO_OPTIONS: Intl.NumberFormatOptions = {};
const CARDINAL: Intl.PluralRulesOptions = { type: "cardinal" };
const ORDINAL: Intl.PluralRulesOptions = { type: "ordinal" };
/** Format parts standing for the locale's default number and date formats (`{n}`, `#`, `{d}`). */
const DEFAULT_NUMBER: FormatPart = { type: "format", name: "", kind: "number", parsedOptions: {} };
const DEFAULT_DATE: FormatPart = { type: "format", name: "", kind: "date", parsedOptions: {} };

/** `{<…>}`, quotes and stray `}` all need the parser (a stray `}` must raise, not pass through). */
const NEEDS_PARSE_RE = /[<{}'\\]/u;

const isPartList = (val: unknown): val is readonly IRPart[] => Array.isArray(val);
const isTagPart = (val: unknown): val is MessagePart => isObj(val) && val["type"] === "tag";

/**
 * Plural input: numbers, bigints and canonical numeric strings (`"3"`, as servers often send counts);
 * anything else is `NaN` (missing).
 */
function toPluralNumber(raw: unknown): number {
  if (typeof raw === "number") return raw;
  if (typeof raw === "bigint") return Number(raw);
  return toFiniteNumber(raw) ?? Number.NaN;
}

/** Locales an adapter keeps tools for; past it they are dropped (their formatters stay in `cache`). */
const MAX_LOCALES = 1024;

function toolsOf(env: Env): LocaleTools {
  if (env.tools !== undefined) return env.tools;
  const { locales } = env.st;
  let tools = locales.get(env.locale);
  if (tools === undefined) {
    // An invalid tag throws here (as the `Intl` constructors would), before it takes an entry.
    Intl.getCanonicalLocales(env.locale);
    if (locales.size >= MAX_LOCALES) locales.clear();
    const { memoSize } = env.st;
    tools = {
      fmts: new WeakMap(),
      cardOf: createNumberMemo(memoSize),
      ordOf: createNumberMemo(memoSize),
      numOf: createNumberMemo(memoSize),
    };
    locales.set(env.locale, tools);
  }
  env.tools = tools;
  return tools;
}

/** An `Intl` object for the call's locale, shared by parts with equal options (bounded). */
function newFormat<TFormat extends object, TOptions>(
  env: Env,
  Format: new (locale: string, options: TOptions) => TFormat,
  options: TOptions,
): TFormat {
  const { cache } = env.st;
  const key = `${Format.name}${env.locale}\0${JSON.stringify(options)}`;
  const found = cache.get(key);
  if (found instanceof Format) return found;
  const created = new Format(env.locale, options);
  cache.set(key, created);
  return created;
}

/** Options of the built-in `{n, number, <style>}` styles. */
function numberPreset(style: string): Intl.NumberFormatOptions {
  if (style === "integer") return { maximumFractionDigits: 0 };
  if (style === "percent" || style === "decimal") return { style };
  return style === "scientific" || style === "compact" ? { notation: style } : NO_OPTIONS;
}

function createFormatter(env: Env, part: FormatPart): Formatter {
  const style = part.style ?? "";
  const named = own(env.st.styles?.[part.kind], style);
  const custom = part.parsedOptions ?? (isObj(named) ? named : undefined);
  if (part.kind === "number") {
    return newFormat(env, Intl.NumberFormat, custom ?? numberPreset(style));
  }
  const preset = DATE_STYLES.find((name) => name === style) ?? "medium";
  const fallback = part.kind === "date" ? { dateStyle: preset } : { timeStyle: preset };
  return newFormat(env, Intl.DateTimeFormat, custom ?? fallback);
}

/** The formatter of `part` for the call's locale, created once. */
function formatterFor(env: Env, part: FormatPart): Formatter {
  const { fmts } = toolsOf(env);
  let fmt = fmts.get(part);
  if (fmt === undefined) {
    fmt = createFormatter(env, part);
    fmts.set(part, fmt);
  }
  return fmt;
}

/** The locale's default number format of `num` (`#`, `{n}`), memoized. */
function defaultNumber(env: Env, num: number): string {
  const memo = toolsOf(env).numOf;
  return memoGet(memo, num) ?? memoSet(memo, num, formatterFor(env, DEFAULT_NUMBER).format(num));
}

/** The plural category of `count` for the call's locale, memoized. */
function pluralCategory(env: Env, ordinal: boolean, count: number): string {
  const tools = toolsOf(env);
  const memo = ordinal ? tools.ordOf : tools.cardOf;
  const hit = memoGet(memo, count);
  if (hit !== undefined) return hit;
  const rules = ordinal
    ? (tools.ord ??= newFormat(env, Intl.PluralRules, ORDINAL))
    : (tools.card ??= newFormat(env, Intl.PluralRules, CARDINAL));
  return memoSet(memo, count, rules.select(count));
}

/** Applies the skeleton scale (and percent adjustment) to a number before formatting. */
function scaleNumber(part: NumberPart, value: unknown): number {
  const num = typeof value === "string" ? (toFiniteNumber(value) ?? Number.NaN) : Number(value);
  if (!part.parsedOptions) return num;
  const scale = part.skeletonScale ?? 1;
  if (part.skeletonPercent === true) return scale === 100 ? num : (num * scale) / 100;
  return scale === 1 ? num : num * scale;
}

/** Epoch milliseconds of a date value, or `undefined` when it is not one. */
function toTime(value: unknown): number | undefined {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return new Date(value).getTime();
  return typeof value === "number" ? value : undefined;
}

function evalLeaf(env: Env, part: Leaf, pound: number | undefined): string {
  if (part.type === "pound") {
    return pound === undefined ? "#" : defaultNumber(env, pound);
  }
  const { name } = part;
  const value = own(env.params, name);
  if (part.type === "var") {
    if (typeof value === "number") return defaultNumber(env, value);
    if (value instanceof Date) return formatterFor(env, DEFAULT_DATE).format(value.getTime());
    return primitiveStr(value) ?? `{${name}}`;
  }
  if (value == null) return `{${name}}`;
  if (part.kind === "number") return formatterFor(env, part).format(scaleNumber(part, value));
  const time = toTime(value);
  return time === undefined ? `{${name}}` : formatterFor(env, part).format(time);
}

/** Appends text, merged into a preceding string; empty text is dropped. */
function emitText(out: unknown[], text: string): void {
  if (text === "") return;
  const last = out.at(-1);
  if (typeof last === "string") out[out.length - 1] = last + text;
  else out.push(text);
}

/** Appends a tag callback's result (or a child of a tag without one). */
function emitValue(out: unknown[], value: unknown): void {
  if (typeof value === "string") emitText(out, value);
  else out.push(value);
}

/**
 * The `format()` result of an output list: a string unless it holds non-string values (adjacent
 * strings are already merged, so an all-string list has one item at most).
 */
function finish(out: unknown[]): string | unknown[] {
  if (out.length > 1) return out;
  const [first = ""] = out;
  return typeof first === "string" ? first : out;
}

function branch(cases: IRMatch["cases"], key: string): readonly IRPart[] {
  const raw = own(cases, key) ?? own(cases, "other");
  return isPartList(raw) ? raw : [];
}

function evalMatch(env: Env, part: IRMatch, pound: number | undefined, out: unknown[]): void {
  const { cases, kind } = part;
  const raw = own(env.params, part.name);
  if (kind === "select") {
    evalParts(env, branch(cases, primitiveStr(raw) ?? ""), pound, out);
    return;
  }
  const count = toPluralNumber(raw);
  if (Number.isNaN(count)) {
    evalParts(env, branch(cases, "other"), undefined, out);
    return;
  }
  const adjusted = count - (part.offset ?? 0);
  const exact = own(cases, `=${count}`);
  const list = isPartList(exact)
    ? exact
    : branch(cases, pluralCategory(env, kind === "selectordinal", adjusted));
  evalParts(env, list, adjusted, out);
}

function evalTag(
  env: Env,
  part: Extract<IRPart, { type: "tag" }>,
  pound: number | undefined,
  out: unknown[],
): void {
  const children: unknown[] = [];
  evalParts(env, part.children, pound, children);
  if (env.toParts) {
    out.push({ type: "tag", name: part.name, children: toMessageParts(children) });
    return;
  }
  const fn = own(env.params, part.name);
  if (isFn(fn)) emitValue(out, fn(finish(children)));
  else for (const child of children) emitValue(out, child);
}

function evalParts(
  env: Env,
  parts: readonly IRPart[],
  pound: number | undefined,
  out: unknown[],
): void {
  for (const part of parts) {
    if (part.type === "text") emitText(out, part.value);
    else if (part.type === "match") evalMatch(env, part, pound, out);
    else if (part.type === "tag") evalTag(env, part, pound, out);
    else emitText(out, evalLeaf(env, part, pound));
  }
}

/** Re-throws a non-syntax evaluation failure (e.g. a RangeError) with context. */
function contextError(error: unknown, template: string, locale: string): Error {
  if (error instanceof ICUSyntaxError) return error;
  const reason = error instanceof Error ? error.message : String(error);
  return new Error(
    `[typedintl] Cannot format ICU message "${template}" for locale "${locale}": ${reason}`,
    { cause: error },
  );
}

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
  const st: ICUState = {
    cache: createBoundedCache<object>(options?.cacheSize ?? DEFAULT_CACHE_SIZE),
    styles: options?.styles,
    locales: new Map(),
    memoSize: options?.memoSize ?? DEFAULT_MEMO_SIZE,
  };
  const run = (template: string, params: Params, locale: string, toParts: boolean): unknown[] => {
    const ir = resolve(template);
    const out: unknown[] = [];
    try {
      evalParts({ st, params, locale, toParts }, ir.parts, undefined, out);
    } catch (error) {
      throw contextError(error, template, locale);
    }
    if (!toParts && !ir.meta.hasMarkup) {
      // Without tags every item is a string, and adjacent strings are merged: one at most.
      const [text = ""] = out;
      return [typeof text === "string" ? text : ""];
    }
    return out;
  };

  return {
    id: "icu",
    format(template, params, locale) {
      if (!NEEDS_PARSE_RE.test(template)) return template;
      return finish(run(template, params, locale, false));
    },
    formatToParts(template, params, locale) {
      if (!NEEDS_PARSE_RE.test(template)) {
        return template.length > 0 ? [{ type: "text", value: template }] : [];
      }
      return toMessageParts(run(template, params, locale, true));
    },
  };
}

/** `formatToParts` output: strings become text parts; tags are already tag parts. */
function toMessageParts(out: readonly unknown[]): MessagePart[] {
  const parts: MessagePart[] = [];
  for (const item of out) {
    if (typeof item === "string") parts.push({ type: "text", value: item });
    else if (isTagPart(item)) parts.push(item);
  }
  return parts;
}
