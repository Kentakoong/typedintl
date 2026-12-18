import {
  type BoundedCache,
  createBoundedCache,
  getCollator,
  getDateTimeFormat,
  getDisplayNames,
  getListFormat,
  getNumberFormat,
  getRelativeTimeFormat,
  getSegmenter,
} from "./cache.js";

/** Calendar date input: a `Date`, an epoch in ms, or a `YYYY-MM-DD` string (never shifted across time zones). */
export type PlainDateInput =
  | Date
  | number
  | `${number}-${number}-${number}`
  | (string & NonNullable<unknown>);

/** Configuration for {@link createIntlFormatters}. */
export interface IntlFormattersConfig {
  /** BCP 47 locale all formatters are bound to, e.g. `"en-US"`. */
  locale: string;
  /**
   * IANA time zone for `datetime` and for `Date`/epoch `plainDate` inputs.
   * @default undefined (system zone for `datetime`, UTC for `plainDate`)
   */
  timeZone?: string | undefined;
  /**
   * Clock used by `datetime()` and the `Date` form of `relativeTime()`; a fixed value or a getter.
   * @default Date.now()
   */
  now?: Date | number | (() => Date | number) | undefined;
  /**
   * Calendar system for date formatting.
   * @default "gregory"
   */
  calendar?: string | undefined;
  /**
   * Numbering system for numbers, dates and relative times.
   * @default "latn"
   */
  numberingSystem?: string | undefined;
  /**
   * Maximum cached `Intl` instances; `0` disables caching.
   * @default 4096
   */
  cacheSize?: number | undefined;
}

/** Locale-bound formatting helpers returned by {@link createIntlFormatters}. */
export interface IntlFormatters {
  /** The locale these formatters are bound to. */
  readonly locale: string;
  /** The isolated cache holding this instance's `Intl` objects. */
  readonly cache: BoundedCache<object>;
  /**
   * Format a calendar date. `YYYY-MM-DD` strings are never shifted across time zones;
   * `Date`/epoch inputs are read in the configured `timeZone` (UTC when none is set).
   *
   * @param date - Date, epoch ms or `YYYY-MM-DD` string.
   * @param options - Extra `Intl.DateTimeFormat` options (the time zone is fixed).
   * @returns The formatted date.
   * @throws {RangeError} When a string input is not a real calendar date.
   */
  plainDate(date: PlainDateInput, options?: Omit<Intl.DateTimeFormatOptions, "timeZone">): string;
  /**
   * Format a date and time.
   *
   * @param date - Date, epoch ms or date string.
   * @param options - Extra `Intl.DateTimeFormat` options.
   * @default date The current time from `now`
   * @returns The formatted date and time.
   */
  datetime(date?: Date | number | string, options?: Intl.DateTimeFormatOptions): string;
  /**
   * Format a number.
   *
   * @param value - Number to format.
   * @param options - `Intl.NumberFormat` options.
   * @returns The formatted number.
   */
  number(value: number, options?: Intl.NumberFormatOptions): string;
  /**
   * Format an amount given in minor units (cents) as currency.
   *
   * @param minorUnits - Amount in the currency's minor unit, e.g. `1999` for 19.99 USD.
   * @param currency - ISO 4217 code.
   * @param options - Extra `Intl.NumberFormat` options.
   * @returns The formatted amount.
   */
  money(minorUnits: number, currency: string, options?: Intl.NumberFormatOptions): string;
  /**
   * Format a relative time from an explicit amount and unit.
   *
   * @param value - Signed amount, e.g. `-3`.
   * @param unit - Unit of `value`.
   * @param options - `Intl.RelativeTimeFormat` options.
   * @returns e.g. "3 days ago".
   */
  relativeTime(
    value: number,
    unit: Intl.RelativeTimeFormatUnit,
    options?: Intl.RelativeTimeFormatOptions,
  ): string;
  /**
   * Format a relative time between `now` and a date, choosing the best unit.
   *
   * @param date - Target date or epoch ms.
   * @param options - `Intl.RelativeTimeFormat` options.
   * @returns e.g. "in 2 hours".
   */
  relativeTime(date: Date | number, options?: Intl.RelativeTimeFormatOptions): string;
  /**
   * Join items with locale list punctuation.
   *
   * @param items - Strings to join.
   * @param options - `Intl.ListFormat` options.
   * @returns e.g. "a, b, and c".
   */
  formatList(items: Iterable<string>, options?: Intl.ListFormatOptions): string;
  /**
   * Look up a localized display name.
   *
   * @param code - Region, language, currency, ... code.
   * @param options - `Intl.DisplayNames` options (`type` is required).
   * @returns The name, or `undefined` when unknown.
   */
  displayName(code: string, options: Intl.DisplayNamesOptions): string | undefined;
  /**
   * Create a collator for sorting.
   *
   * @param options - Overrides for the defaults `{ numeric: true, sensitivity: "base" }`.
   * @returns A cached `Intl.Collator`.
   */
  createCollator(options?: Intl.CollatorOptions): Intl.Collator;
  /**
   * Count user-perceived characters.
   *
   * @param text - Text to measure.
   * @returns The number of grapheme clusters.
   */
  graphemeLength(text: string): number;
  /**
   * Truncate without splitting grapheme clusters (emoji, combining marks).
   *
   * @param text - Text to truncate.
   * @param maxGraphemes - Maximum graphemes in the result, ellipsis included.
   * @param ellipsis - Suffix added when truncated; dropped if it leaves no room for content.
   * @default ellipsis ""
   * @returns The original text if short enough, otherwise the truncated text.
   */
  truncateGraphemes(text: string, maxGraphemes: number, ellipsis?: string): string;
}

