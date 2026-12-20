import {
  DEFAULT_CACHE_SIZE,
  isFn,
  isObj,
  own,
  primitiveStr,
  toFiniteNumber,
} from "@typedintl/shared";
import type { FormatContext, MessagePart, ParamKind, SyntaxAdapter } from "../../core/types.js";
import {
  createNumberMemo,
  DEFAULT_MEMO_SIZE,
  memoGet,
  memoSet,
  type NumberMemo,
} from "../../intl/plural.js";
import { withPlain } from "../../core/plain.js";
import { ICUSyntaxError } from "./errors.js";
import type { ICUNamedStyles, IRMatch, IRMessage, IRPart } from "./ir.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;
/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/** A template's IR, or what parsing it threw (thrown again on every use). */
type ParseEntry = IRMessage | { readonly failed: unknown };

/**
 * `parse` memoized in a bounded map with random replacement: a hit is one `Map#get`, and once
 * `maxSize` templates are kept each new one replaces a random entry. Unlike clearing everything
 * (or LRU, which misses every time once a cycle of templates outgrows it), templates in use mostly
 * stay compiled when more templates than `maxSize` are in use. Failures are cached too, so a
 * malformed template is parsed once; each call still throws, so `createIntl` reports every use.
 *
 * @param parse - Template to IR; may throw.
 * @param maxSize - Most templates kept.
 * @returns The memoized parser.
 */
export function cachedParse(
  parse: (template: string) => IRMessage,
  maxSize: number,
): (template: string) => IRMessage {
  const entries = new Map<string, ParseEntry>();
  /** The keys of `entries`, so a random one is found in O(1). */
  const keys: string[] = [];
  return (template) => {
    let entry = entries.get(template);
    if (entry === undefined) {
      try {
        entry = parse(template);
      } catch (error) {
        entry = { failed: error };
      }
      if (keys.length < maxSize) {
        keys.push(template);
      } else {
        const index = Math.floor(Math.random() * keys.length);
        entries.delete(keys[index] ?? "");
        keys[index] = template;
      }
      entries.set(template, entry);
    }
    if ("failed" in entry) throw entry.failed;
    return entry;
  };
}

/** Options shared by `createICUSyntax` and `createICURuntimeSyntax`. */
export interface ICUSyntaxOptions {
  /** Custom named styles for `{n, number, name}`, `{d, date, name}` and `{t, time, name}`. */
  readonly styles?: ICUNamedStyles | undefined;
  /**
   * IANA time zone (`"UTC"`, `"Europe/Paris"`) of every date and time in messages: `{d}` with a
   * `Date`, `{d, date}`, `{t, time}`, their named styles and `::` skeletons. A named style with
   * its own `timeZone` keeps it, and `createIntl({ timeZone })` overrides this per instance. Set
   * one on servers: the host's zone differs between server and browser (hydration mismatches).
   *
   * @default undefined (the host's time zone)
   */
  readonly timeZone?: string | undefined;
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
   * @default 4096
   */
  readonly memoSize?: number | undefined;
}

type FormatPart = Extract<IRPart, { type: "format" }>;
type NumberPart = Extract<FormatPart, { kind: "number" }>;
type Leaf = Exclude<IRPart, { type: "text" | "match" | "tag" }>;
type Params = Record<string, unknown> | undefined;
/** The number `#` stands for: a plural's (offset) count, `undefined` outside plurals. */
type Pound = number | bigint | undefined;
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
  readonly cache: Map<string, object>;
  /** Most formatters kept in `cache`; a full cache starts over (`0`: none kept). */
  readonly cacheSize: number;
  readonly styles: ICUNamedStyles | undefined;
  /** The adapter's default time zone, and the tools of each locale in it. */
  readonly timeZone: string | undefined;
  readonly locales: Map<string, LocaleTools>;
  /** Tools of each locale in other time zones (`createIntl({ timeZone })`). */
  readonly zones: Map<string, Map<string, LocaleTools>>;
  readonly memoSize: number;
}

/** One evaluation: the call's params and locale, and where its output goes. */
interface Env {
  readonly st: ICUState;
  readonly params: Params;
  readonly locale: string;
  readonly timeZone: string | undefined;
  /** `formatToParts`: tags become tag parts instead of calling the tag callbacks. */
  readonly toParts: boolean;
  /** Reports an argument the call did not pass (`FormatContext.reportMissingParam`). */
  readonly missing: ((name: string) => void) | undefined;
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

/** Without these, the template is the output (see `PLAIN`). */
const isPlain = (template: string): boolean => !NEEDS_PARSE_RE.test(template);

const isPartList = (val: unknown): val is readonly IRPart[] => Array.isArray(val);
const isTagPart = (val: unknown): val is MessagePart => isObj(val) && val["type"] === "tag";

/**
 * Plural input: numbers and canonical numeric strings (`"3"`, as servers often send counts);
 * anything else is `NaN` (missing). Bigints take their own path ({@link evalBigPlural}).
 */
function toPluralNumber(raw: unknown): number {
  if (typeof raw === "number") return raw;
  return toFiniteNumber(raw) ?? Number.NaN;
}

const SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER);
const MILLION = 1_000_000n;

