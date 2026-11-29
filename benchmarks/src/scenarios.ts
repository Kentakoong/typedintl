/**
 * The scenarios every library runs, their inputs and the exact string each one must produce.
 * Expected strings that contain formatted numbers and dates are computed with the platform's
 * `Intl`, the same engine every library uses, so they hold on any ICU build.
 */

export const SCENARIOS = [
  "simple",
  "nested",
  "interpolation",
  "plural",
  "select",
  "numberDate",
  "rich",
  "missing",
  "switchLocale",
  "coldStart",
] as const;

export type ScenarioId = (typeof SCENARIOS)[number];

export const SCENARIO_LABELS: Record<ScenarioId, string> = {
  simple: "Simple key",
  nested: "Nested key",
  interpolation: "Interpolation (2 params)",
  plural: "Plural",
  select: "Select / gender",
  numberDate: "Number + date in message",
  rich: "Rich text (tags)",
  missing: "Missing key → fallback locale",
  switchLocale: "Switch locale + lookup (en→de→en)",
  coldStart: "Cold start (create + first format)",
};

/** Shared inputs: created once, outside the timed functions. */
export const INPUT = {
  greeting: { firstName: "Ada", lastName: "Lovelace" },
  count: 3,
  gender: "female",
  amount: 1234.5,
  // Noon UTC is the same calendar day in every time zone from UTC-11 to UTC+11.
  date: new Date(Date.UTC(2025, 0, 15, 12)),
} as const;

/** Same tag renderer for every library: wrap the children in `<strong>`. */
export function strong(children: unknown): string {
  const inner = Array.isArray(children) ? children.join("") : String(children);
  return `<strong>${inner}</strong>`;
}

/** The local time zone, passed to libraries that ask for one so they format like the others. */
export const TIME_ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone;

const money = (locale: string): string =>
  new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(INPUT.amount);
const longDate = (locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(INPUT.date);

export const EXPECTED: Record<ScenarioId, string> = {
  simple: "Welcome",
  nested: "Account settings",
  interpolation: "Hello Ada Lovelace!",
  plural: "3 items",
  select: "She invited you",
  numberDate: `Paid ${money("en")} on ${longDate("en")}`,
  rich: "Please read the <strong>terms</strong> carefully.",
  missing: "This text is only in English",
  switchLocale: "Willkommen|Welcome",
  coldStart: "Hello Ada Lovelace!",
};