const MS_PER_SECOND = 1e3;

/** Relative time units from largest to smallest, with their length in seconds (month = 30 days, year = 365 days). */
const RELATIVE_TIME_UNITS: readonly { unit: Intl.RelativeTimeFormatUnit; seconds: number }[] = [
  { unit: "year", seconds: 31_536_000 },
  { unit: "month", seconds: 2_592_000 },
  { unit: "week", seconds: 604_800 },
  { unit: "day", seconds: 86_400 },
  { unit: "hour", seconds: 3600 },
  { unit: "minute", seconds: 60 },
  { unit: "second", seconds: 1 },
];

/** Matches option names that only override the base preset instead of selecting a format. */
const DATE_OVERRIDE_OPTION_RE = /^(calendar|numberingSystem|timeZone|hour12|hourCycle)$/u;
const GRAPHEME_SEGMENTER_OPTIONS: Intl.SegmenterOptions = { granularity: "grapheme" };
const CURRENCY_STYLE: Intl.NumberFormatOptions = { style: "currency" };

const withTimeZone = (
  options: Intl.DateTimeFormatOptions,
  timeZone: string | undefined,
): Intl.DateTimeFormatOptions =>
  timeZone !== undefined && timeZone.length > 0 ? { ...options, timeZone } : options;

/** Values made once per caller options object and key. */
type OptionsMemo<TKey, TValue> = WeakMap<object, Map<TKey, TValue>>;

/**
 * What `make()` returns for `options` and `key`, made once. Merging defaults into caller options
 * made a new object per call, which missed the cache's identity tier (a call with hoisted options
 * took ~3x one without). Options objects are treated as immutable once passed, as the cache
 * treats them.
 */
const memoized = <TKey, TValue>(
  memo: OptionsMemo<TKey, TValue>,
  options: object,
  key: TKey,
  make: () => TValue,
): TValue => {
  let byKey = memo.get(options);
  if (byKey === undefined) memo.set(options, (byKey = new Map<TKey, TValue>()));
  let value = byKey.get(key);
  if (value === undefined) {
    // Only currency varies freely. Keep default and hoisted options bounded on servers.
    if (byKey.size >= 256) byKey.clear();
    byKey.set(key, (value = make()));
  }
  return value;
};

/** Locale-level settings shared by the date helpers. */
interface DateEnv {
  readonly locale: string;
  readonly calendar: string;
  readonly numberingSystem: string;
  readonly cache: BoundedCache<object>;
  /** Merged options per caller options object and preset. */
  readonly merged: OptionsMemo<object, Intl.DateTimeFormatOptions>;
}

/** Zone, base options and preset for one kind of date formatting. */
interface DateTarget {
  readonly zone: string | undefined;
  readonly base: Intl.DateTimeFormatOptions;
  readonly preset: Intl.DateTimeFormatOptions;
}

/**
 * Formats `date` with the preset when no options are given. With options, a format field
 * (e.g. `month`) replaces the base `dateStyle`; override-only options keep it.
 */
const formatDateTime = (
  env: DateEnv,
  date: Date,
  options: Intl.DateTimeFormatOptions | undefined,
  { zone, base, preset }: DateTarget,
): string => {
  const { locale, calendar, numberingSystem, cache } = env;
  if (options === undefined) return getDateTimeFormat(locale, preset, cache).format(date);
  // The zone is fixed per preset, or comes from `options` (`datetime`), so the pair decides it.
  const resolved = memoized(env.merged, options, preset, () => {
    const hasFormatField = Object.keys(options).some((name) => !DATE_OVERRIDE_OPTION_RE.test(name));
    const merged = hasFormatField
      ? { calendar, numberingSystem, ...options }
      : { ...base, ...options };
    return withTimeZone(merged, zone);
  });
  return getDateTimeFormat(locale, resolved, cache).format(date);
};

