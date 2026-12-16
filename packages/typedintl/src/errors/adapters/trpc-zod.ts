import { isArr, isObj, isSafeKey, parseFieldPath, str } from "@typedintl/shared";
import type { ErrorWireAdapter, NormalizedFieldError } from "../types.js";

/** Issue properties handled explicitly; the rest become message params. */
const ISSUE_META_SKIP = new Set(["path", "code", "type", "kind", "message", "input"]);

/** Converts Zod / Valibot / Standard Schema issues into field errors, keeping extra props as params. */
function parseIssues(issues: readonly unknown[]): NormalizedFieldError[] {
  const out: NormalizedFieldError[] = [];
  for (const item of issues) {
    if (!isObj(item)) continue;
    const params: Record<string, unknown> = {};
    for (const key of Object.keys(item)) {
      // An own `__proto__` key of parsed JSON is skipped: assigning it would set the prototype.
      if (isSafeKey(key) && !ISSUE_META_SKIP.has(key) && item[key] !== undefined) {
        params[key] = item[key];
      }
    }
    const code = str(item["code"]) ?? str(item["type"]);
    out.push({
      path: parseFieldPath(item["path"]),
      code,
      message: str(item["message"]),
      params: Object.keys(params).length > 0 ? params : undefined,
    });
  }
  return out;
}

/** Reads the `flatten()` shape of a Zod error: `{ fieldErrors, formErrors }` (or `issues` when present). */
function parseFlattenedZodError(zodError: Record<string, unknown>): NormalizedFieldError[] {
  if (Array.isArray(zodError["issues"])) return parseIssues(zodError["issues"]);
  const out: NormalizedFieldError[] = [];
  const fieldErrors = zodError["fieldErrors"];
  if (isObj(fieldErrors)) {
    for (const fieldName of Object.keys(fieldErrors)) {
      const messages = fieldErrors[fieldName];
      if (!Array.isArray(messages)) continue;
      for (const message of messages) {
        if (typeof message === "string") out.push({ path: parseFieldPath(fieldName), message });
      }
    }
  }
  if (out.length === 0 && Array.isArray(zodError["formErrors"])) {
    for (const message of zodError["formErrors"]) {
      if (typeof message === "string") out.push({ path: [], message });
    }
  }
  return out;
}

/** Matches tRPC error codes such as `BAD_REQUEST` or `INTERNAL_SERVER_ERROR`. */
const TRPC_CODE_RE = /^[A-Z][A-Z0-9_]+$/u;

/** True when `data` looks like the tRPC error `data` payload rather than an arbitrary object. */
function isTrpcData(data: Record<string, unknown>): boolean {
  const code = data["code"];
  return (
    isObj(data["zodError"]) ||
    Array.isArray(data["issues"]) ||
    typeof data["httpStatus"] === "number" ||
    typeof data["appCode"] === "string" ||
    (typeof code === "string" && TRPC_CODE_RE.test(code))
  );
}

/** The tRPC `data` payload, from the root or from `shape.data`. */
function pickData(raw: Record<string, unknown>): Record<string, unknown> | undefined {
  if (isObj(raw["data"])) return raw["data"];
  const shape = isObj(raw["shape"]) ? raw["shape"] : undefined;
  return shape && isObj(shape["data"]) ? shape["data"] : undefined;
}

/** First `issues` array found on the root, `data`, or `cause`. */
function pickIssues(
  raw: Record<string, unknown>,
  data: Record<string, unknown> | undefined,
): readonly unknown[] | undefined {
  const cause = isObj(raw["cause"]) ? raw["cause"] : undefined;
  for (const holder of [raw, data, cause]) {
    const issues = holder?.["issues"];
    if (isArr(issues)) return issues;
  }
  return undefined;
}

/** Resolves the error code: explicit `appCode`, else `validation.failed` for bad-request fields. */
function pickCode(
  data: Record<string, unknown> | undefined,
  hasFields: boolean,
): string | undefined {
  const dataCode = data ? str(data["code"]) : undefined;
  const appCode = data ? str(data["appCode"]) : undefined;
  if (appCode !== undefined) return appCode;
  const isBadRequest = dataCode === undefined || dataCode === "BAD_REQUEST";
  return hasFields && isBadRequest ? "validation.failed" : dataCode;
}

function pickFields(
  rawIssues: readonly unknown[] | undefined,
  zodError: Record<string, unknown> | undefined,
): NormalizedFieldError[] {
  if (rawIssues) return parseIssues(rawIssues);
  return zodError ? parseFlattenedZodError(zodError) : [];
}

/**
 * Wire adapter for tRPC `TRPCClientError` and Zod / Valibot / Standard Schema issues.
 *
 * @example
 * ```ts
 * const resolver = createErrorResolver({ intl, adapters: [trpcZodAdapter] });
 * const { fields } = resolver.resolve({
 *   data: { code: "BAD_REQUEST", httpStatus: 400 },
 *   issues: [{ code: "too_small", path: ["email"], message: "Required" }],
 * });
 * ```
 */
export const trpcZodAdapter: ErrorWireAdapter = {
  name: "trpcZod",
  parse(raw) {
    if (!isObj(raw)) return undefined;
    const data = pickData(raw);
    const rawIssues = pickIssues(raw, data);
    const zodError = data && isObj(data["zodError"]) ? data["zodError"] : undefined;

    if (!rawIssues && !(data && isTrpcData(data))) return undefined;

    const fields = pickFields(rawIssues, zodError);

    return {
      code: pickCode(data, fields.length > 0),
      status: data && typeof data["httpStatus"] === "number" ? data["httpStatus"] : undefined,
      params: data && isObj(data["params"]) ? data["params"] : undefined,
      fields: fields.length > 0 ? fields : undefined,
      serverMessage: str(raw["message"]),
      requestId: data ? str(data["requestId"]) : undefined,
      supportId: data ? str(data["supportId"]) : undefined,
    };
  },
};
