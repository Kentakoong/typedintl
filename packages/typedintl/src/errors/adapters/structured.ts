import { isObj } from "@typedintl/shared";
import type { ErrorWireAdapter, NormalizedError } from "../types.js";

/** Wire adapter for `{ code, params?, fields?, status?, requestId?, supportId? }` payloads. */
export const structuredCodeAdapter: ErrorWireAdapter = {
  parse: (r) =>
    isObj(r) &&
    (typeof r["code"] === "string" ||
      (typeof r["fields"] === "object" && Boolean(r["fields"])) ||
      (typeof r["status"] === "number" && !r["type"] && !r["errors"]))
      ? {
          ...(r as unknown as NormalizedError),
          serverMessage: typeof r["message"] === "string" ? r["message"] : undefined,
        }
      : undefined,
};
