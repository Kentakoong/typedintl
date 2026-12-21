import { construct, getDateTimeFormat, getListFormat, getNumberFormat } from "./cache.js";

/**
 * Ranges, durations and word counts. Standalone functions, not members of `createIntlFormatters`,
 * so an app that never writes a range does not ship them; each shares the formatter cache of
 * `getNumberFormat` and its neighbours.
 */

/** A calendar date (`YYYY-MM-DD`, never shifted across time zones). */
export type PlainDate = `${number}-${number}-${number}`;

/** Parts of a length of time for {@link formatDuration}: whole numbers of one sign. */
export interface DurationParts {
  readonly years?: number | undefined;
  readonly months?: number | undefined;
  readonly weeks?: number | undefined;
  readonly days?: number | undefined;
  readonly hours?: number | undefined;
  readonly minutes?: number | undefined;
  readonly seconds?: number | undefined;
  readonly milliseconds?: number | undefined;
}

/** How wide {@link formatDuration} writes each unit. */
export type DurationStyle = "long" | "short" | "narrow";

/**
 * Options of {@link formatDuration}, as `Intl.DurationFormat` reads them: `style` sets the width of
 * every unit and how the parts are joined (`narrow`: by spaces alone in most locales); a unit's own
 * width overrides it (`{ style: "narrow", hours: "short" }`).
 */
export interface DurationOptions {
  readonly style?: DurationStyle | undefined;
  readonly years?: DurationStyle | undefined;
  readonly months?: DurationStyle | undefined;
  readonly weeks?: DurationStyle | undefined;
  readonly days?: DurationStyle | undefined;
  readonly hours?: DurationStyle | undefined;
  readonly minutes?: DurationStyle | undefined;
  readonly seconds?: DurationStyle | undefined;
  readonly milliseconds?: DurationStyle | undefined;
}

/** Options of the range formatters: the text between the ends. */
export interface RangeOptions {
  /**
   * Written between the two ends in place of the locale's range mark and the spaces around it
   * (`"–"` gives `3–5` where the locale writes `3-5`, and `15%–20%` for `15% – 20%`), or a
   * function of that mark, to keep some (`enDash` turns a hyphen into
   * an en dash and keeps Japanese `～`). With a separator, the thin and no-break spaces Intl
   * writes (which differ between ICU versions, so between server and browser) become plain
   * spaces. Unset, the locale's own mark and spaces stay.
   */
  readonly separator?: string | ((mark: string) => string) | undefined;
}

/**
 * A `separator` that writes a hyphen range mark as an en dash and leaves every other mark as the
 * locale writes it (Japanese `～`, Korean ` ~ `): `joinRange("en", "3", "5", { separator: enDash })`
 * is `3–5` where the locale writes `3-5`.
 *
 * @param mark - The range mark the locale writes.
 * @returns The mark, with a hyphen turned into an en dash.
 */
export const enDash = (mark: string): string => mark.replace("-", "–");

/** The thin and no-break spaces Intl writes, which differ between ICU versions. */
const SPACES_RE = /[\u00A0\u2009\u202F]/gu;

/** A range mark with its spaces: the hyphen, figure dash, en dash or (full-width) tilde CLDR writes. */
const RANGE_MARK_RE = /\s*[-‒–~～]\s*/u;

type RangePart = Readonly<{ value: string; source: string }>;

/**
 * A formatted range with `separator` in place of the range mark between its ends: only the shared
 * text between the start and the end is read, so a word both ends share (Vietnamese `lúc`) stays.
 * A range whose ends collapse into one has no end, and stays as it is.
 */
function separated(parts: readonly RangePart[], separator: RangeOptions["separator"]): string {
  let text = "";
  let run = "";
  let last = "";
  for (const { source, value } of parts) {
    if (source === "shared") {
      run += value;
    } else {
      text +=
        (last === "startRange" && source === "endRange" && separator !== undefined
          ? run.replace(RANGE_MARK_RE, typeof separator === "string" ? () => separator : separator)
          : run) + value;
      run = "";
      last = source;
    }
  }
  return separator === undefined ? text + run : (text + run).replaceAll(SPACES_RE, " ");
}

