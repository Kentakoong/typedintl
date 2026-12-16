import { isObj, str } from "@typedintl/shared";

/** A schema issue mapped onto a registry code. */
export interface MappedIssueCode {
  /** Registry code, e.g. `"validation.min_length"`. */
  readonly code: string;
  /** Wire params for the code. */
  readonly params: Record<string, unknown>;
}

/** `table[key]` for an own key only: a wire `origin` of `constructor` must not reach `Object`. */
const lookup = <TValue>(table: Readonly<Record<string, TValue>>, key: string): TValue | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

const LENGTH_UNITS: Readonly<Record<string, string>> = {
  string: "characters",
  array: "items",
  set: "items",
};

/** A finite number; a `bigint` only when a number holds it exactly. */
function toNumber(value: unknown): number | undefined {
  if (typeof value === "bigint") {
    const number = Number(value);
    return BigInt(number) === value ? number : undefined;
  }
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

const mapped = (code: string, params: Record<string, unknown> = {}): MappedIssueCode => ({
  code,
  params,
});

/** Last year RFC 3339 (a four-digit year) can write. */
const MAX_RFC3339_YEAR = 9999;
const toRfc3339 = (date: Date): string => date.toISOString().replace(".000Z", "Z");

/** Codes of exclusive number bounds. */
const EXCLUSIVE_CODES = { min: "greater_than", max: "less_than" } as const;

/**
 * A value bound: `validation.min` / `max`, or `validation.greater_than` / `less_than` when it is
 * exclusive (`gt`, `lt`, `positive`); dates (Zod reports them as epoch milliseconds) map to
 * `validation.min_date` / `max_date` with an RFC 3339 bound, an exclusive one moved by 1 ms
 * (dates are whole milliseconds, so `> d` is `>= d + 1ms`). A bound no number holds exactly (a
 * `bigint` such as 2^53 + 1), or a date RFC 3339 cannot write (outside the years 0000 to 9999),
 * maps to `validation.format` with `format: "range"`.
 */
function mapBound(
  bound: "min" | "max",
  raw: unknown,
  exclusive: boolean,
  isDate: boolean,
): MappedIssueCode {
  let code = `${bound}_date`;
  let value: unknown;
  if (isDate || raw instanceof Date) {
    // `Number(date)` is its time; an invalid bound gives an invalid date.
    const date = new Date(Number(raw) + Number(exclusive) * (bound === "min" ? 1 : -1));
    // Outside the years 0000 to 9999 `toISOString` writes an expanded year (`+275760-…`), which
    // the `datetime` param rejects; an invalid date has a `NaN` year.
    const year = date.getUTCFullYear();
    value = year >= 0 && year <= MAX_RFC3339_YEAR ? toRfc3339(date) : undefined;
  } else {
    code = exclusive ? EXCLUSIVE_CODES[bound] : bound;
    value = toNumber(raw);
  }
  return value === undefined
    ? mapped("validation.format", { format: "range" })
    : mapped(`validation.${code}`, { [bound]: value });
}

/** `too_small` / `too_big`: length codes for strings and collections, value codes otherwise. */
function mapSize(issue: Record<string, unknown>, bound: "min" | "max"): MappedIssueCode {
  const raw = issue[bound === "min" ? "minimum" : "maximum"];
  const origin = str(issue["origin"]) ?? "";
  const unit = lookup(LENGTH_UNITS, origin);
  if (unit === undefined) {
    return mapBound(bound, raw, issue["inclusive"] === false, origin === "date");
  }
  const value = toNumber(raw) ?? 0;
  if (issue["exact"] === true) return mapped("validation.length", { length: value, unit });
  return mapped(`validation.${bound}_length`, { [bound]: value, unit });
}

/** Missing values: Zod error maps see `input: undefined`; reported issues only keep the message. */
function isMissing(issue: Record<string, unknown>): boolean {
  if (Object.hasOwn(issue, "input")) return issue["input"] === undefined;
  return /received undefined/u.test(str(issue["message"]) ?? "");
}

function mapCustom(
  issue: Record<string, unknown>,
  isCode: (code: string) => boolean,
): MappedIssueCode {
  const params = isObj(issue["params"]) ? issue["params"] : {};
  const code = str(params["code"]);
  if (code !== undefined && isCode(code)) {
    const inner = isObj(params["params"]) ? params["params"] : {};
    return mapped(code, { ...inner });
  }
  return mapped("validation.format", { format: "custom" });
}

function mapValues(values: unknown): MappedIssueCode {
  const list = Array.isArray(values) ? values.map(String) : [];
  return mapped("validation.one_of", { values: list });
}

/** Zod v4 issue codes. */
function mapZod(
  issue: Record<string, unknown>,
  code: string,
  isCode: (code: string) => boolean,
): MappedIssueCode {
  switch (code) {
    case "invalid_type":
      return isMissing(issue)
        ? mapped("validation.required")
        : mapped("validation.type", { expected: str(issue["expected"]) ?? "unknown" });
    case "too_small":
      return mapSize(issue, "min");
    case "too_big":
      return mapSize(issue, "max");
    case "invalid_format":
      return mapped("validation.format", { format: str(issue["format"]) ?? "unknown" });
    case "invalid_value":
      return mapValues(issue["values"]);
    case "not_multiple_of":
      return mapped("validation.format", { format: "multiple_of" });
    case "unrecognized_keys":
      return mapped("request.malformed");
    case "custom":
      return mapCustom(issue, isCode);
    default:
      return mapped("validation.type", { expected: "unknown" });
  }
}

const VALIBOT_LENGTH: Readonly<Record<string, string>> = {
  min_length: "min_length",
  max_length: "max_length",
  length: "length",
};
/** Value bound actions: the bound and whether it is exclusive. */
const VALIBOT_VALUE: Readonly<Record<string, readonly ["min" | "max", boolean]>> = {
  min_value: ["min", false],
  max_value: ["max", false],
  gt_value: ["min", true],
  lt_value: ["max", true],
};
const VALIBOT_BOUND_PARAM: Readonly<Record<string, string>> = {
  min_length: "min",
  max_length: "max",
  length: "length",
};

/** Valibot v1 issue types. */
function mapValibot(issue: Record<string, unknown>, type: string): MappedIssueCode {
  const lengthCode = lookup(VALIBOT_LENGTH, type);
  if (lengthCode !== undefined) {
    const param = lookup(VALIBOT_BOUND_PARAM, type) ?? "min";
    const requirement = toNumber(issue["requirement"]) ?? 0;
    // The same actions validate strings and arrays; the input tells them apart.
    const unit = Array.isArray(issue["input"]) ? "items" : "characters";
    return mapped(`validation.${lengthCode}`, { [param]: requirement, unit });
  }
  const valueBound = lookup(VALIBOT_VALUE, type);
  if (valueBound !== undefined) {
    return mapBound(valueBound[0], issue["requirement"], valueBound[1], false);
  }
  if (type === "picklist" || type === "enum") return mapValues(issue["options"]);
  if (str(issue["kind"]) === "schema") {
    return issue["input"] === undefined && Object.hasOwn(issue, "input")
      ? mapped("validation.required")
      : mapped("validation.type", { expected: str(issue["expected"]) ?? "unknown" });
  }
  return mapped("validation.format", { format: type });
}

const ALWAYS_FALSE = (): boolean => false;

/**
 * Map a Zod v4 or Valibot issue onto the `validationCodes` preset (custom issues may carry their
 * own registry code in `params.code`). Shared by `problems.validation()` on the server and
 * `createZodV4ErrorMap({ registry })` on the client, so both produce identical codes.
 *
 * | issue | code | params |
 * |---|---|---|
 * | `invalid_type`, input missing | `validation.required` | |
 * | `invalid_type` | `validation.type` | `expected` |
 * | `too_small` / `too_big`, string/array/set | `validation.min_length` / `max_length` (`length` when exact) | `min` / `max`, `unit` |
 * | `too_small` / `too_big`, numbers | `validation.min` / `max` | `min` / `max` |
 * | `too_small` / `too_big`, numbers, exclusive (`gt`, `lt`) | `validation.greater_than` / `less_than` | `min` / `max` |
 * | `too_small` / `too_big`, dates | `validation.min_date` / `max_date` | `min` / `max` (RFC 3339) |
 * | `too_small` / `too_big`, `bigint` no number holds exactly | `validation.format` | `format: "range"` |
 * | `too_small` / `too_big`, dates outside the years 0000 to 9999 | `validation.format` | `format: "range"` |
 * | `invalid_format` | `validation.format` | `format` |
 * | `invalid_value` | `validation.one_of` | `values` |
 * | `custom` with `params.code` in the registry | that code | `params.params` |
 *
 * @param issue - A Zod v4 / Valibot issue.
 * @param isCode - Whether a string is a registry code (for custom issues).
 * @returns The registry code and params.
 */
export function mapIssueToCode(
  issue: unknown,
  isCode: (code: string) => boolean = ALWAYS_FALSE,
): MappedIssueCode {
  if (!isObj(issue)) return mapped("validation.type", { expected: "unknown" });
  const type = str(issue["type"]);
  if (issue["kind"] !== undefined && type !== undefined) return mapValibot(issue, type);
  return mapZod(issue, str(issue["code"]) ?? "", isCode);
}
