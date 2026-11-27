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

export type PlainDateInput =
  | Date
  | number
  | `${number}-${number}-${number}`
  | (string & NonNullable<unknown>);

export interface IntlFormattersConfig {
  locale: string;
  timeZone?: string | undefined;
  now?: Date | number | (() => Date | number) | undefined;
  calendar?: string | undefined;
  numberingSystem?: string | undefined;
  cacheSize?: number | undefined;
}

export interface IntlFormatters {
  readonly locale: string;
  readonly cache: BoundedCache<object>;
  plainDate(date: PlainDateInput, options?: Omit<Intl.DateTimeFormatOptions, "timeZone">): string;
  datetime(date?: Date | number | string, options?: Intl.DateTimeFormatOptions): string;
  number(value: number, options?: Intl.NumberFormatOptions): string;
  money(minorUnits: number, currency: string, options?: Intl.NumberFormatOptions): string;
  relativeTime(
    value: number,
    unit: Intl.RelativeTimeFormatUnit,
    options?: Intl.RelativeTimeFormatOptions,
  ): string;
  relativeTime(date: Date | number, options?: Intl.RelativeTimeFormatOptions): string;
  formatList(items: Iterable<string>, options?: Intl.ListFormatOptions): string;
  displayName(code: string, options: Intl.DisplayNamesOptions): string | undefined;
  createCollator(options?: Intl.CollatorOptions): Intl.Collator;
  graphemeLength(text: string): number;
  truncateGraphemes(text: string, maxGraphemes: number, ellipsis?: string): string;
}

const UNITS: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
  ["year", 31536e3],
  ["month", 2592e3],
  ["week", 604800],
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
];

const DT_OVERRIDE_RE = /^(calendar|numberingSystem|timeZone|hour12|hourCycle)$/u;

/** Create locale-bound formatters backed by an isolated bounded Intl cache. */
export function createIntlFormatters(config: IntlFormattersConfig): IntlFormatters {
  const {
    locale: l,
    timeZone: tz,
    now,
    calendar = "gregory",
    numberingSystem = "latn",
    cacheSize,
  } = config;
  const cache = createBoundedCache<object>(cacheSize);
  let rtfLocale = l;
  try {
    rtfLocale = new Intl.Locale(l, { numberingSystem }).toString();
  } catch {
    rtfLocale = l;
  }

  const getNow = (): number => Number(typeof now === "function" ? now() : (now ?? Date.now()));

  const dt = (
    d: Date,
    o: Intl.DateTimeFormatOptions | undefined,
    z: string | undefined,
    tm?: number,
  ): string => {
    const hasFormatField = o !== undefined && Object.keys(o).some((k) => !DT_OVERRIDE_RE.test(k));
    const baseOpts: Intl.DateTimeFormatOptions = hasFormatField
      ? { calendar, numberingSystem, ...o }
      : {
          calendar,
          numberingSystem,
          dateStyle: "medium",
          ...(tm === undefined ? {} : { timeStyle: "short" }),
          ...o,
        };
    return getDateTimeFormat(
      l,
      z !== undefined && z.length > 0 ? { ...baseOpts, timeZone: z } : baseOpts,
      cache,
    ).format(d);
  };

  const nf = (v: number, o?: Intl.NumberFormatOptions): string =>
    getNumberFormat(l, { numberingSystem, signDisplay: "negative", ...o }, cache).format(v + 0);

  const seg = (s: string): Intl.SegmentData[] => [
    ...getSegmenter(l, { granularity: "grapheme" }, cache).segment(s),
  ];

  return {
    locale: l,
    cache,

    plainDate(v, o) {
      const s = typeof v === "string";
      const d = new Date(s ? `${v}T00:00:00Z` : v);
      if (s && d.toISOString().slice(0, 10) !== v) throw new RangeError();
      return dt(d, o, "UTC");
    },

    datetime: (d, o) => dt(new Date(d ?? getNow()), o, o?.timeZone ?? tz, 1),

    number: nf,

    money(m, currency, o) {
      const cur: Intl.NumberFormatOptions = { style: "currency", currency };
      const frac = getNumberFormat(l, cur, cache).resolvedOptions().maximumFractionDigits ?? 2;
      return nf(m / 10 ** frac, { ...o, ...cur });
    },

    relativeTime(
      v: number | Date,
      u?: Intl.RelativeTimeFormatUnit | Intl.RelativeTimeFormatOptions,
      o?: Intl.RelativeTimeFormatOptions,
    ) {
      let amount: number;
      let unit: Intl.RelativeTimeFormatUnit;
      let opts: Intl.RelativeTimeFormatOptions | undefined;
      if (typeof u === "string" && typeof v === "number") {
        amount = v;
        unit = u;
        opts = o;
      } else {
        const diff = (Number(v) - getNow()) / 1e3;
        opts = typeof u === "string" ? o : u;
        let chosenUnit: Intl.RelativeTimeFormatUnit = "second";
        let chosenAmount = Math.round(diff);
        for (const [k, s] of UNITS) {
          if (Math.abs(diff) >= s || s === 1) {
            chosenAmount = Math.round(diff / s);
            chosenUnit = k;
            break;
          }
        }
        amount = chosenAmount;
        unit = chosenUnit;
      }
      return getRelativeTimeFormat(rtfLocale, opts, cache).format(amount + 0, unit);
    },

    formatList: (i, o) => getListFormat(l, o, cache).format(i),
    displayName: (c, o) => getDisplayNames(l, o, cache).of(c),
    createCollator: (o) => getCollator(l, { numeric: true, sensitivity: "base", ...o }, cache),
    graphemeLength: (s) => seg(s).length,

    truncateGraphemes(t, max, el = "") {
      if (max <= 0) return "";
      const a = seg(t);
      if (a.length <= max) return t;
      const cut = max - seg(el).length;
      const boundary = cut > 0 ? a[cut] : undefined;
      return (boundary === undefined ? "" : t.slice(0, boundary.index)) + el;
    },
  };
}
