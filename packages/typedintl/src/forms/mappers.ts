import { isFn, isObj, isSafeKey, str } from "@typedintl/shared";
import { mapIssueToCode } from "../errors/zod-codes.js";
import { decodeError, encodeError } from "./codec.js";
import type {
  ErrorMapOptions,
  IssueMapOptions,
  TypedIntlError,
  ValibotIssueLike,
  ZodV4ErrorMap,
  ZodV4IssueLike,
} from "./types.js";

/**
 * Matches issue properties that are never interpolation params (identity, structure, raw input).
 * Valibot's `received` describes the user's input, so it is never copied into an error either.
 */
const NON_PARAM_KEYS_RE =
  /^(code|kind|type|path|message|input|received|inst|schema|continue|errors|issues|pattern)$/u;
/** Matches Zod v4 issue codes (`invalid_*`, `too_*`, `not_multiple_of`, `unrecognized_keys`, `custom`). */
const ZOD_CODE_RE = /^(invalid_|too_|not_m|unrec|custom$)/u;

/** Collects issue properties worth interpolating, or `undefined` when there are none. */
function pickParams(issue: Record<string, unknown>): Record<string, unknown> | undefined {
  let params: Record<string, unknown> | undefined;
  for (const key of Object.keys(issue)) {
    if (isSafeKey(key) && !NON_PARAM_KEYS_RE.test(key) && issue[key] !== undefined) {
      params ??= {};
      params[key] = issue[key];
    }
  }
  return params;
}

function makeError(
  code: string,
  params?: Record<string, unknown>,
  message?: string,
): TypedIntlError {
  const error: { code: string; params?: Record<string, unknown>; message?: string } = { code };
  if (params) error.params = params;
  if (message !== undefined && message.length > 0) error.message = message;
  return error;
}

/** Maps a `custom` Zod issue: `params.code` (when present) overrides the generated code. */
function mapCustomIssue(
  issue: Record<string, unknown>,
  prefix: string,
  message: string | undefined,
): TypedIntlError {
  const customParams = isObj(issue["params"]) ? issue["params"] : undefined;
  const customCode = customParams ? str(customParams["code"]) : undefined;
  if (customCode === undefined || !customParams) {
    return makeError(`${prefix}.custom`, customParams, message);
  }
  const inner = isObj(customParams["params"]) ? customParams["params"] : pickParams(customParams);
  return makeError(customCode, inner, message);
}

/** Maps a Zod issue (non-`custom`) to `<prefix>.<code>`, expanding `invalid_format`. */
function mapZodIssue(
  issue: Record<string, unknown>,
  prefix: string,
  code: string | undefined,
  message: string | undefined,
): TypedIntlError {
  if (code === "custom") return mapCustomIssue(issue, prefix, message);
  const format = str(issue["format"]);
  const suffix =
    code === "invalid_format" && format !== undefined && format.length > 0
      ? `invalid_${format}`
      : (code ?? "invalid");
  return makeError(`${prefix}.${suffix}`, pickParams(issue), message);
}

/** True when `issue` should be read as a Zod issue. */
function isZodIssue(
  issue: Record<string, unknown>,
  code: string | undefined,
  kind: "zod" | "valibot" | undefined,
): boolean {
  if (kind === "zod") return true;
  return code !== undefined && Array.isArray(issue["path"]) && ZOD_CODE_RE.test(code);
}

/** Maps any supported issue shape; `kind` forces the Zod or Valibot interpretation. */
function mapIssue(
  issue: unknown,
  options?: IssueMapOptions,
  kind?: "zod" | "valibot",
): TypedIntlError {
  if (typeof issue === "string") return decodeError(issue) ?? { code: issue };
  const prefix = options?.prefix ?? "validation";
  if (!isObj(issue)) return { code: `${prefix}.invalid` };
  const message = str(issue["message"]);
  const decoded = decodeError(message);
  if (decoded) return decoded;
  const valibotType = str(issue["type"]);
  if (kind === "valibot" || (issue["kind"] !== undefined && valibotType !== undefined)) {
    return makeError(`${prefix}.${valibotType ?? "invalid"}`, pickParams(issue), message);
  }
  const code = str(issue["code"]);
  if (isZodIssue(issue, code, kind)) return mapZodIssue(issue, prefix, code, message);
  const rawParams = isObj(issue["params"]) ? issue["params"] : undefined;
  return code !== undefined && code.length > 0
    ? makeError(code, rawParams, message)
    : makeError(`${prefix}.invalid`, undefined, message);
}