/** Option names that only adjust a date preset instead of selecting a format. */
const DATE_OVERRIDE_RE = /^(calendar|numberingSystem|timeZone|hour12|hourCycle)$/u;

/** Parses `YYYY-MM-DD` as a UTC midnight date, rejecting overflow dates such as 2025-02-31. */
const parsePlainDate = (date: string): Date => {
  const parsed = new Date(`${date}T00:00:00Z`);
  // The round-trip check rejects overflow dates that `Date` would roll over.
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new RangeError(`[typedintl] Invalid plain date "${date}"`);
  }
  return parsed;
};

/**
 * Format a range of numbers as one phrase (`3-5`, `3-5 km`): the locale's separator, and a shared
 * unit or currency written once.
 *
 * @param locale - BCP 47 locale.
 * @param start - First number.
 * @param end - Last number; not below `start`.
 * @param options - `Intl.NumberFormat` options, and `separator` (see {@link RangeOptions}).
 * @returns The range, or `~3` when both ends round to the same text.
 * @throws {RangeError} When a bound is `NaN`, or `start` is greater than `end`.
 */
export function formatNumberRange(
  locale: string,
  start: number,
  end: number,
  options?: Intl.NumberFormatOptions & RangeOptions,
): string {
  if (start > end) {
    throw new RangeError(
      `[typedintl] formatNumberRange: start ${start} is greater than end ${end}`,
    );
  }
  if (options?.separator === undefined)
    return getNumberFormat(locale, options).formatRange(start, end);
  const { separator, ...format } = options;
  return separated(getNumberFormat(locale, format).formatRangeToParts(start, end), separator);
}

/**
 * Join two ends formatted apart (each with its own label or style) with the range mark the locale
 * writes between the ends of a number range in that format: `20–80`, Spanish `20-80`, Japanese
 * `20～80`.
 *
 * @param locale - BCP 47 locale.
 * @param start - The first end, formatted.
 * @param end - The last end, formatted.
 * @param options - The `Intl.NumberFormat` options the ends were written with (the mark is read
 * from them: `15% – 20%` in English), and `separator` (see {@link RangeOptions}).
 * @returns The range.
 */
export function joinRange(
  locale: string,
  start: string,
  end: string,
  { separator, ...options }: Intl.NumberFormatOptions & RangeOptions = {},
): string {
  const text = start + rangeSeparator(getNumberFormat(locale, options), separator) + end;
  return separator === undefined ? text : text.replaceAll(SPACES_RE, " ");
}

/** Two instants apart in every field a date format shows, year to minute. */
const SAMPLE_START = 978310800000; // 2001-01-01T01:00Z
const SAMPLE_END = 1012615260000; // 2002-02-02T02:01Z

const marks = /*#__PURE__*/ new WeakMap<object, string>();

/** The literal text shared by the parts of `run`. */
const sharedText = (run: readonly RangePart[]): string =>
  run.map(({ source, value }) => (source === "shared" ? value : "")).join("");

/**
 * The range mark a format writes between the ends of a range: the text its `formatRangeToParts`
 * marks as shared between the two ends, without a word every end opens or closes with
 * (Vietnamese `lúc`).
 *
 * @param format - An `Intl.NumberFormat` or `Intl.DateTimeFormat`, as the ends are written.
 * @param separator - As {@link RangeOptions.separator}: written in place of the mark and the
 * spaces around it, or a function of the mark.
 * @returns The mark: `–`, Japanese `～`, Korean ` ~ `; or what `separator` makes of it.
 */
