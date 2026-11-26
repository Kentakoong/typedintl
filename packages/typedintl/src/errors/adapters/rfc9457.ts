import { isObj, parseFieldPath } from "@typedintl/shared";
import type { ErrorWireAdapter, NormalizedFieldError } from "../types.js";
import { normalizeFields } from "../utils.js";

export interface Rfc9457AdapterOptions {
  readonly typeMap?: Readonly<Record<string, string>> | undefined;
}

const RESERVED = new Set([
  "type",
  "title",
  "status",
  "detail",
  "instance",
  "invalid-params",
  "errors",
  "code",
  "params",
  "requestId",
  "supportId",
]);

function mapTypeUri(
  typeUri: string,
  typeMap?: Readonly<Record<string, string>>,
): string | undefined {
  if (!typeUri || typeUri === "about:blank") return undefined;
  const mapped = typeMap?.[typeUri];
  if (mapped) return mapped;
  if (typeUri.startsWith("urn:")) {
    const parts = typeUri.split(":").slice(2).filter(Boolean);
    return parts.length ? parts.join(".").replace(/-/g, "_") : undefined;
  }
  const path = typeUri.replace(/^[a-z]+:\/\/[^/]+/i, "").replace(/^\/+|\/+$/g, "");
  const segs = path
    .replace(/^(?:errors|probs|problems)\//i, "")
    .split("/")
    .filter(Boolean)
    .map((s) => s.replace(/-/g, "_"));
  return segs.length ? segs.join(".") : undefined;
}

function parseInvalidParams(raw: unknown): NormalizedFieldError[] | undefined {
  if (!Array.isArray(raw)) return normalizeFields(raw);
  const out: NormalizedFieldError[] = [];
  for (const item of raw) {
    if (!isObj(item)) continue;
    const p = item["name"] ?? item["path"] ?? item["field"];
    out.push({
      path: parseFieldPath(Array.isArray(p) || typeof p === "string" ? p : []),
      code: typeof item["code"] === "string" ? item["code"] : undefined,
      message:
        typeof item["reason"] === "string"
          ? item["reason"]
          : typeof item["message"] === "string"
            ? item["message"]
            : undefined,
      params: isObj(item["params"]) ? item["params"] : undefined,
    });
  }
  return out.length ? out : undefined;
}

/** Create a configurable RFC 9457 (`application/problem+json`) wire adapter. */
export function createRfc9457Adapter(options: Rfc9457AdapterOptions = {}): ErrorWireAdapter {
  const { typeMap } = options;
  return {
    name: "rfc9457",
    parse(raw) {
      if (!isObj(raw)) return undefined;
      const hasType = typeof raw["type"] === "string";
      const hasInvalid = Array.isArray(raw["invalid-params"]);
      const hasProblem =
        typeof raw["status"] === "number" &&
        (typeof raw["title"] === "string" || typeof raw["detail"] === "string");
      if (!hasType && !hasInvalid && !hasProblem) return undefined;

      const ext: Record<string, unknown> = {};
      for (const k of Object.keys(raw)) {
        if (!RESERVED.has(k)) ext[k] = raw[k];
      }
      if (isObj(raw["params"])) Object.assign(ext, raw["params"]);

      const code =
        typeof raw["code"] === "string"
          ? raw["code"]
          : hasType
            ? mapTypeUri(raw["type"] as string, typeMap)
            : undefined;
      const fields = parseInvalidParams(raw["invalid-params"] ?? raw["errors"]);
      const resolvedCode = code ?? (fields ? "validation.failed" : undefined);

      return {
        code: resolvedCode,
        status: typeof raw["status"] === "number" ? raw["status"] : undefined,
        params: Object.keys(ext).length ? ext : undefined,
        fields,
        serverMessage:
          typeof raw["detail"] === "string"
            ? raw["detail"]
            : typeof raw["title"] === "string"
              ? raw["title"]
              : undefined,
        requestId:
          typeof raw["requestId"] === "string"
            ? raw["requestId"]
            : typeof raw["instance"] === "string"
              ? raw["instance"]
              : undefined,
        supportId: typeof raw["supportId"] === "string" ? raw["supportId"] : undefined,
      };
    },
  };
}

/** Default RFC 9457 (`application/problem+json`) wire adapter. */
export const rfc9457Adapter: ErrorWireAdapter = /* @__PURE__ */ createRfc9457Adapter();
