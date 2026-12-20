import { getDateTimeFormat, getListFormat, getNumberFormat, getSegmenter } from "./cache.js";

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
 * @param options - `Intl.NumberFormat` options.
 * @returns The range, or `~3` when both ends round to the same text.
 * @throws {RangeError} When a bound is `NaN`, or `start` is greater than `end`.
 */
export function formatNumberRange(
  locale: string,
  start: number,
  end: number,
  options?: Intl.NumberFormatOptions,
): string {
  if (start > end) {
    throw new RangeError(
      `[typedintl] formatNumberRange: start ${start} is greater than end ${end}`,
    );
  }
  return getNumberFormat(locale, options).formatRange(start, end);
}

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
  options?: Omit<Intl.DateTimeFormatOptions, "timeZone">,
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
  options?: Intl.DateTimeFormatOptions,
): string;
export function formatDateRange(
  locale: string,
  start: Date | number | string,
  end: Date | number | string,
  options?: Intl.DateTimeFormatOptions,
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
  const hasFormat = Object.keys(options ?? {}).some((name) => !DATE_OVERRIDE_RE.test(name));
  return getDateTimeFormat(locale, {
    ...(hasFormat ? undefined : { dateStyle: "medium" }),
    ...options,
    timeZone: plain ? "UTC" : (options?.timeZone ?? "UTC"),
  }).formatRange(from, to);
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

type DurationCtor = new (locale: string, options: object) => DurationFormatLike;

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
 * @param options - `style`: `"short"` (default), `"long"` or `"narrow"`.
 * @returns The duration; `0 sec` when every part is zero.
 * @throws {RangeError} When a part is not a whole, finite number, or the parts mix signs.
 */
export function formatDuration(
  locale: string,
  value: number | DurationParts,
  options?: { readonly style?: DurationStyle },
): string {
  const style = options?.style ?? "short";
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
    return new Ctor(locale, { style }).format(
      Object.fromEntries(present.map(({ name, amount }) => [name, amount])),
    );
  }
  const written = (unit: string, amount: number, signed: boolean): string =>
    getNumberFormat(locale, {
      style: "unit",
      unit,
      unitDisplay: style,
      ...(signed ? undefined : { signDisplay: "never" }),
    }).format(amount);
  if (present.length === 0) return written("second", 0, true);
  return getListFormat(locale, { type: "unit", style }).format(
    present.map(({ unit, amount }, at) => written(unit, amount, at === 0)),
  );
}

/**
 * Count the words of a text as the locale's segmenter finds them: spaces and punctuation are not
 * words, and languages written without spaces (Thai, Japanese) are split.
 *
 * @param locale - BCP 47 locale.
 * @param text - Text to count.
 * @returns The number of words.
 */
export function countWords(locale: string, text: string): number {
  let count = 0;
  for (const part of getSegmenter(locale, { granularity: "word" }).segment(text)) {
    if (part.isWordLike === true) count++;
  }
  return count;
}
