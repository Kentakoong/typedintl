import { isObj, own, parseFieldPath, str } from "@typedintl/shared";
import type { ErrorWireAdapter, NormalizedFieldError } from "../types.js";
import { normalizeFields } from "../utils.js";

/** Options for {@link createRfc9457Adapter}. */
export interface Rfc9457AdapterOptions {
  /** Maps exact problem `type` URIs to error codes, checked before the built-in URI-to-code derivation. */
  readonly typeMap?: Readonly<Record<string, string>> | undefined;
}

/** Standard problem members, excluded from `params` (everything else is an extension member). */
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

/** Matches the `scheme://host` prefix of an absolute URI. */
const ORIGIN_RE = /^[a-z]+:\/\/[^/]+/iu;
/** Longer `type` values are ignored to bound the work done on untrusted input. */
const MAX_TYPE_LENGTH = 2048;
/** Matches a leading `errors/`, `probs/` or `problems/` path segment, which carries no meaning. */
const PREFIX_PATH_RE = /^(?:errors|probs|problems)\//iu;

/** Trims leading and trailing `/` with a linear scan (avoids a backtracking-prone regex on untrusted input). */
function trimSlashes(input: string): string {
  let start = 0;
  let end = input.length;
  while (start < end && input.codePointAt(start) === 47) start++;
  while (end > start && input.codePointAt(end - 1) === 47) end--;
  return input.slice(start, end);
}

/** Derives an error code from a problem `type` URI, e.g. `https://x.dev/errors/not-found` -> `not_found`. */
function mapTypeUri(
  typeUri: string,
  typeMap?: Readonly<Record<string, string>>,
): string | undefined {
  if (typeUri.length === 0 || typeUri.length > MAX_TYPE_LENGTH || typeUri === "about:blank") {
    return undefined;
  }
  const mapped = str(own(typeMap, typeUri));
  if (mapped !== undefined && mapped.length > 0) return mapped;
  if (typeUri.startsWith("urn:")) {
    const parts = typeUri.split(":").slice(2).filter(Boolean);
    return parts.length > 0 ? parts.join(".").replaceAll("-", "_") : undefined;
  }
  const path = trimSlashes(typeUri.replace(ORIGIN_RE, ""));
  const segments = path
    .replace(PREFIX_PATH_RE, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.replaceAll("-", "_"));
  return segments.length > 0 ? segments.join(".") : undefined;
}

/** Reads RFC 9457 `invalid-params` (or `errors`) into field errors. */
function parseInvalidParams(raw: unknown): NormalizedFieldError[] | undefined {
  if (!Array.isArray(raw)) return normalizeFields(raw);
  const out: NormalizedFieldError[] = [];
  for (const item of raw) {
    if (!isObj(item)) continue;
    out.push({
      path: parseFieldPath(item["name"] ?? item["path"] ?? item["field"]),
      code: str(item["code"]),
      message: str(item["reason"]) ?? str(item["message"]),
      params: isObj(item["params"]) ? item["params"] : undefined,
    });
  }
  return out.length > 0 ? out : undefined;
}

/** True when `raw` looks like a problem-details body rather than an arbitrary object. */
function looksLikeProblem(raw: Record<string, unknown>, rawType: string | undefined): boolean {
  if (Array.isArray(raw["invalid-params"])) return true;
  const hasStatus = typeof raw["status"] === "number";
  const hasTitle = typeof raw["title"] === "string";
  const hasDetail = typeof raw["detail"] === "string";
  if (hasStatus && (hasTitle || hasDetail)) return true;
  const hasCompanion = hasTitle || hasStatus || hasDetail || typeof raw["instance"] === "string";
  return rawType !== undefined && hasCompanion;
}

/** Non-reserved members of the body plus any explicit `params` object. */
function collectExtensionParams(raw: Record<string, unknown>): Record<string, unknown> {
  const extensionParams: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    if (!RESERVED.has(key)) extensionParams[key] = raw[key];
  }
  if (isObj(raw["params"])) Object.assign(extensionParams, raw["params"]);
  return extensionParams;
}

/** A non-negative finite `retryAfter` in seconds, else `undefined`. */
function readRetryAfter(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : undefined;
}

/**
 * Create a configurable RFC 9457 (`application/problem+json`) wire adapter.
 *
 * @param options - Optional `typeMap` from problem `type` URIs to error codes.
 * @returns A wire adapter for problem details bodies.
 * @example
 * ```ts
 * const adapter = createRfc9457Adapter({
 *   typeMap: { "https://api.example.com/probs/out-of-credit": "billing.out_of_credit" },
 * });
 * const resolver = createErrorResolver({ intl, adapters: [adapter] });
 * ```
 */
export function createRfc9457Adapter(options: Rfc9457AdapterOptions = {}): ErrorWireAdapter {
  const { typeMap } = options;
  return {
    name: "rfc9457",
    parse(raw) {
      if (!isObj(raw)) return undefined;
      const rawType = str(raw["type"]);
      if (!looksLikeProblem(raw, rawType)) return undefined;

      const extensionParams = collectExtensionParams(raw);

      const code =
        str(raw["code"]) ?? (rawType === undefined ? undefined : mapTypeUri(rawType, typeMap));
      const fields = parseInvalidParams(raw["invalid-params"] ?? raw["errors"]);
      const resolvedCode = code ?? (fields ? "validation.failed" : undefined);

      return {
        code: resolvedCode,
        status: typeof raw["status"] === "number" ? raw["status"] : undefined,
        params: Object.keys(extensionParams).length > 0 ? extensionParams : undefined,
        fields,
        serverMessage: str(raw["detail"]) ?? str(raw["title"]),
        requestId: str(raw["requestId"]) ?? str(raw["instance"]),
        supportId: str(raw["supportId"]),
        retryable: typeof raw["retryable"] === "boolean" ? raw["retryable"] : undefined,
        retryAfterSeconds: readRetryAfter(raw["retryAfter"]),
        instance: str(raw["instance"]),
        detail: str(raw["detail"]),
      };
    },
  };
}

/**
 * Default RFC 9457 (`application/problem+json`) wire adapter with no `typeMap`.
 *
 * @example
 * ```ts
 * const resolver = createErrorResolver({ intl, adapters: [rfc9457Adapter] });
 * const { code } = resolver.resolve({ type: "https://x.dev/errors/not-found", status: 404 });
 * ```
 */
export const rfc9457Adapter: ErrorWireAdapter = /* @__PURE__ */ createRfc9457Adapter();