export function rangeSeparator(
  format: Intl.NumberFormat | Intl.DateTimeFormat,
  separator?: RangeOptions["separator"],
): string {
  let mark = marks.get(format);
  if (mark === undefined) {
    if (!(format instanceof Intl.DateTimeFormat || format instanceof Intl.NumberFormat)) {
      throw new TypeError("[typedintl] rangeSeparator: not an Intl format");
    }
    const parts: readonly RangePart[] =
      format instanceof Intl.DateTimeFormat
        ? format.formatRangeToParts(SAMPLE_START, SAMPLE_END)
        : format.formatRangeToParts(0, 1);
    const first = parts.findIndex(({ source }) => source === "startRange");
    const last = parts.findIndex(({ source }) => source === "endRange");
    if (first < 0 || last < 0) {
      // The sample's ends collapsed into one (a coarse rounding): no mark is written there.
      mark = "–";
    } else {
      const opening = sharedText(parts.slice(0, first));
      const between = sharedText(parts.slice(first, last));
      const closing = sharedText(
        parts.slice(parts.findLastIndex(({ source }) => source === "endRange") + 1),
      );
      mark = between.slice(
        between.startsWith(closing) ? closing.length : 0,
        between.endsWith(opening) ? between.length - opening.length : undefined,
      );
    }
    marks.set(format, mark);
  }
  return separator === undefined
    ? mark
    : mark
        .replace(RANGE_MARK_RE, typeof separator === "string" ? () => separator : separator)
        .replaceAll(SPACES_RE, " ");
}

const paddings = /*#__PURE__*/ new WeakMap<Intl.DateTimeFormat, string>();

/**
 * The digit the format's single time pads its hour with, or "" when it does not: some languages'
 * interval patterns drop the padding their single-time pattern has (`0:00-1:00` for `00:00`), and
 * the digit is the numbering system's own (`۰` in Persian).
 */
function padDigit(format: Intl.DateTimeFormat): string {
  let digit = paddings.get(format);
  if (digit === undefined) {
    const hour =
      format.formatToParts(SAMPLE_START).find(({ type }) => type === "hour")?.value ?? "";
    digit = hour.length === 2 ? hour.slice(0, 1) : "";
    paddings.set(format, digit);
  }
  return digit;
}

/**
 * Whether the zone offset changes between the ends, so one label would be wrong for one end and
 * each carries its own. Ends that read the same apart from the label (a date alone, on the day of
 * the change) keep Intl's one, and so does a range to which Intl added fields (the dates of a
 * time-only range over days), which it labels at both ends.
 */
const labelsEachEnd = (
  format: Intl.DateTimeFormat,
  [from, to]: readonly [Date, Date],
  parts: readonly { type: string }[],
): boolean => {
  const read = (date: Date): readonly [string, string] => {
    const zone =
      format.formatToParts(date).find(({ type }) => type === "timeZoneName")?.value ?? "";
    return [zone, format.format(date).replace(zone, "")];
  };
  const [zoneFrom, restFrom] = read(from);
  const [zoneTo, restTo] = read(to);
  const single = new Set<string>(format.formatToParts(from).map(({ type }) => type));
  return zoneFrom !== zoneTo && restFrom !== restTo && parts.every(({ type }) => single.has(type));
};

/** Option names that write the date of an end (the rest write its time and label). */
const DATE_FIELD_RE = /^(weekday|era|year|month|day|dateStyle)$/u;

/**
 * The format of the second end of a range whose ends are labelled apart: when both ends fall on
 * the same date as the format writes it, its time and label alone (`01:00 GMT-4–02:00 GMT-5`, as
 * Intl's own same-day range reads), else the format itself.
 */
function endFormat(
  locale: string,
  format: Intl.DateTimeFormat,
  options: Intl.DateTimeFormatOptions,
  [from, to]: readonly [Date, Date],
): Intl.DateTimeFormat {
  const date: Intl.DateTimeFormatOptions = { timeZone: options.timeZone };
  const time: Intl.DateTimeFormatOptions = {};
  for (const name of Object.keys(options)) {
    const value: unknown = Reflect.get(options, name);
    Object.assign(DATE_FIELD_RE.test(name) ? date : time, { [name]: value });
  }
  const day = getDateTimeFormat(locale, date);
  return day.format(from) === day.format(to) ? getDateTimeFormat(locale, time) : format;
}

