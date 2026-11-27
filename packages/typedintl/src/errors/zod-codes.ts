import { isObj, str } from "@typedintl/shared";

/** A schema issue mapped onto a registry code. */
export interface MappedIssueCode {
  /** Registry code, e.g. `"validation.min_length"`. */
  readonly code: string;
  /** Wire params for the code. */
  readonly params: Record<string, unknown>;
}

const LENGTH_UNITS: Readonly<Record<string, string>> = {
  string: "characters",
  array: "items",
  set: "items",
};

function toNumber(value: unknown): number | undefined {
  if (typeof value === "bigint") return Number(value);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

const mapped = (code: string, params: Record<string, unknown> = {}): MappedIssueCode => ({
  code,
  params,
});

/** `too_small` / `too_big`: length codes for strings and collections, value codes otherwise. */
function mapSize(issue: Record<string, unknown>, bound: "min" | "max"): MappedIssueCode {
  const value = toNumber(issue[bound === "min" ? "minimum" : "maximum"]) ?? 0;
  const unit = LENGTH_UNITS[str(issue["origin"]) ?? ""];
  if (unit === undefined) return mapped(`validation.${bound}`, { [bound]: value });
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
const VALIBOT_VALUE: Readonly<Record<string, string>> = { min_value: "min", max_value: "max" };
const VALIBOT_BOUND_PARAM: Readonly<Record<string, string>> = {
  min_length: "min",
  max_length: "max",
  length: "length",
  min_value: "min",
  max_value: "max",
};

/** Valibot v1 issue types. */
function mapValibot(issue: Record<string, unknown>, type: string): MappedIssueCode {
  const requirement = toNumber(issue["requirement"]) ?? 0;
  const param = VALIBOT_BOUND_PARAM[type] ?? "min";
  const lengthCode = VALIBOT_LENGTH[type];
  if (lengthCode !== undefined) {
    return mapped(`validation.${lengthCode}`, { [param]: requirement, unit: "characters" });
  }
  const valueCode = VALIBOT_VALUE[type];
  if (valueCode !== undefined) return mapped(`validation.${valueCode}`, { [param]: requirement });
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
 * | `too_small` / `too_big`, other | `validation.min` / `max` | `min` / `max` |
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
