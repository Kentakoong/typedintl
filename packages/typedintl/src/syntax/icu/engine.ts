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
import { ICUSyntaxError } from "./errors.js";
import type { ICUNamedStyles, IRMatch, IRMessage, IRPart } from "./ir.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;
/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/** What a template compiled to, or what compiling it threw (thrown again on every use). */
type ParseEntry<TValue> = TValue | { readonly failed: unknown };

/**
 * `parse` memoized in a bounded map with random replacement: a hit is one `Map#get`, and once
 * `maxSize` templates are kept each new one replaces a random entry. Unlike clearing everything
 * (or LRU, which misses every time once a cycle of templates outgrows it), templates in use mostly
 * stay compiled when more templates than `maxSize` are in use. Failures are cached too, so a
 * malformed template is parsed once; each call still throws, so `createIntl` reports every use.
 *
 * @param parse - Template to its compiled value (an object or a function); may throw.
 * @param maxSize - Most templates kept.
 * @returns The memoized parser.
 */
export function cachedParse<TValue extends object>(
  parse: (template: string) => TValue,
  maxSize: number,
): (template: string) => TValue {
  const entries = new Map<string, ParseEntry<TValue>>();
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
    if (typeof entry === "object" && "failed" in entry) throw entry.failed;
    return entry;
  };
}

/** Options of `createICUSyntax`, the parser's (`@typedintl/core/syntax/icu`) and the precompiled one. */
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

/** `PLAIN` of core/plain.ts (registered: importing it would bring the core runtime's chunk). */
const PLAIN = /*#__PURE__*/ Symbol.for("typedintl.plain");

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
 * The output of a part list: its text, or its items when a tag renderer returned something other
 * than a string (adjacent strings merged, as `format()` returns them). An item list always holds
 * a non-string.
 */
type Out = string | readonly unknown[];
type VarPart = Extract<IRPart, { type: "var" }>;
type TagPart = Extract<IRPart, { type: "tag" }>;

/** What a plain template resolves to: formatted, it is its own output. */
const AS_IS: IRMessage = { parts: [], meta: { hasMarkup: false } };

/** A string param as it is; any other value through {@link evalLeaf}. */
function varText(env: Env, part: VarPart): string {
  const { params } = env;
  const { name } = part;
  const value =
    params != null && name !== "__proto__" && Object.hasOwn(params, name)
      ? params[name]
      : undefined;
  return typeof value === "string" ? value : evalLeaf(env, part, undefined);
}

/**
 * `items` after the text `run`, appended to `out`: strings merged into the run, each other item
 * pushed after it. Returns the run left at the end.
 */
function pushItems(out: unknown[], run: string, items: readonly unknown[]): string {
  let text = run;
  for (const item of items) {
    if (typeof item === "string") {
      text += item;
      continue;
    }
    if (text !== "") out.push(text);
    text = "";
    out.push(item);
  }
  return text;
}

/**
 * The output of `parts`, read straight from the IR: text is joined as it goes, so a message
 * without tags allocates nothing but its string, and nothing is kept per template beyond its IR.
 */
function evalParts(env: Env, parts: readonly IRPart[], pound: Pound): Out {
  let text = "";
  let out: unknown[] | undefined;
  for (const part of parts) {
    let value: Out;
    if (part.type === "text") value = part.value;
    else if (part.type === "var") value = varText(env, part);
    else if (part.type === "match") value = evalMatch(env, part, pound);
    else if (part.type === "tag") value = evalTag(env, part, pound);
    else value = evalLeaf(env, part, pound);
    if (typeof value === "string") text += value;
    else text = pushItems((out ??= []), text, value);
  }
  if (out === undefined) return text;
  if (text !== "") out.push(text);
  return out;
}

/** The items of an output, for `formatToParts`. */
function itemsOf(value: Out): readonly unknown[] {
  if (typeof value !== "string") return value;
  return value === "" ? [] : [value];
}

/**
 * A tag: its renderer's result for the children's output, the children as they are without a
 * renderer, a tag part with `toParts`.
 */
function evalTag(env: Env, part: TagPart, pound: Pound): Out {
  const inner = evalParts(env, part.children, pound);
  if (env.toParts)
    return [{ type: "tag", name: part.name, children: toMessageParts(itemsOf(inner)) }];
  const fn = own(env.params, part.name);
  if (!isFn(fn)) return inner;
  const value = fn(inner);
  return typeof value === "string" ? value : [value];
}

/** `=n` case keys of small counts, made once: a key made per call is a new string, slower to look up. */
const EXACT_KEYS: string[] = [];

/** The `=n` case key of `count` (its own text). */
const exactKey = (count: number): string =>
  Number.isInteger(count) && count >= 0 && count < 64
    ? (EXACT_KEYS[count] ??= `=${count}`)
    : `=${count}`;

/**
 * The own case `key` of `cases`, as `own` reads it, read first: a missing case (most `=n`) costs
 * one load, without the `hasOwn`.
 */
function caseAt(cases: IRMatch["cases"], key: string): unknown {
  const list: unknown = cases[key];
  return list !== undefined && Object.hasOwn(cases, key) ? list : undefined;
}

/** The case `key` of a match (`other` when it has none), with `pound` as its count. */
function evalCase(env: Env, part: IRMatch, key: string, pound: Pound): Out {
  const list = caseAt(part.cases, key) ?? caseAt(part.cases, "other");
  return isPartList(list) ? evalParts(env, list, pound) : "";
}