/** Parses `YYYY-MM-DD` as a UTC midnight date, rejecting overflow dates such as 2025-02-31. */
const parsePlainDate = (date: string): Date => {
  const parsed = new Date(`${date}T00:00:00Z`);
  // The round-trip check rejects overflow dates that `Date` would roll over.
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new RangeError(`[typedintl] Invalid plain date "${date}"`);
  }
  return parsed;
};

/** Picks the largest unit that still rounds to a non-zero amount (59.6 s -> "in 1 minute"). */
const pickRelativeUnit = (
  diffSeconds: number,
): { amount: number; unit: Intl.RelativeTimeFormatUnit } => {
  let index = RELATIVE_TIME_UNITS.findIndex(({ seconds }) => Math.abs(diffSeconds) >= seconds);
  if (index === -1) index = RELATIVE_TIME_UNITS.length - 1;
  let amount = Math.round(diffSeconds);
  let unit: Intl.RelativeTimeFormatUnit = "second";
  // Pick the unit after rounding: 59.6 s -> "in 1 minute", 23.6 h -> "in 1 day".
  for (
    let current = RELATIVE_TIME_UNITS[index];
    current !== undefined;
    current = RELATIVE_TIME_UNITS[--index]
  ) {
    amount = Math.round(diffSeconds / current.seconds);
    unit = current.unit;
    const larger = RELATIVE_TIME_UNITS[index - 1];
    if (larger === undefined || Math.abs(amount) * current.seconds < larger.seconds) break;
  }
  return { amount, unit };
};

/** The locale with the numbering system applied, falling back to `locale` when invalid. */
const withNumberingSystem = (locale: string, numberingSystem: string): string => {
  try {
    return new Intl.Locale(locale, { numberingSystem }).toString();
  } catch {
    return locale;
  }
};

interface RelativeArgs {
  readonly amount: number;
  readonly unit: Intl.RelativeTimeFormatUnit;
  readonly options?: Intl.RelativeTimeFormatOptions | undefined;
}

/** Normalizes `(value, unit, options)` and `(date, options)` call shapes to amount/unit/options. */
const resolveRelative = (
  valueOrDate: number | Date,
  unitOrOptions: Intl.RelativeTimeFormatUnit | Intl.RelativeTimeFormatOptions | undefined,
  maybeOptions: Intl.RelativeTimeFormatOptions | undefined,
  nowMs: number,
): RelativeArgs => {
  if (typeof unitOrOptions === "string" && typeof valueOrDate === "number") {
    return { amount: valueOrDate, unit: unitOrOptions, options: maybeOptions };
  }
  const diffSeconds = (Number(valueOrDate) - nowMs) / MS_PER_SECOND;
  return {
    ...pickRelativeUnit(diffSeconds),
    options: typeof unitOrOptions === "string" ? maybeOptions : unitOrOptions,
  };
};

/** Truncates to `maxGraphemes` user-perceived characters, reserving room for `ellipsis`. */
const truncateByGraphemes = (
  segmentGraphemes: (text: string) => Intl.SegmentData[],
  text: string,
  maxGraphemes: number,
  ellipsis: string,
): string => {
  const max = Math.floor(maxGraphemes);
  if (!(max > 0)) return "";
  const graphemes = segmentGraphemes(text);
  if (graphemes.length <= max) return text;
  const cutAt = max - (ellipsis === "" ? 0 : segmentGraphemes(ellipsis).length);
  // An ellipsis that leaves no room for content is dropped (hard truncation).
  return text.slice(0, graphemes[cutAt > 0 ? cutAt : max]?.index) + (cutAt > 0 ? ellipsis : "");
};

