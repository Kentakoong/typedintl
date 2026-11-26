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

export type PlainDateInput = Date | number | `${number}-${number}-${number}` | (string & {});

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

const UNITS: Record<string, number> = {
  year: 31536e3,
  month: 2592e3,
  week: 604800,
  day: 86400,
  hour: 3600,
  minute: 60,
  second: 1,
};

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

  const getNow = (): number => Number(typeof now === "function" ? now() : (now ?? Date.now()));

  const dt = (
    d: Date,
    o: Intl.DateTimeFormatOptions | undefined,
    z: string | undefined,
    tm?: number,
  ): string =>
    getDateTimeFormat(
      l,
      {
        calendar,
        numberingSystem,
        ...(o &&
        Object.keys(o).some(
          (k) => !/^(calendar|numberingSystem|timeZone|hour12|hourCycle)$/.test(k),
        )
          ? o
          : { dateStyle: "medium", ...(tm ? { timeStyle: "short" } : {}), ...o }),
        ...(z ? { timeZone: z } : {}),
      },
      cache,
    ).format(d);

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
      return nf(
        m /
          10 ** (getNumberFormat(l, cur, cache).resolvedOptions().maximumFractionDigits as number),
        { ...o, ...cur },
      );
    },

    relativeTime(
      v: number | Date,
      u?: Intl.RelativeTimeFormatUnit | Intl.RelativeTimeFormatOptions,
      o?: Intl.RelativeTimeFormatOptions,
    ) {
      if (typeof u !== "string") {
        const diff = (Number(v) - getNow()) / 1e3;
        o = u;
        for (const k in UNITS) {
          const s = UNITS[k]!;
          if (Math.abs(diff) >= s || s === 1) {
            v = Math.round(diff / s);
            u = k as Intl.RelativeTimeFormatUnit;
            break;
          }
        }
      }
      return getRelativeTimeFormat(
        l,
        { numberingSystem, ...o } as Intl.RelativeTimeFormatOptions,
        cache,
      ).format((v as number) + 0, u as Intl.RelativeTimeFormatUnit);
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
      return (cut > 0 ? t.slice(0, a[cut]!.index) : "") + el;
    },
  };
}
