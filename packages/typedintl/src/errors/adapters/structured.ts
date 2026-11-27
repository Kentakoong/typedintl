import { isObj, str } from "@typedintl/shared";
import type { ErrorWireAdapter } from "../types.js";
import { normalizeFields } from "../utils.js";

/** Wire adapter for `{ code, params?, fields?, status?, requestId?, supportId? }` payloads. */
export const structuredCodeAdapter: ErrorWireAdapter = {
  parse(r) {
    if (!isObj(r)) return undefined;
    const hasFields = typeof r["fields"] === "object" && r["fields"] !== null;
    const hasHttpStatusOnly =
      typeof r["status"] === "number" && r["type"] === undefined && r["errors"] === undefined;
    if (typeof r["code"] !== "string" && !hasFields && !hasHttpStatusOnly) return undefined;

    return {
      code: str(r["code"]),
      domain: str(r["domain"]),
      status: typeof r["status"] === "number" ? r["status"] : undefined,
      params: isObj(r["params"]) ? r["params"] : undefined,
      fields: normalizeFields(r["fields"]),
      serverMessage: str(r["message"]),
      requestId: str(r["requestId"]),
      supportId: str(r["supportId"]),
    };
  },
};
