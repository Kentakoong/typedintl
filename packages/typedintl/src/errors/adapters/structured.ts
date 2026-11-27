import { isObj, str } from "@typedintl/shared";
import type { ErrorWireAdapter } from "../types.js";
import { normalizeFields } from "../utils.js";

/**
 * Wire adapter for `{ code, params?, fields?, status?, requestId?, supportId? }` payloads.
 *
 * @example
 * ```ts
 * const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });
 * const { message } = resolver.resolve({ code: "auth.expired", status: 401 });
 * ```
 */
export const structuredCodeAdapter: ErrorWireAdapter = {
  parse(payload) {
    if (!isObj(payload)) return undefined;
    const hasFields = typeof payload["fields"] === "object" && payload["fields"] !== null;
    // A bare `{ status }` body is accepted so HTTP-status fallbacks work, but not RFC 9457 (`type`) or `errors` shapes.
    const hasHttpStatusOnly =
      typeof payload["status"] === "number" &&
      payload["type"] === undefined &&
      payload["errors"] === undefined;
    if (typeof payload["code"] !== "string" && !hasFields && !hasHttpStatusOnly) return undefined;

    return {
      code: str(payload["code"]),
      domain: str(payload["domain"]),
      status: typeof payload["status"] === "number" ? payload["status"] : undefined,
      params: isObj(payload["params"]) ? payload["params"] : undefined,
      fields: normalizeFields(payload["fields"]),
      serverMessage: str(payload["message"]),
      requestId: str(payload["requestId"]),
      supportId: str(payload["supportId"]),
    };
  },
};