/**
 * Map a Zod v4 / Zod Mini issue into a TypedIntlError.
 *
 * @param issue - Zod issue.
 * @param options - Mapping options (`prefix`).
 * @returns The typed error, e.g. `{ code: "validation.too_small", params: { minimum: 3 } }`.
 */
export const mapZodV4Issue = (
  issue: ZodV4IssueLike | Record<string, unknown>,
  options?: IssueMapOptions,
): TypedIntlError => mapIssue(issue, options, "zod");

/**
 * Map a Valibot v1 `BaseIssue` into a TypedIntlError.
 *
 * @param issue - Valibot issue.
 * @param options - Mapping options (`prefix`).
 * @returns The typed error, e.g. `{ code: "validation.min_length", params: { requirement: 3 } }`.
 */
export const mapValibotIssue = (
  issue: ValibotIssueLike | Record<string, unknown>,
  options?: IssueMapOptions,
): TypedIntlError => mapIssue(issue, options, "valibot");

/**
 * Map any Standard Schema v1, Zod v4, Zod Mini, Valibot v1, or TypedIntlError issue.
 *
 * @param issue - Issue of any supported shape, or an encoded error string.
 * @param options - Mapping options (`prefix`).
 * @returns The typed error; unrecognized input maps to `<prefix>.invalid`.
 */
export const mapStandardIssue = (issue: unknown, options?: IssueMapOptions): TypedIntlError =>
  mapIssue(issue, options);

/** Maps an issue onto a registry code with the shared table (see `mapIssueToCode`). */
function mapRegistryIssue(issue: unknown, registry: { readonly codes: object }): TypedIntlError {
  const decoded = isObj(issue) ? decodeError(issue["message"]) : undefined;
  if (decoded) return decoded;
  const isCode = (code: string): boolean => Object.hasOwn(registry.codes, code);
  const { code, params } = mapIssueToCode(issue, isCode);
  return Object.keys(params).length > 0 ? { code, params } : { code };
}

/**
 * Create a zero-dependency Zod v4 `$ZodErrorMap` encoding issues for live retranslation.
 * With `registry`, issues map onto the registry's codes (`validation.min_length`, ...).
 *
 * @param options - `prefix`, an optional translator `t` and an optional error-contract `registry`;
 *   without `t` the issue is encoded.
 * @returns An error map for `z.config({ customError })` or per-schema `error`.
 */
export const createZodV4ErrorMap =
  (options?: ErrorMapOptions): ZodV4ErrorMap =>
  (issue) => {
    const registry = options?.registry;
    const mapped = registry ? mapRegistryIssue(issue, registry) : mapIssue(issue, options, "zod");
    const translate: unknown = options?.t;
    const translated = isFn(translate) ? translate(mapped.code, mapped.params) : undefined;
    return {
      message:
        typeof translated === "string" && translated.length > 0 ? translated : encodeError(mapped),
    };
  };

/**
 * Create a zero-dependency `zod/mini` `$ZodErrorMap` encoding issues for live retranslation.
 * `zod/mini` shares Zod v4's `$ZodErrorMap` shape, so this simply delegates.
 *
 * @param options - `prefix` and an optional translator `t`.
 * @returns An error map for `zod/mini`.
 */
export const createZodMiniErrorMap = (options?: ErrorMapOptions): ZodV4ErrorMap =>
  createZodV4ErrorMap(options);
