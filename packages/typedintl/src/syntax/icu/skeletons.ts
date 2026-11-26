export interface ICUNamedStyles {
  readonly number?: Readonly<Record<string, Intl.NumberFormatOptions>> | undefined;
  readonly date?: Readonly<Record<string, Intl.DateTimeFormatOptions>> | undefined;
  readonly time?: Readonly<Record<string, Intl.DateTimeFormatOptions>> | undefined;
}

export interface NumberFormatSpec {
  readonly options: Intl.NumberFormatOptions;
  readonly scale: number;
  readonly skeletonPercent: boolean;
}

const SIGN_MAP: Record<string, Intl.NumberFormatOptions> = {
  "sign-auto": { signDisplay: "auto" },
  "sign-always": { signDisplay: "always" },
  "sign-never": { signDisplay: "never" },
  "sign-except-zero": { signDisplay: "exceptZero" },
  "sign-accounting": { currencySign: "accounting" },
  "sign-accounting-always": { currencySign: "accounting", signDisplay: "always" },
  "sign-accounting-except-zero": { currencySign: "accounting", signDisplay: "exceptZero" },
};

const SIMPLE_NUM_TOKENS: Record<string, Intl.NumberFormatOptions> = {
  "compact-short": { notation: "compact", compactDisplay: "short" },
  "compact-long": { notation: "compact", compactDisplay: "long" },
  scientific: { notation: "scientific" },
  engineering: { notation: "engineering" },
  "notation-simple": { notation: "standard" },
  "group-off": { useGrouping: false },
  "group-min2": { useGrouping: "min2" },
  "group-auto": { useGrouping: "auto" },
  "group-on-aligned": { useGrouping: "always" },
  "group-thousands": { useGrouping: true },
  "unit-width-narrow": { currencyDisplay: "narrowSymbol", unitDisplay: "narrow" },
  "unit-width-short": { currencyDisplay: "symbol", unitDisplay: "short" },
  "unit-width-full-name": { currencyDisplay: "name", unitDisplay: "long" },
  "unit-width-iso-code": { currencyDisplay: "code" },
  "precision-integer": { maximumFractionDigits: 0 },
  "precision-unlimited": { maximumFractionDigits: 20 },
  ".": { maximumFractionDigits: 0 },
  ...SIGN_MAP,
};

function parsePrecisionToken(tok: string, opts: Intl.NumberFormatOptions): boolean {
  if (tok[0] === ".") {
    const body = tok.slice(1);
    if (!body) {
      opts.maximumFractionDigits = 0;
      return true;
    }
    const unlimited = body.endsWith("*");
    const frac = unlimited ? body.slice(0, -1) : body;
    if (/^0*#*$/.test(frac)) {
      const min = frac.indexOf("#") === -1 ? frac.length : frac.indexOf("#");
      opts.minimumFractionDigits = min;
      if (!unlimited) opts.maximumFractionDigits = frac.length;
      return true;
    }
  }
  if (tok[0] === "@" && /^@+#*\*?$/.test(tok)) {
    const unlimited = tok.endsWith("*");
    const sig = unlimited ? tok.slice(0, -1) : tok;
    const min = sig.indexOf("#") === -1 ? sig.length : sig.indexOf("#");
    opts.minimumSignificantDigits = min;
    if (!unlimited) opts.maximumSignificantDigits = sig.length;
    return true;
  }
  if (/^0+$/.test(tok)) {
    opts.minimumIntegerDigits = tok.length;
    return true;
  }
  return false;
}

/** Parse a CLDR number skeleton (without leading `::`) into Intl.NumberFormat options and scaling. */
export function parseNumberSkeleton(skeleton: string): NumberFormatSpec {
  const opts: Intl.NumberFormatOptions = {};
  let scale = 1;
  let skeletonPercent = false;

  for (const tok of skeleton.trim().split(/\s+/)) {
    if (!tok) continue;
    const direct = SIMPLE_NUM_TOKENS[tok];
    if (direct) {
      Object.assign(opts, direct);
      continue;
    }
    if (tok === "percent") {
      opts.style = "percent";
      skeletonPercent = true;
    } else if (tok.startsWith("currency/")) {
      opts.style = "currency";
      opts.currency = tok.slice(9);
    } else if (tok.startsWith("measure-unit/")) {
      const raw = tok.slice(13);
      const dash = raw.indexOf("-");
      opts.style = "unit";
      opts.unit = dash > 0 ? raw.slice(dash + 1) : raw;
    } else if (tok.startsWith("scale/")) {
      const n = Number(tok.slice(6));
      if (!Number.isNaN(n)) scale = n;
    } else if (tok.startsWith("integer-width/")) {
      const m = /0+$/.exec(tok.slice(14));
      if (m) opts.minimumIntegerDigits = m[0].length;
    } else {
      parsePrecisionToken(tok, opts);
    }
  }

  return { options: opts, scale, skeletonPercent };
}

