import { DEFAULT_CACHE_SIZE, isFn, own, toFiniteNumber, UNCHECKED_PARAMS } from "@typedintl/shared";
import type { MissingTranslationEvent, ParamKind, StrictParams, SyntaxAdapter } from "./types.js";

// Development only: `createIntl` reaches this module from a branch production builds fold away
// (`process.env.NODE_ENV !== "production"`), so none of it is bundled in production.

/** A call's params: `t.list`, `t.map` and `t.match` hand `null` through as they got it. */
type Params = Record<string, unknown> | null | undefined;
/** Reports an event through the instance's `onMissing`. */
export type ReportMissing = (key: string, detail: Partial<MissingTranslationEvent>) => unknown;
/**
 * An engine's `tryFormat` (see `core/intl.ts`). `again` marks a template further down the
 * fallback chain of the same call, after one failed to format: its params were checked already.
 */
// oxlint-disable-next-line eslint/max-params -- Hot path: an options object would allocate per call.
export type TryFormat = (
  key: string,
  template: string,
  params: Params,
  locale: string,
  again?: boolean,
) => unknown;

const EXPECTED: Readonly<Record<ParamKind, string>> = {
  text: "a string or number",
  value: "a string, number or Date",
  select: "a string, number or boolean",
  number: "a number (or a numeric string)",
  date: "a valid Date, a number or a date string",
  tag: "a function (its tag renderer)",
};

/** A number, but not `NaN` (which renders as "NaN" or picks no plural form). */
const isNum = (value: unknown): boolean => typeof value === "number" && !Number.isNaN(value);
const isTime = (value: number): boolean => !Number.isNaN(value);

/**
 * Whether `value` is what an argument of `kind` needs: what the syntaxes render on purpose, so a
 * value the engine accepts (a numeric string for a count, a date string) is never flagged. An
 * unknown kind accepts anything.
 */
export function acceptsParam(kind: string, value: unknown): boolean {
  const type = typeof value;
  const textual = type === "string" || type === "bigint" || isNum(value);
  switch (kind) {
    case "text":
      return textual;
    case "value":
      return textual || (value instanceof Date && isTime(value.getTime()));
    case "select":
      return textual || type === "boolean";
    case "number":
      return type === "bigint" || isNum(value) || toFiniteNumber(value) !== undefined;
    case "date":
      return isDate(value);
    case "tag":
      return isFn(value);
    default:
      return true;
  }
}

/** A `date` / `time` value: a valid Date, a number, or a string `new Date()` reads (as ICU does). */
function isDate(value: unknown): boolean {
  if (value instanceof Date) return isTime(value.getTime());
  if (typeof value === "string") return isTime(new Date(value).getTime());
  return isNum(value);
}

/** What a value is, for a warning (never the value itself: it may be personal data). */
function describe(value: unknown): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (value instanceof Date) return isTime(value.getTime()) ? "a Date" : "an invalid Date";
  if (typeof value === "number") return "NaN";
  const type = typeof value;
  return type === "object" ? "an object" : `a ${type}`;
}

/** The kinds of a template the adapter cannot read (it is not checked: `format` reports it). */
const UNREADABLE: readonly string[] = [];

/**
 * `paramKinds`, cached per template as `[name, kind, name, kind, …]`, so a check walks an array
 * and allocates nothing; `UNREADABLE` for a template the adapter cannot read.
 */
function createKindsOf(
  paramKinds: NonNullable<SyntaxAdapter["paramKinds"]>,
): (template: string) => readonly string[] {
  const kindsByTemplate = new Map<string, readonly string[]>();
  return (template) => {
    let entries = kindsByTemplate.get(template);
    if (entries === undefined) {
      entries = UNREADABLE;
      try {
        const kinds = paramKinds(template);
        const list: string[] = [];
        for (const name of Object.keys(kinds)) list.push(name, kinds[name] ?? "");
        entries = list;
      } catch {
        // Not checked.
      }
      if (kindsByTemplate.size >= DEFAULT_CACHE_SIZE) kindsByTemplate.clear();
      kindsByTemplate.set(template, entries);
    }
    return entries;
  };
}