/** `number` and `money` of {@link createIntlFormatters}. */
const createNumberFormatters = (
  locale: string,
  numberingSystem: string,
  cache: BoundedCache<object>,
): Pick<IntlFormatters, "number" | "money"> => {
  const numberDefaults: Intl.NumberFormatOptions = { numberingSystem, signDisplay: "negative" };
  const numberMerged: OptionsMemo<undefined, Intl.NumberFormatOptions> = new WeakMap();
  /** Per caller options (`numberDefaults` for none) and currency: digits and merged options. */
  const moneyMerged: OptionsMemo<
    string,
    { readonly digits: number; readonly options: Intl.NumberFormatOptions }
  > = new WeakMap();
  return {
    // `+ 0` turns -0 into 0 so "-0" is never printed.
    number: (value, options) =>
      getNumberFormat(
        locale,
        options === undefined
          ? numberDefaults
          : memoized(numberMerged, options, undefined, () => ({ ...numberDefaults, ...options })),
        cache,
      ).format(value + 0),
    money: (minorUnits, currency, options) => {
      const { digits, options: merged } = memoized(
        moneyMerged,
        options ?? numberDefaults,
        currency,
        () => {
          const currencyOptions: Intl.NumberFormatOptions = { ...CURRENCY_STYLE, currency };
          const resolved = getNumberFormat(locale, currencyOptions, cache).resolvedOptions();
          return {
            digits: resolved.maximumFractionDigits ?? 2,
            options: { ...numberDefaults, ...options, ...currencyOptions },
          };
        },
      );
      return getNumberFormat(locale, merged, cache).format(minorUnits / 10 ** digits + 0);
    },
  };
};

/**
 * Create locale-bound formatters backed by an isolated bounded Intl cache.
 *
 * @param config - Locale and optional time zone, clock, calendar, numbering system and cache size.
 * @returns Formatters bound to `config.locale`.
 * @example
 * ```ts
 * const intl = createIntlFormatters({ locale: "en-US", timeZone: "UTC" });
 * intl.plainDate("2025-01-31"); // "Jan 31, 2025"
 * intl.money(1999, "USD"); // "$19.99"
 * ```
 */
export function createIntlFormatters(config: IntlFormattersConfig): IntlFormatters {
  const { locale, timeZone, now, cacheSize } = config;
  const calendar = config.calendar ?? "gregory";
  const numberingSystem = config.numberingSystem ?? "latn";
  const cache = createBoundedCache<object>(cacheSize);
  const relativeTimeLocale = withNumberingSystem(locale, numberingSystem);
  const dateEnv: DateEnv = { locale, calendar, numberingSystem, cache, merged: new WeakMap() };

  const getNow = (): number => Number(typeof now === "function" ? now() : (now ?? Date.now()));

  // Stable default option objects let the cache's identity tier skip key serialization.
  const dateBase: Intl.DateTimeFormatOptions = { calendar, numberingSystem, dateStyle: "medium" };
  const dateTimeBase: Intl.DateTimeFormatOptions = { ...dateBase, timeStyle: "short" };
  const plainUtcPreset = withTimeZone(dateBase, "UTC");
  const plainZonedPreset = withTimeZone(dateBase, timeZone ?? "UTC");
  const dateTimePreset = withTimeZone(dateTimeBase, timeZone);
  const segmentGraphemes = (text: string): Intl.SegmentData[] => [
    ...getSegmenter(locale, GRAPHEME_SEGMENTER_OPTIONS, cache).segment(text),
  ];

  return {
    locale,
    cache,

    plainDate(date, options) {
      if (typeof date !== "string") {
        return formatDateTime(dateEnv, new Date(date), options, {
          zone: timeZone ?? "UTC",
          base: dateBase,
          preset: plainZonedPreset,
        });
      }
      return formatDateTime(dateEnv, parsePlainDate(date), options, {
        zone: "UTC",
        base: dateBase,
        preset: plainUtcPreset,
      });
    },

    datetime: (date, options) =>
      formatDateTime(dateEnv, new Date(date ?? getNow()), options, {
        zone: options?.timeZone ?? timeZone,
        base: dateTimeBase,
        preset: dateTimePreset,
      }),

    ...createNumberFormatters(locale, numberingSystem, cache),

    relativeTime(
      valueOrDate: number | Date,
      unitOrOptions?: Intl.RelativeTimeFormatUnit | Intl.RelativeTimeFormatOptions,
      maybeOptions?: Intl.RelativeTimeFormatOptions,
    ) {
      const { amount, unit, options } = resolveRelative(
        valueOrDate,
        unitOrOptions,
        maybeOptions,
        getNow(),
      );
      return getRelativeTimeFormat(relativeTimeLocale, options, cache).format(amount + 0, unit);
    },

    formatList: (items, options) => getListFormat(locale, options, cache).format(items),
    displayName: (code, options) => getDisplayNames(locale, options, cache).of(code),
    createCollator: (options) =>
      getCollator(locale, { numeric: true, sensitivity: "base", ...options }, cache),
    graphemeLength: (text) => segmentGraphemes(text).length,

    truncateGraphemes: (text, maxGraphemes, ellipsis = "") =>
      truncateByGraphemes(segmentGraphemes, text, maxGraphemes, ellipsis),
  };
}
