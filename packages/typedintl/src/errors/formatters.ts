import { isFn, isObj } from "@typedintl/shared";
import type { ParamFormatterFn } from "./types.js";

const BYTE_UNITS = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;
const PLAIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

const toDate = (v: unknown, plain?: boolean): Date | undefined => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v;
  if (typeof v === "number") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  if (typeof v === "string") {
    const d = new Date(plain === true && PLAIN_DATE_RE.test(v) ? `${v}T00:00:00Z` : v);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  return undefined;
};

export const bytes: ParamFormatterFn = (v, locale) => {
  if (typeof v !== "number" || !Number.isFinite(v)) return v;
  let n = Math.abs(v);
  let i = 0;
  while (n >= 1024 && i < 4) {
    n /= 1024;
    i++;
  }
  const unit = BYTE_UNITS[i] ?? "terabyte";
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(v < 0 ? -n : n);
};

export const money: ParamFormatterFn = (v, locale, params) => {
  let minor: unknown = v;
  let currency: unknown = params["currency"];
  if (isObj(v)) {
    minor = v["minorUnits"] ?? v["amount"];
    currency = v["currency"] ?? currency;
  }
  if (typeof minor !== "number" || !Number.isFinite(minor) || typeof currency !== "string") {
    return v;
  }
  try {
    const cur: Intl.NumberFormatOptions = { style: "currency", currency };
    const dec = new Intl.NumberFormat(locale, cur).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat(locale, cur).format(minor / 10 ** dec + 0);
  } catch {
    return v;
  }
};

export const plainDate: ParamFormatterFn = (v, locale) => {
  const d = toDate(v, true);
  return d
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
        calendar: "gregory",
        numberingSystem: "latn",
      }).format(d)
    : v;
};

export const datetime: ParamFormatterFn = (v, locale) => {
  const d = toDate(v);
  return d
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        calendar: "gregory",
        numberingSystem: "latn",
      }).format(d)
    : v;
};

type DurationCtor = new (
  locale: string,
  options?: { style?: string },
) => { format(duration: unknown): string };

function isDurationCtor(val: unknown): val is DurationCtor {
  return typeof val === "function";
}

function getDurationFormat(): DurationCtor | undefined {
  const candidate: unknown = Reflect.get(Intl, "DurationFormat");
  return isDurationCtor(candidate) ? candidate : undefined;
}

export const duration: ParamFormatterFn = (v, locale) => {
  const DurationFmt = getDurationFormat();
  if (isObj(v) && DurationFmt) {
    try {
      return new DurationFmt(locale, { style: "short" }).format(v);
    } catch {
      return v;
    }
  }
  if (typeof v !== "number" || !Number.isFinite(v)) return v;
  const s = Math.round(v);
  if (DurationFmt && Math.abs(s) >= 60) {
    const abs = Math.abs(s);
    const sign = s < 0 ? -1 : 1;
    const hours = Math.trunc(abs / 3600) * sign;
    const minutes = Math.trunc((abs % 3600) / 60) * sign;
    const seconds = (abs % 60) * sign;
    return new DurationFmt(locale, { style: "short" }).format({
      ...(hours !== 0 && { hours }),
      ...(minutes !== 0 && { minutes }),
      ...(seconds !== 0 && { seconds }),
    });
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "second",
    unitDisplay: "short",
  }).format(v);
};

function isIterableValue(val: unknown): val is Iterable<unknown> {
  if (val == null || typeof val !== "object") return false;
  return Symbol.iterator in val && isFn(Reflect.get(val, Symbol.iterator));
}

export const list: ParamFormatterFn = (v, locale) => {
  if (!isIterableValue(v)) {
    return v;
  }
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(
    Array.from(v, String),
  );
};

export const currencyName: ParamFormatterFn = (v, locale) => {
  if (typeof v !== "string" || v.length === 0) return v;
  try {
    return new Intl.DisplayNames(locale, { type: "currency" }).of(v) ?? v;
  } catch {
    return v;
  }
};
