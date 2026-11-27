import { isObj, own, parseFieldPath, str } from "@typedintl/shared";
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

const ORIGIN_RE = /^[a-z]+:\/\/[^/]+/iu;
const EDGE_SLASH_RE = /^\/+|\/+$/gu;
const PREFIX_PATH_RE = /^(?:errors|probs|problems)\//iu;

function mapTypeUri(
  typeUri: string,
  typeMap?: Readonly<Record<string, string>>,
): string | undefined {
  if (typeUri.length === 0 || typeUri === "about:blank") return undefined;
  const mapped = str(own(typeMap, typeUri));
  if (mapped !== undefined && mapped.length > 0) return mapped;
  if (typeUri.startsWith("urn:")) {
    const parts = typeUri.split(":").slice(2).filter(Boolean);
    return parts.length > 0 ? parts.join(".").replaceAll("-", "_") : undefined;
  }
  const path = typeUri.replace(ORIGIN_RE, "").replaceAll(EDGE_SLASH_RE, "");
  const segs = path
    .replace(PREFIX_PATH_RE, "")
    .split("/")
    .filter(Boolean)
    .map((s) => s.replaceAll("-", "_"));
  return segs.length > 0 ? segs.join(".") : undefined;
}

function parseInvalidParams(raw: unknown): NormalizedFieldError[] | undefined {
  if (!Array.isArray(raw)) return normalizeFields(raw);
  const out: NormalizedFieldError[] = [];
  for (const item of raw) {
    if (!isObj(item)) continue;
    const p = item["name"] ?? item["path"] ?? item["field"];
    out.push({
      path: parseFieldPath(p),
      code: str(item["code"]),
      message: str(item["reason"]) ?? str(item["message"]),
      params: isObj(item["params"]) ? item["params"] : undefined,
    });
  }
  return out.length > 0 ? out : undefined;
}

/** Create a configurable RFC 9457 (`application/problem+json`) wire adapter. */
export function createRfc9457Adapter(options: Rfc9457AdapterOptions = {}): ErrorWireAdapter {
  const { typeMap } = options;
  return {
    name: "rfc9457",
    parse(raw) {
      if (!isObj(raw)) return undefined;
      const rawType = str(raw["type"]);
      const hasInvalid = Array.isArray(raw["invalid-params"]);
      const hasProblem =
        typeof raw["status"] === "number" &&
        (typeof raw["title"] === "string" || typeof raw["detail"] === "string");
      if (rawType === undefined && !hasInvalid && !hasProblem) return undefined;

      const ext: Record<string, unknown> = {};
      for (const k of Object.keys(raw)) {
        if (!RESERVED.has(k)) ext[k] = raw[k];
      }
      if (isObj(raw["params"])) Object.assign(ext, raw["params"]);

      const code =
        str(raw["code"]) ?? (rawType === undefined ? undefined : mapTypeUri(rawType, typeMap));
      const fields = parseInvalidParams(raw["invalid-params"] ?? raw["errors"]);
      const resolvedCode = code ?? (fields ? "validation.failed" : undefined);

      return {
        code: resolvedCode,
        status: typeof raw["status"] === "number" ? raw["status"] : undefined,
        params: Object.keys(ext).length > 0 ? ext : undefined,
        fields,
        serverMessage: str(raw["detail"]) ?? str(raw["title"]),
        requestId: str(raw["requestId"]) ?? str(raw["instance"]),
        supportId: str(raw["supportId"]),
      };
    },
  };
}

/** Default RFC 9457 (`application/problem+json`) wire adapter. */
export const rfc9457Adapter: ErrorWireAdapter = /* @__PURE__ */ createRfc9457Adapter();
