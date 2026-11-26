import { isObj, parseFieldPath } from "@typedintl/shared";
import type { ErrorWireAdapter, NormalizedFieldError } from "../types.js";
import { coerceParams } from "../utils.js";

const GRPC_TO_HTTP: Record<number, number> = {
  1: 499,
  2: 500,
  3: 400,
  4: 504,
  5: 404,
  6: 409,
  7: 403,
  8: 429,
  9: 400,
  10: 409,
  11: 400,
  12: 501,
  13: 500,
  14: 503,
  15: 500,
  16: 401,
};

/** Wire adapter for gRPC-Web / Connect (`ErrorInfo` + `BadRequest.FieldViolation`). */
export const grpcWebAdapter: ErrorWireAdapter = {
  name: "grpcWeb",
  parse(raw) {
    if (!isObj(raw) || typeof raw["code"] !== "number") return undefined;
    const details = Array.isArray(raw["details"]) ? raw["details"] : [];
    const topMeta = isObj(raw["metadata"]) ? raw["metadata"] : undefined;
    if (!details.length && !topMeta && !(raw["code"] in GRPC_TO_HTTP)) return undefined;

    let domain: string | undefined;
    let reason: string | undefined;
    let params: Record<string, unknown> | undefined = topMeta ? coerceParams(topMeta) : undefined;
    let requestId: string | undefined;
    let supportId: string | undefined;
    const fields: NormalizedFieldError[] = [];

    for (const entry of details) {
      if (!isObj(entry)) continue;
      const d = isObj(entry["debug"]) ? entry["debug"] : entry;
      const typeUrl = String(entry["@type"] ?? entry["type"] ?? "");

      if (typeUrl.includes("ErrorInfo") || typeof d["reason"] === "string") {
        if (typeof d["domain"] === "string") domain = d["domain"];
        if (typeof d["reason"] === "string") reason = d["reason"];
        if (isObj(d["metadata"])) {
          params = Object.assign(params ?? {}, coerceParams(d["metadata"]));
        }
      }

      if (typeUrl.includes("RequestInfo") || typeof d["requestId"] === "string") {
        if (typeof d["requestId"] === "string") requestId = d["requestId"];
      }

      const fvs = Array.isArray(d["fieldViolations"])
        ? d["fieldViolations"]
        : Array.isArray(d["field_violations"])
          ? d["field_violations"]
          : undefined;
      if (fvs) {
        for (const fv of fvs) {
          if (!isObj(fv) || typeof fv["field"] !== "string") continue;
          fields.push({
            path: parseFieldPath(fv["field"]),
            code: typeof fv["reason"] === "string" ? fv["reason"] : undefined,
            message: typeof fv["description"] === "string" ? fv["description"] : undefined,
          });
        }
      }
    }

    if (!requestId && params) {
      const rid = params["requestId"] ?? params["request_id"] ?? params["x-request-id"];
      if (typeof rid === "string") requestId = rid;
    }
    if (!supportId && params) {
      const sid = params["supportId"] ?? params["support_id"];
      if (typeof sid === "string") supportId = sid;
    }

    return {
      code: reason ?? (fields.length && raw["code"] === 3 ? "validation.failed" : undefined),
      domain,
      status: GRPC_TO_HTTP[raw["code"]],
      params,
      fields: fields.length ? fields : undefined,
      serverMessage:
        typeof raw["rawMessage"] === "string"
          ? raw["rawMessage"]
          : typeof raw["message"] === "string"
            ? raw["message"]
            : undefined,
      requestId,
      supportId,
    };
  },
};