/**
 * A `tryFormat` that first checks the call's params against what the syntax says the template
 * needs (`paramKinds`). Every bad param is reported under the template's locale
 * (`missing-params` for an absent one, `invalid-param` for one of the wrong kind), then warned
 * once per message key, or thrown under `strictParams: "throw"`. The check sees every argument
 * of the template, so the adapter's own reports of absent ones (ICU's `reportMissingParam`) are
 * dropped rather than repeated. A template further down the fallback chain for the same call
 * (`again`) is not checked again once one was read, nor a call the error module marked
 * unchecked: those keep the adapter's reports.
 *
 * @param options - What to check and how to report it.
 * @returns The checking formats, or the plain ones when there is nothing to check.
 */
export function createCheckedFormat(options: {
  /** The instance's syntax. */
  readonly syntax: SyntaxAdapter;
  /** The `strictParams` option. */
  readonly strict: StrictParams;
  /** The engine's reporter (calls `onMissing`). */
  readonly report: ReportMissing;
  /** Whether the instance has `onMissing` (the adapter reports only then). */
  readonly reportsEvents: boolean;
  /** Builds the plain `tryFormat` around a reporter. */
  readonly make: (report: ReportMissing | undefined) => TryFormat;
}): TryFormat {
  const { syntax, strict, report, reportsEvents, make } = options;
  const { paramKinds } = syntax;
  const plain = make(reportsEvents ? report : undefined);
  if (strict === false || paramKinds === undefined) return plain;

  const checked = make(
    reportsEvents
      ? (key, detail) => {
          if (detail.reason !== "missing-params") report(key, detail);
        }
      : undefined,
  );
  const kindsOf = createKindsOf(paramKinds);
  const warned = new Set<string>();

  /** The call whose params the last check read (formatting is synchronous). */
  let checkedKey: string | undefined;
  let checkedParams: Params;

  /** Whether a bad param of `key` has nothing more to say (it warned once; throwing always says). */
  const warnedAlready = (key: string): boolean => strict !== "throw" && warned.has(key);

  /** Checks one call: reports, then warns or throws. */
  const check = (key: string, template: string, params: Params, locale: string): void => {
    const entries = kindsOf(template);
    if (entries === UNREADABLE) return;
    checkedKey = key;
    checkedParams = params;
    // Warned already, with no one to hear events: nothing left to say, so nothing to allocate.
    if (!reportsEvents && warnedAlready(key)) return;
    let problems: string[] | undefined;
    for (let index = 0; index < entries.length; index += 2) {
      const name = entries[index] ?? "";
      const kind = entries[index + 1] ?? "";
      const value = own(params, name);
      if (acceptsParam(kind, value)) continue;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `acceptsParam` accepts every unknown kind, so `kind` is a ParamKind here
      const expected = kind as ParamKind;
      if (reportsEvents) {
        report(
          key,
          value == null
            ? { locale, reason: "missing-params", param: name }
            : { locale, reason: "invalid-param", param: name, expected },
        );
      }
      (problems ??= []).push(`"${name}" needs ${EXPECTED[expected]}, got ${describe(value)}`);
    }
    if (problems === undefined || warnedAlready(key)) return;
    const message = `[typedintl] t("${key}") in "${locale}": param ${problems.join(", param ")}. The types cannot check values that come from outside the program (an API, storage).`;
    if (strict === "throw") throw new TypeError(message);
    if (warned.size >= DEFAULT_CACHE_SIZE) warned.clear();
    warned.add(key);
    console.warn(message);
  };

  // oxlint-disable-next-line eslint/max-params -- Hot path: an options object would allocate per call.
  return (key, template, params, locale, again) => {
    // A call the error module checks itself keeps the adapter's own reports, and so does a later
    // template of a call whose params a check already read.
    if (
      (params != null && Object.hasOwn(params, UNCHECKED_PARAMS)) ||
      (again === true && key === checkedKey && params === checkedParams)
    ) {
      return plain(key, template, params, locale);
    }
    checkedKey = undefined;
    check(key, template, params, locale);
    return checked(key, template, params, locale);
  };
}