/**
 * A `select`, `plural` or `selectordinal`: the case named by the value, else `other`; for counts,
 * an `=n` case first (`n` written as the count's own text), then the locale's plural category.
 */
function evalMatch(env: Env, part: IRMatch, pound: Pound): Out {
  const { name, kind, cases } = part;
  const raw = own(env.params, name);
  if (kind === "select") return evalCase(env, part, primitiveStr(raw) ?? "", pound);
  const ordinal = kind === "selectordinal";
  const offset = part.offset ?? 0;
  if (typeof raw === "bigint") {
    const adjusted = raw - BigInt(offset);
    const exact = caseAt(cases, `=${raw}`);
    if (isPartList(exact)) return evalParts(env, exact, adjusted);
    return evalCase(env, part, pluralCategory(env, ordinal, bigCategoryNumber(adjusted)), adjusted);
  }
  const count = toPluralNumber(raw);
  if (Number.isNaN(count)) return evalCase(env, part, "other", undefined);
  const adjusted = count - offset;
  const exact = caseAt(cases, exactKey(count));
  if (isPartList(exact)) return evalParts(env, exact, adjusted);
  return evalCase(env, part, pluralCategory(env, ordinal, adjusted), adjusted);
}

/** An adapter's state, from its options. */
const createState = (options: ICUSyntaxOptions | undefined): ICUState => ({
  cache: new Map(),
  cacheSize: options?.cacheSize ?? DEFAULT_CACHE_SIZE,
  styles: options?.styles,
  timeZone: options?.timeZone === "" ? undefined : options?.timeZone,
  locales: new Map(),
  zones: new Map(),
  memoSize: options?.memoSize ?? DEFAULT_MEMO_SIZE,
});

/** Most templates a parser's adapter keeps parsed; past it each new one replaces a random entry. */
const MAX_TEMPLATES = 10_000;

/**
 * A parser's templates (a template always gives the same IR, or the same error): each parsed on
 * first use and kept, at most {@link MAX_TEMPLATES} (see {@link cachedParse}); a plain one
 * resolves to {@link AS_IS} without parsing.
 *
 * @param parse - Template to IR; may throw.
 * @returns Template to IR, memoized.
 */
export const parsedTemplates = (
  parse: (template: string) => IRMessage,
): ((template: string) => IRMessage) =>
  cachedParse((template) => (isPlain(template) ? AS_IS : parse(template)), MAX_TEMPLATES);

/**
 * A registry's templates (it may replace a template's IR, or hold it later): looked up on every
 * use; one it does not hold resolves to {@link AS_IS} when plain, else throws.
 *
 * @param lookup - Template to IR, `undefined` for a template the registry does not hold.
 * @param missing - The error for a template that is neither held nor plain.
 * @returns Template to IR.
 */
export const registryTemplates =
  (
    lookup: (template: string) => IRMessage | undefined,
    missing: (template: string) => Error,
  ): ((template: string) => IRMessage) =>
  (template) => {
    const ir = lookup(template);
    if (ir !== undefined) return ir;
    if (isPlain(template)) return AS_IS;
    throw missing(template);
  };

/**
 * Build an ICU adapter around a template resolver ({@link parsedTemplates} or
 * {@link registryTemplates}). Each call evaluates the template's IR in a fresh `Env`. A template
 * that needs parsing reaches the parser or registry, which may throw; the error then reaches
 * `createIntl` as a `"format-error"`.
 *
 * @param options - Named styles and formatter cache size.
 * @param irOf - Template to IR ({@link AS_IS} for a plain template).
 * @returns A `SyntaxAdapter<"icu">` owning its formatter caches.
 */
export function createICUAdapter(
  options: ICUSyntaxOptions | undefined,
  irOf: (template: string) => IRMessage,
): SyntaxAdapter<"icu"> {
  const st = createState(options);
  // oxlint-disable-next-line eslint/max-params -- Hot path: an options object would allocate per call.
  const run = (
    template: string,
    params: Params,
    locale: string,
    context: FormatContext | undefined,
    toParts: boolean,
  ): Out => {
    const ir = irOf(template);
    if (ir === AS_IS) return toParts ? itemsOf(template) : template;
    try {
      return evalParts(
        {
          st,
          params,
          locale,
          timeZone: context?.timeZone ?? st.timeZone,
          toParts,
          missing: context?.reportMissingParam,
          tools: undefined,
        },
        ir.parts,
        undefined,
      );
    } catch (error) {
      throw contextError(error, template, locale);
    }
  };
  const adapter: SyntaxAdapter<"icu"> = {
    id: "icu",
    format: Object.assign(
      (template: string, params: Params, locale: string, context?: FormatContext) =>
        run(template, params, locale, context, false),
      { [PLAIN]: isPlain },
    ),
    formatToParts: (template, params, locale, context) =>
      toMessageParts(itemsOf(run(template, params, locale, context, true))),
  };
  // Development only: production builds drop the statement whole, with `icuParamKinds` (the
  // guard of `createEngine`, core/intl.ts).
  if (
    ((typeof process === "object" && typeof Deno !== "object") ||
      typeof __TYPEDINTL_DEV__ === "boolean") &&
    process.env.NODE_ENV !== "production"
  ) {
    // A template's params are read from its IR, kept by a parser's adapter as for formatting.
    Object.assign(adapter, {
      paramKinds: (template: string) =>
        NEEDS_PARSE_RE.test(template) ? icuParamKinds(irOf(template)) : {},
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
