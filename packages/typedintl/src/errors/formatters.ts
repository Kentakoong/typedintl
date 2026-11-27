import { isFn, isObj, toFiniteNumber } from "@typedintl/shared";
import type { ParamFormatterFn } from "./types.js";

const BYTE_UNITS = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;
/** Matches a date-only string such as `2025-01-31`. */
const PLAIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const BYTES_PER_UNIT = 1024;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

/** Parses a `Date`, epoch or string; `plain` anchors `YYYY-MM-DD` at UTC midnight to avoid time zone shifts. */
const toDate = (value: unknown, plain?: boolean): Date | undefined => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  if (typeof value === "string") {
    const date = new Date(
      plain === true && PLAIN_DATE_RE.test(value) ? `${value}T00:00:00Z` : value,
    );
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  return undefined;
};

/**
 * Param formatter: byte count to a short size, e.g. `1536` (or `"1536"`) becomes "1.5 kB".
 * Anything else is returned unchanged.
 *
 * @example
 * ```ts
 * createErrorResolver({ intl, adapters, paramFormatters: { size: bytes } });
 * ```
 */
export const bytes: ParamFormatterFn = (raw, locale) => {
  const value = toFiniteNumber(raw);
  if (value === undefined) return raw;
  let size = Math.abs(value);
  let unitIndex = 0;
  while (size >= BYTES_PER_UNIT && unitIndex < BYTE_UNITS.length - 1) {
    size /= BYTES_PER_UNIT;
    unitIndex++;
  }
  const unit = BYTE_UNITS[unitIndex] ?? "terabyte";
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(value < 0 ? -size : size);
};

/**
 * Param formatter: minor-unit amount to currency. Accepts a number or numeric string (with a sibling `currency`
 * param) or `{ minorUnits | amount, currency }`. Anything else is returned unchanged.
 *
 * @example
 * ```ts
 * createErrorResolver({ intl, adapters, paramFormatters: { price: money } });
 * ```
 */
export const money: ParamFormatterFn = (value, locale, params) => {
  let rawUnits: unknown = value;
  let currency: unknown = params["currency"];
  if (isObj(value)) {
    rawUnits = value["minorUnits"] ?? value["amount"];
    currency = value["currency"] ?? currency;
  }
  const minorUnits = toFiniteNumber(rawUnits);
  if (minorUnits === undefined || typeof currency !== "string") return value;
  try {
    const currencyOptions: Intl.NumberFormatOptions = { style: "currency", currency };
    const fractionDigits =
      new Intl.NumberFormat(locale, currencyOptions).resolvedOptions().maximumFractionDigits ?? 2;
    // `+ 0` turns -0 into 0.
    return new Intl.NumberFormat(locale, currencyOptions).format(
      minorUnits / 10 ** fractionDigits + 0,
    );
  } catch {
    // Invalid currency codes throw a RangeError; fall back to the raw value.
    return value;
  }
};

/**
 * Param formatter: calendar date (`YYYY-MM-DD`, `Date` or epoch) in UTC, so it never shifts a day.
 * Unparseable values are returned unchanged.
 */
export const plainDate: ParamFormatterFn = (value, locale) => {
  const date = toDate(value, true);
  return date
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
        calendar: "gregory",
        numberingSystem: "latn",
      }).format(date)
    : value;
};

/**
 * Date and time in `timeZone` (the system time zone when omitted). Unparseable values and invalid
 * time zones return the input unchanged.
 */
export function formatDateTime(value: unknown, locale: string, timeZone?: string): unknown {
  const date = toDate(value);
  if (!date) return value;
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      calendar: "gregory",
      numberingSystem: "latn",
      ...(timeZone === undefined ? {} : { timeZone }),
    }).format(date);
  } catch {
    // An invalid `timeZone` throws a RangeError; fall back to the raw value.
    return value;
  }
}

/** Param formatter: date and time in the system time zone. Unparseable values are returned unchanged. */
export const datetime: ParamFormatterFn = (value, locale) => formatDateTime(value, locale);

type DurationCtor = new (
  locale: string,
  options?: { style?: string },
) => { format(duration: unknown): string };

function isDurationCtor(value: unknown): value is DurationCtor {
  return typeof value === "function";
}

/** `Intl.DurationFormat` is not in every runtime or in the TS lib yet, so it is looked up dynamically. */
function getDurationFormat(): DurationCtor | undefined {
  const candidate: unknown = Reflect.get(Intl, "DurationFormat");
  return isDurationCtor(candidate) ? candidate : undefined;
}

/**
 * Param formatter: duration from seconds (number or numeric string) or an `Intl.DurationFormat` object.
 * Falls back to plain seconds when `Intl.DurationFormat` is unavailable.
 */
export const duration: ParamFormatterFn = (value, locale) => {
  const DurationFormat = getDurationFormat();
  if (isObj(value) && DurationFormat) {
    try {
      return new DurationFormat(locale, { style: "short" }).format(value);
    } catch {
      return value;
    }
  }
  const amount = toFiniteNumber(value);
  if (amount === undefined) return value;
  const totalSeconds = Math.round(amount);
  if (DurationFormat && Math.abs(totalSeconds) >= SECONDS_PER_MINUTE) {
    const absolute = Math.abs(totalSeconds);
    const sign = totalSeconds < 0 ? -1 : 1;
    const hours = Math.trunc(absolute / SECONDS_PER_HOUR) * sign;
    const minutes = Math.trunc((absolute % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE) * sign;
    const seconds = (absolute % SECONDS_PER_MINUTE) * sign;
    return new DurationFormat(locale, { style: "short" }).format({
      ...(hours !== 0 && { hours }),
      ...(minutes !== 0 && { minutes }),
      ...(seconds !== 0 && { seconds }),
    });
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "second",
    unitDisplay: "short",
  }).format(amount);
};

function isIterableValue(value: unknown): value is Iterable<unknown> {
  if (value == null || typeof value !== "object") return false;
  return Symbol.iterator in value && isFn(Reflect.get(value, Symbol.iterator));
}

/** Param formatter: iterable to a localized "a, b, and c" list. Non-iterables are returned unchanged. */
export const list: ParamFormatterFn = (value, locale) => {
  if (!isIterableValue(value)) {
    return value;
  }
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(
    Array.from(value, String),
  );
};

/** Param formatter: ISO 4217 code to a localized currency name, e.g. `USD` becomes "US Dollar". */
export const currencyName: ParamFormatterFn = (value, locale) => {
  if (typeof value !== "string" || value.length === 0) return value;
  try {
    return new Intl.DisplayNames(locale, { type: "currency" }).of(value) ?? value;
  } catch {
    return value;
  }
};