/** Parts with their one-digit hours padded with `digit`. */
const padded = <Part extends { type: string; value: string }>(parts: Part[], digit: string) =>
  parts.map((part) => {
    if (part.type === "hour" && part.value.length === 1) part.value = digit + part.value;
    return part;
  });

/**
 * Format a range of plain dates as one phrase (`Jan 10 - 15, 2025`), collapsing the parts both
 * ends share. Plain dates are never shifted by a time zone.
 *
 * @param locale - BCP 47 locale.
 * @param start - First day, `YYYY-MM-DD`.
 * @param end - Last day, `YYYY-MM-DD`; not before `start`.
 * @param options - `Intl.DateTimeFormat` options (default `dateStyle: "medium"`).
 * @returns The range.
 * @throws {RangeError} When an end is not a real calendar date, or `start` is after `end`.
 */
export function formatDateRange(
  locale: string,
  start: PlainDate | (string & NonNullable<unknown>),
  end: PlainDate | (string & NonNullable<unknown>),
  options?: Omit<Intl.DateTimeFormatOptions, "timeZone"> & RangeOptions,
): string;
/**
 * Format a range of instants as one phrase (`4:00 - 6:30 PM`).
 *
 * @param locale - BCP 47 locale.
 * @param start - First instant: a `Date` or epoch ms.
 * @param end - Last instant; not before `start`.
 * @param options - `Intl.DateTimeFormat` options. Add `hour` and `minute` for a time range; the
 * time zone defaults to UTC.
 * @returns The range.
 * @throws {RangeError} When an end is not a time, or `start` is after `end`.
 */
export function formatDateRange(
  locale: string,
  start: Date | number,
  end: Date | number,
  options?: Intl.DateTimeFormatOptions & RangeOptions,
): string;
export function formatDateRange(
  locale: string,
  start: Date | number | string,
  end: Date | number | string,
  { separator, ...options }: Intl.DateTimeFormatOptions & RangeOptions = {},
): string {
  const plain = typeof start === "string";
  if (plain !== (typeof end === "string")) {
    throw new RangeError(
      "[typedintl] formatDateRange: both ends must be plain dates (YYYY-MM-DD) or both instants (Date or epoch ms)",
    );
  }
  const from = plain ? parsePlainDate(start) : new Date(start);
  const to = typeof end === "string" ? parsePlainDate(end) : new Date(end);
  if (from.getTime() > to.getTime()) {
    throw new RangeError("[typedintl] formatDateRange: start is after end");
  }
  const base = Object.keys(options).some((name) => !DATE_OVERRIDE_RE.test(name))
    ? options
    : { dateStyle: "medium" as const, ...options };
  const zoned = { ...base, timeZone: plain ? "UTC" : (options.timeZone ?? "UTC") };
  const format = getDateTimeFormat(locale, zoned);
  const parts = format.formatRangeToParts(from, to);
  if (options.timeZoneName !== undefined && labelsEachEnd(format, [from, to], parts)) {
    return (
      format.format(from) +
      rangeSeparator(format, separator) +
      endFormat(locale, format, zoned, [from, to]).format(to)
    );
  }
  const digit = parts.some(({ type, value }) => type === "hour" && value.length === 1)
    ? padDigit(getDateTimeFormat(locale, { ...base, timeZone: "UTC" }))
    : "";
  return separator === undefined && digit === ""
    ? format.formatRange(from, to)
    : separated(digit === "" ? parts : padded(parts, digit), separator);
}

/** Units of {@link DurationParts}, largest first, with the `Intl.NumberFormat` unit each is written in. */
const DURATION_UNITS = [
  ["years", "year"],
  ["months", "month"],
  ["weeks", "week"],
  ["days", "day"],
  ["hours", "hour"],
  ["minutes", "minute"],
  ["seconds", "second"],
  ["milliseconds", "millisecond"],
] as const;

