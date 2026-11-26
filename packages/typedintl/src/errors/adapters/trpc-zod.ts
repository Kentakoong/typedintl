import type { ErrorWireAdapter, NormalizedFieldError } from "../types.js";
import { isObj, parseFieldPath } from "../utils.js";

const ISSUE_META_SKIP = new Set(["path", "code", "type", "kind", "message", "input"]);

function extractIssuePath(rawPath: unknown): (string | number)[] {
  if (!Array.isArray(rawPath)) return [];
  const out: (string | number)[] = [];
  for (const seg of rawPath) {
    const k = isObj(seg) && "key" in seg ? seg["key"] : seg;
    if (typeof k === "string" || typeof k === "number") out.push(k);
  }
  return out;
}

function parseIssues(issues: readonly unknown[]): NormalizedFieldError[] {
  const out: NormalizedFieldError[] = [];
  for (const item of issues) {
    if (!isObj(item)) continue;
    const params: Record<string, unknown> = {};
    for (const k of Object.keys(item)) {
      if (!ISSUE_META_SKIP.has(k) && item[k] !== undefined) params[k] = item[k];
    }
    const code =
      typeof item["code"] === "string"
        ? item["code"]
        : typeof item["type"] === "string"
          ? item["type"]
          : undefined;
    out.push({
      path: extractIssuePath(item["path"]),
      code,
      message: typeof item["message"] === "string" ? item["message"] : undefined,
      params: Object.keys(params).length ? params : undefined,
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
  if (!out.length && Array.isArray(zodErr["formErrors"])) {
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
    const data = isObj(raw["data"])
      ? raw["data"]
      : isObj(raw["shape"]) && isObj(raw["shape"]["data"])
        ? raw["shape"]["data"]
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
    const dataCode = data && typeof data["code"] === "string" ? data["code"] : undefined;
    const appCode = data && typeof data["appCode"] === "string" ? data["appCode"] : undefined;
    const code =
      appCode ??
      (fields.length && (!dataCode || dataCode === "BAD_REQUEST") ? "validation.failed" : dataCode);

    return {
      code,
      status: data && typeof data["httpStatus"] === "number" ? data["httpStatus"] : undefined,
      params: data && isObj(data["params"]) ? data["params"] : undefined,
      fields: fields.length ? fields : undefined,
      serverMessage: typeof raw["message"] === "string" ? raw["message"] : undefined,
      requestId: data && typeof data["requestId"] === "string" ? data["requestId"] : undefined,
      supportId: data && typeof data["supportId"] === "string" ? data["supportId"] : undefined,
    };
  },
};