/**
 * A number with the plural category of `value` (`Intl.PluralRules` rejects bigints). Past the safe
 * integer range the last six digits are kept above a million: plural rules read an integer's
 * residues mod 10, 100, 1000 and 1e6 and whether it is large, never more of it.
 */
function bigCategoryNumber(value: bigint): number {
  const abs = value < 0n ? -value : value;
  return abs <= SAFE_MAX ? Number(value) : Number((abs % MILLION) + MILLION);
}

/** Locales an adapter keeps tools for; past it they are dropped (their formatters stay in `cache`). */
const MAX_LOCALES = 1024;

/** Locale tools in the call's time zone (formatters depend on it). */
function localesOf(st: ICUState, timeZone: string | undefined): Map<string, LocaleTools> {
  if (timeZone === st.timeZone || timeZone === undefined) return st.locales;
  let locales = st.zones.get(timeZone);
  if (locales === undefined) {
    if (st.zones.size >= MAX_LOCALES) st.zones.clear();
    locales = new Map();
    st.zones.set(timeZone, locales);
  }
  return locales;
}

function toolsOf(env: Env): LocaleTools {
  if (env.tools !== undefined) return env.tools;
  const locales = localesOf(env.st, env.timeZone);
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

/**
 * An `Intl` object for the call's locale, shared by parts with equal options (bounded). A full
 * cache is cleared, not sampled like {@link cachedParse}: each part keeps its formatter in the
 * per-locale `fmts` WeakMap, so clearing only costs parts that have not formatted yet.
 */
function newFormat<TFormat extends object, TOptions>(
  env: Env,
  Format: new (locale: string, options: TOptions) => TFormat,
  options: TOptions,
): TFormat {
  const { cache, cacheSize } = env.st;
  const key = `${Format.name}${env.locale}\0${JSON.stringify(options)}`;
  const found = cache.get(key);
  if (found instanceof Format) return found;
  const created = new Format(env.locale, options);
  if (cache.size >= cacheSize) cache.clear();
  if (cacheSize > 0) cache.set(key, created);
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
  const options: Intl.DateTimeFormatOptions =
    custom ?? (part.kind === "date" ? { dateStyle: preset } : { timeStyle: preset });
  // The call's time zone, unless a named style sets its own.
  const { timeZone } = env;
  return newFormat(
    env,
    Intl.DateTimeFormat,
    timeZone === undefined || Object.hasOwn(options, "timeZone")
      ? options
      : { ...options, timeZone },
  );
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

/** The locale's default number format of a bigint, exact (not memoized). */
function bigNumber(env: Env, value: bigint): string {
  const fmt = formatterFor(env, DEFAULT_NUMBER);
  return fmt instanceof Intl.NumberFormat ? fmt.format(value) : String(value);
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

/** `{n, number…}` with a bigint: formatted exactly, unless a skeleton scales it. */
function formatBigNumber(env: Env, part: NumberPart, value: bigint): string {
  const fmt = formatterFor(env, part);
  const scale = part.skeletonScale ?? 1;
  const exact =
    part.parsedOptions === undefined ||
    (part.skeletonPercent === true ? scale === 100 : scale === 1);
  if (exact && fmt instanceof Intl.NumberFormat) return fmt.format(value);
  return fmt.format(scaleNumber(part, Number(value)));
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

function evalLeaf(env: Env, part: Leaf, pound: Pound): string {
  if (part.type === "pound") {
    if (pound === undefined) return "#";
    return typeof pound === "bigint" ? bigNumber(env, pound) : defaultNumber(env, pound);
  }
  const { name } = part;
  const value = own(env.params, name);
  if (value == null) {
    env.missing?.(name);
    return `{${name}}`;
  }
  if (part.type === "var") {
    if (typeof value === "number") return defaultNumber(env, value);
    if (value instanceof Date) return formatterFor(env, DEFAULT_DATE).format(value.getTime());
    if (typeof value === "bigint") return bigNumber(env, value);
    return primitiveStr(value) ?? `{${name}}`;
  }
  if (part.kind === "number") {
    if (typeof value === "bigint") return formatBigNumber(env, part, value);
    return formatterFor(env, part).format(scaleNumber(part, value));
  }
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

function evalMatch(env: Env, part: IRMatch, pound: Pound, out: unknown[]): void {
  const { cases, kind } = part;
  const raw = own(env.params, part.name);
  if (kind === "select") {
    evalParts(env, branch(cases, primitiveStr(raw) ?? ""), pound, out);
    return;
  }
  if (typeof raw === "bigint") {
    evalBigPlural(env, part, raw, out);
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

/** A plural or selectordinal of a bigint count: `=n` and `#` stay exact. */
function evalBigPlural(env: Env, part: IRMatch, count: bigint, out: unknown[]): void {
  const { cases, kind } = part;
  const adjusted = count - BigInt(part.offset ?? 0);
  const exact = own(cases, `=${count}`);
  const list = isPartList(exact)
    ? exact
    : branch(cases, pluralCategory(env, kind === "selectordinal", bigCategoryNumber(adjusted)));
  evalParts(env, list, adjusted, out);
}

function evalTag(
  env: Env,
  part: Extract<IRPart, { type: "tag" }>,
  pound: Pound,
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

function evalParts(env: Env, parts: readonly IRPart[], pound: Pound, out: unknown[]): void {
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
    cache: new Map(),
    cacheSize: options?.cacheSize ?? DEFAULT_CACHE_SIZE,
    styles: options?.styles,
    timeZone: options?.timeZone === "" ? undefined : options?.timeZone,
    locales: new Map(),
    zones: new Map(),
    memoSize: options?.memoSize ?? DEFAULT_MEMO_SIZE,
  };
  // oxlint-disable-next-line eslint/max-params -- Hot path: an options object would allocate per call.
  const run = (
    template: string,
    params: Params,
    locale: string,
    context: FormatContext | undefined,
    toParts: boolean,
  ): unknown[] => {
    const ir = resolve(template);
    const out: unknown[] = [];
    const timeZone = context?.timeZone ?? st.timeZone;
    try {
      const missing = context?.reportMissingParam;
      evalParts({ st, params, locale, timeZone, toParts, missing }, ir.parts, undefined, out);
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

  const adapter: SyntaxAdapter<"icu"> = {
    id: "icu",
    format: withPlain(
      (template: string, params: Params, locale: string, context?: FormatContext) =>
        isPlain(template) ? template : finish(run(template, params, locale, context, false)),
      isPlain,
    ),
    formatToParts(template, params, locale, context) {
      if (!NEEDS_PARSE_RE.test(template)) {
        return template.length > 0 ? [{ type: "text", value: template }] : [];
      }
      return toMessageParts(run(template, params, locale, context, true));
    },
  };
  // Development only: production builds drop the statement whole, with `icuParamKinds` (the
  // guard of `createEngine`, core/intl.ts).
  if (
    ((typeof process === "object" && typeof Deno !== "object") ||
      typeof __TYPEDINTL_DEV__ === "boolean") &&
    process.env.NODE_ENV !== "production"
  ) {
    Object.assign(adapter, {
      paramKinds: (template: string) =>
        NEEDS_PARSE_RE.test(template) ? icuParamKinds(resolve(template)) : {},
    });
  }
  return adapter;
}

/**
 * The kind an argument used twice needs: what both uses accept (a tag wins, then a count, then a
 * date; plain and `select` uses together take text).
 */
function mergeKind(first: ParamKind, second: ParamKind): ParamKind {
  if (first === second) return first;
  for (const kind of MERGE_ORDER) if (first === kind || second === kind) return kind;
  return "text";
}

const MERGE_ORDER: readonly ParamKind[] = ["tag", "number", "date"];

/** Adds the kind of every argument of `parts` (branches and tag contents included) to `kinds`. */
function collectKinds(parts: readonly IRPart[], kinds: Map<string, ParamKind>): void {
  const add = (name: string, kind: ParamKind): void => {
    const known = kinds.get(name);
    kinds.set(name, known === undefined ? kind : mergeKind(known, kind));
  };
  for (const part of parts) {
    if (part.type === "var") add(part.name, "value");
    else if (part.type === "format") add(part.name, part.kind === "number" ? "number" : "date");
    else if (part.type === "match") {
      add(part.name, part.kind === "select" ? "select" : "number");
      for (const branchParts of Object.values(part.cases)) collectKinds(branchParts, kinds);
    } else if (part.type === "tag") {
      add(part.name, "tag");
      collectKinds(part.children, kinds);
    }
  }
}

/** Development only (`SyntaxAdapter.paramKinds`): the kinds of a compiled message's arguments. */
function icuParamKinds(ir: IRMessage): Record<string, ParamKind> {
  const kinds = new Map<string, ParamKind>();
  collectKinds(ir.parts, kinds);
  return Object.fromEntries(kinds);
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