/** Resolve `{name, number, style}` into Intl.NumberFormat options and scaling. */
export function resolveNumberStyle(
  style: string | undefined,
  custom?: Readonly<Record<string, Intl.NumberFormatOptions>>,
): NumberFormatSpec {
  if (!style) return { options: {}, scale: 1, skeletonPercent: false };
  if (style.startsWith("::")) return parseNumberSkeleton(style.slice(2));
  const named = custom?.[style];
  if (named) return { options: named, scale: 1, skeletonPercent: false };
  const preset: Record<string, Intl.NumberFormatOptions> = {
    integer: { maximumFractionDigits: 0 },
    percent: { style: "percent" },
    decimal: { style: "decimal" },
    scientific: { notation: "scientific" },
    compact: { notation: "compact" },
  };
  return { options: preset[style] ?? {}, scale: 1, skeletonPercent: false };
}

/** Parse a CLDR date/time skeleton (without leading `::`) into Intl.DateTimeFormat options. */
export function parseDateSkeleton(skeleton: string): Intl.DateTimeFormatOptions {
  const opts: Intl.DateTimeFormatOptions = {};
  let i = 0;
  while (i < skeleton.length) {
    const ch = skeleton[i]!;
    if (ch === "'") {
      i++;
      while (i < skeleton.length) {
        if (skeleton[i] === "'") {
          i++;
          if (skeleton[i] !== "'") break;
        }
        i++;
      }
      continue;
    }
    let len = 1;
    while (skeleton[i + len] === ch) len++;
    i += len;

    if (ch === "y" || ch === "Y" || ch === "u") opts.year = len === 2 ? "2-digit" : "numeric";
    else if (ch === "G") opts.era = len >= 5 ? "narrow" : len === 4 ? "long" : "short";
    else if (ch === "M" || ch === "L")
      opts.month =
        len === 1
          ? "numeric"
          : len === 2
            ? "2-digit"
            : len === 3
              ? "short"
              : len === 4
                ? "long"
                : "narrow";
    else if (ch === "d") opts.day = len === 2 ? "2-digit" : "numeric";
    else if (ch === "E" || ch === "e" || ch === "c")
      opts.weekday = len === 4 ? "long" : len >= 5 ? "narrow" : "short";
    else if (ch === "j") opts.hour = len >= 2 ? "2-digit" : "numeric";
    else if (ch === "h" || ch === "K") {
      opts.hour = len >= 2 ? "2-digit" : "numeric";
      opts.hour12 = true;
    } else if (ch === "H" || ch === "k") {
      opts.hour = len >= 2 ? "2-digit" : "numeric";
      opts.hour12 = false;
    } else if (ch === "m") opts.minute = len >= 2 ? "2-digit" : "numeric";
    else if (ch === "s") opts.second = len >= 2 ? "2-digit" : "numeric";
    else if (ch === "S") opts.fractionalSecondDigits = (len > 3 ? 3 : len) as 1 | 2 | 3;
    else if (ch === "z" || ch === "Z" || ch === "v" || ch === "V" || ch === "O")
      opts.timeZoneName = len >= 4 ? "long" : "short";
  }
  return opts;
}

const DATE_STYLES = new Set(["short", "medium", "long", "full"]);

/** Resolve `{name, date|time, style}` into Intl.DateTimeFormat options. */
export function resolveDateTimeStyle(
  kind: "date" | "time",
  style: string | undefined,
  custom?: Readonly<Record<string, Intl.DateTimeFormatOptions>>,
): Intl.DateTimeFormatOptions {
  if (!style) return kind === "date" ? { dateStyle: "medium" } : { timeStyle: "medium" };
  if (style.startsWith("::")) return parseDateSkeleton(style.slice(2));
  const named = custom?.[style];
  if (named) return named;
  if (DATE_STYLES.has(style)) {
    const ds = style as "short" | "medium" | "long" | "full";
    return kind === "date" ? { dateStyle: ds } : { timeStyle: ds };
  }
  return parseDateSkeleton(style);
}
