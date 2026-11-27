import { isObj, parseFieldPath, str } from "@typedintl/shared";
import type { ErrorWireAdapter, NormalizedFieldError } from "../types.js";

const ISSUE_META_SKIP = new Set(["path", "code", "type", "kind", "message", "input"]);

function parseIssues(issues: readonly unknown[]): NormalizedFieldError[] {
  const out: NormalizedFieldError[] = [];
  for (const item of issues) {
    if (!isObj(item)) continue;
    const params: Record<string, unknown> = {};
    for (const k of Object.keys(item)) {
      if (!ISSUE_META_SKIP.has(k) && item[k] !== undefined) params[k] = item[k];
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

function parseFlattenedZodError(zodErr: Record<string, unknown>): NormalizedFieldError[] {
  if (Array.isArray(zodErr["issues"])) return parseIssues(zodErr["issues"]);
  const out: NormalizedFieldError[] = [];
  const fe = zodErr["fieldErrors"];
  if (isObj(fe)) {
    for (const k of Object.keys(fe)) {
      const msgs = fe[k];
      if (!Array.isArray(msgs)) continue;
      for (const m of msgs) {
        if (typeof m === "string") out.push({ path: parseFieldPath(k), message: m });
      }
    }
  }
  if (out.length === 0 && Array.isArray(zodErr["formErrors"])) {
    for (const m of zodErr["formErrors"]) {
      if (typeof m === "string") out.push({ path: [], message: m });
    }
  }
  return out;
}

/** Wire adapter for tRPC `TRPCClientError` and Zod / Valibot / Standard Schema issues. */
export const trpcZodAdapter: ErrorWireAdapter = {
  name: "trpcZod",
  parse(raw) {
    if (!isObj(raw)) return undefined;
    const shape = isObj(raw["shape"]) ? raw["shape"] : undefined;
    const data = isObj(raw["data"])
      ? raw["data"]
      : shape && isObj(shape["data"])
        ? shape["data"]
        : undefined;
    const cause = isObj(raw["cause"]) ? raw["cause"] : undefined;
    const rawIssues = Array.isArray(raw["issues"])
      ? raw["issues"]
      : data && Array.isArray(data["issues"])
        ? data["issues"]
        : cause && Array.isArray(cause["issues"])
          ? cause["issues"]
          : undefined;
    const zodErr = data && isObj(data["zodError"]) ? data["zodError"] : undefined;

    if (!data && !rawIssues) return undefined;

    const fields = rawIssues
      ? parseIssues(rawIssues)
      : zodErr
        ? parseFlattenedZodError(zodErr)
        : [];
    const dataCode = data ? str(data["code"]) : undefined;
    const appCode = data ? str(data["appCode"]) : undefined;
    const code =
      appCode ??
      (fields.length > 0 && (dataCode === undefined || dataCode === "BAD_REQUEST")
        ? "validation.failed"
        : dataCode);

    return {
      code,
      status: data && typeof data["httpStatus"] === "number" ? data["httpStatus"] : undefined,
      params: data && isObj(data["params"]) ? data["params"] : undefined,
      fields: fields.length > 0 ? fields : undefined,
      serverMessage: str(raw["message"]),
      requestId: data ? str(data["requestId"]) : undefined,
      supportId: data ? str(data["supportId"]) : undefined,
    };
  },
};