const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_MINUTE = 60;

/** A number of seconds, rounded to whole ones, as hours, minutes and seconds. */
const partsOfSeconds = (seconds: number): DurationParts => {
  if (!Number.isFinite(seconds)) {
    throw new RangeError("[typedintl] formatDuration: seconds must be a finite number");
  }
  const sign = seconds < 0 ? -1 : 1;
  const total = Math.round(Math.abs(seconds));
  return {
    hours: Math.trunc(total / SECONDS_PER_HOUR) * sign,
    minutes: Math.trunc((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE) * sign,
    seconds: (total % SECONDS_PER_MINUTE) * sign,
  };
};

interface DurationFormatLike {
  format(parts: DurationParts): string;
}

type DurationCtor = new (locale: Intl.LocalesArgument, options: object) => DurationFormatLike;

/** `Intl.DurationFormat` is not in every runtime or in the TS lib yet, so it is looked up dynamically. */
const durationCtor = (): DurationCtor | undefined => {
  const candidate: unknown = Reflect.get(Intl, "DurationFormat");
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the constructor's shape is fixed by the proposal
  return typeof candidate === "function" ? (candidate as DurationCtor) : undefined;
};

/**
 * Format a length of time (`2 hr, 5 min`). Both the runtime's `Intl.DurationFormat` and the
 * per-unit fallback for runtimes without it accept the same input and write the same text: parts
 * are whole numbers of one sign, joined as a unit list, with the sign on the first part.
 *
 * @param locale - BCP 47 locale.
 * @param value - Seconds (rounded to whole ones), or the parts (`{ hours: 2, minutes: 5 }`).
 * @param options - `style`: `"short"` (default), `"long"` or `"narrow"`, and a width per unit
 * (see {@link DurationOptions}): `{ style: "narrow" }` gives `1h 17m` in English.
 * @returns The duration; when every part is zero, zero of the smallest unit given (`0 min` for
 * `{ minutes: 0 }`), or `0 sec`.
 * @throws {RangeError} When a part is not a whole, finite number, or the parts mix signs.
 */
export function formatDuration(
  locale: string,
  value: number | DurationParts,
  options: DurationOptions = {},
): string {
  const style = options.style ?? "short";
  const parts = typeof value === "number" ? partsOfSeconds(value) : value;
  const given = DURATION_UNITS.map(([name, unit]) => ({ name, unit, amount: parts[name] ?? 0 }));
  for (const { name, amount } of given) {
    if (!Number.isInteger(amount)) {
      throw new RangeError(`[typedintl] formatDuration: "${name}" must be a whole, finite number`);
    }
  }
  const present = given.filter(({ amount }) => amount !== 0);
  if (present.some(({ amount }) => amount < 0) && present.some(({ amount }) => amount > 0)) {
    throw new RangeError("[typedintl] formatDuration: parts must not mix positive and negative");
  }
  const Ctor = durationCtor();
  if (Ctor !== undefined && present.length > 0) {
    // A unit given its own width would show even at zero: it keeps hiding, as under `style`.
    const hidden = Object.fromEntries(DURATION_UNITS.map(([name]) => [`${name}Display`, "auto"]));
    return construct(Ctor, locale, { ...hidden, ...options, style }).format(
      Object.fromEntries(present.map(({ name, amount }) => [name, amount])),
    );
  }
  const written = ({ name, unit, amount }: (typeof given)[number], at: number): string =>
    getNumberFormat(locale, {
      style: "unit",
      unit,
      unitDisplay: options[name] ?? style,
      ...(at === 0 ? undefined : { signDisplay: "never" }),
    }).format(amount);
  if (present.length === 0) {
    const smallest = given.findLast(({ name }) => parts[name] !== undefined);
    return written(smallest ?? { name: "seconds", unit: "second", amount: 0 }, 0);
  }
  return getListFormat(locale, { type: "unit", style }).format(
    present.map((part, at) => written(part, at)),
  );
}
