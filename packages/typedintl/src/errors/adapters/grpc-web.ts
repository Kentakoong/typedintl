import { isObj, parseFieldPath, primitiveStr, str } from "@typedintl/shared";
import type { ParamType } from "../registry/types.js";
import type { ErrorAdapterContext, ErrorWireAdapter, NormalizedFieldError } from "../types.js";
import { copyParams, domainCode } from "../utils.js";

/** gRPC status code for `INVALID_ARGUMENT`, which signals request validation failures. */
const GRPC_INVALID_ARGUMENT = 3;

/**
 * Canonical gRPC status code to HTTP status mapping, from the `google.rpc.Code` documentation
 * (https://github.com/googleapis/googleapis/blob/master/google/rpc/code.proto).
 * `OK` (0) is absent on purpose: it is not an error.
 */
const GRPC_TO_HTTP_STATUS: Readonly<Record<number, number>> = {
  1: 499, // CANCELLED
  2: 500, // UNKNOWN
  3: 400, // INVALID_ARGUMENT
  4: 504, // DEADLINE_EXCEEDED
  5: 404, // NOT_FOUND
  6: 409, // ALREADY_EXISTS
  7: 403, // PERMISSION_DENIED
  8: 429, // RESOURCE_EXHAUSTED
  9: 400, // FAILED_PRECONDITION
  10: 409, // ABORTED
  11: 400, // OUT_OF_RANGE
  12: 501, // UNIMPLEMENTED
  13: 500, // INTERNAL
  14: 503, // UNAVAILABLE
  15: 500, // DATA_LOSS
  16: 401, // UNAUTHENTICATED
};

interface ParsedDetails {
  readonly domain: string | undefined;
  readonly reason: string | undefined;
  readonly params: Record<string, unknown> | undefined;
  readonly requestId: string | undefined;
  readonly fields: NormalizedFieldError[];
}

/** Returns the HTTP status for a known gRPC status code, or `undefined` for anything else. */
function parseStatusCode(code: unknown): number | undefined {
  if (typeof code !== "number" || !Object.hasOwn(GRPC_TO_HTTP_STATUS, code)) return undefined;
  return GRPC_TO_HTTP_STATUS[code];
}

/** First candidate that is an array, else `[]`. */
function firstArray(...candidates: readonly unknown[]): readonly unknown[] {
  return candidates.find((candidate) => Array.isArray(candidate)) ?? [];
}

/** Reads `BadRequest.FieldViolation` entries (camelCase or snake_case) from one detail object. */
function parseFieldViolations(detail: Record<string, unknown>): NormalizedFieldError[] {
  const violations = firstArray(detail["fieldViolations"], detail["field_violations"]);
  const fields: NormalizedFieldError[] = [];
  for (const violation of violations) {
    if (!isObj(violation) || typeof violation["field"] !== "string") continue;
    fields.push({
      path: parseFieldPath(violation["field"]),
      code: str(violation["reason"]),
      message: str(violation["description"]),
    });
  }
  return fields;
}

/** Folds `ErrorInfo`, `RequestInfo` and `BadRequest` detail entries into one record. */
function parseDetails(
  details: readonly unknown[],
  initialParams: Record<string, unknown> | undefined,
): ParsedDetails {
  let domain: string | undefined;
  let reason: string | undefined;
  let params = initialParams;
  let requestId: string | undefined;
  const fields: NormalizedFieldError[] = [];

  for (const entry of details) {
    if (!isObj(entry)) continue;
    // Connect wraps the decoded message in `debug`; plain gRPC-Web puts it at the top level.
    const detail = isObj(entry["debug"]) ? entry["debug"] : entry;
    const typeUrl = primitiveStr(entry["@type"] ?? entry["type"]) ?? "";

    if (typeUrl.includes("ErrorInfo") || typeof detail["reason"] === "string") {
      if (typeof detail["domain"] === "string") domain = detail["domain"];
      if (typeof detail["reason"] === "string") reason = detail["reason"];
      if (isObj(detail["metadata"])) {
        params = Object.assign(params ?? {}, copyParams(detail["metadata"]));
      }
    }

    if (typeof detail["requestId"] === "string") requestId = detail["requestId"];

    fields.push(...parseFieldViolations(detail));
  }

  return { domain, reason, params, requestId, fields };
}

/** Request id from parsed details, falling back to well-known metadata keys. */
function pickRequestId(
  parsedId: string | undefined,
  params: Record<string, unknown> | undefined,
): string | undefined {
  if (parsedId !== undefined) return parsedId;
  if (!params) return undefined;
  return str(params["requestId"]) ?? str(params["request_id"]) ?? str(params["x-request-id"]);
}

/** True when `{ code }` carries some gRPC-specific signal beyond the bare number. */
function hasGrpcSignal(raw: Record<string, unknown>, hasMetadata: boolean): boolean {
  return Array.isArray(raw["details"]) || hasMetadata || typeof raw["rawMessage"] === "string";
}

/** Param types whose `ErrorInfo.metadata` string holds a number. */
const NUMERIC_TYPES: ReadonlySet<ParamType> = /* @__PURE__ */ new Set<ParamType>([
  "integer",
  "number",
  "duration_seconds",
  "bytes",
]);

/**
 * `ErrorInfo.metadata` is `map<string, string>`: converts canonical numeric strings (`"3"`, not
 * `"03"` or `"1e3"`) of numeric params and `"true"` / `"false"` of boolean params to their
 * declared types (of the code `reason` names, see `domainCode`). Everything else stays as sent,
 * for the registry to check. Needs the error client's registry; the resolver passes none.
 */
function typedParams(
  parsed: ParsedDetails,
  context: ErrorAdapterContext | undefined,
): Record<string, unknown> | undefined {
  const { params } = parsed;
  const codes = context?.registry.codes;
  if (!params || !codes) return params;
  const code = domainCode(codes, parsed.reason, parsed.domain);
  const def = code !== undefined && Object.hasOwn(codes, code) ? codes[code] : undefined;
  for (const [name, paramDef] of Object.entries(def?.params ?? {})) {
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    if (typeof value === "string") params[name] = fromString(paramDef.type, value);
  }
  return params;
}

/** A metadata string as `type`: canonical numbers and booleans, else the string itself. */
function fromString(type: ParamType, value: string): unknown {
  if (type === "boolean" && (value === "true" || value === "false")) return value === "true";
  return NUMERIC_TYPES.has(type) && String(Number(value)) === value ? Number(value) : value;
}

/**
 * Wire adapter for gRPC-Web / Connect (`ErrorInfo` + `BadRequest.FieldViolation`). In an error
 * client, string metadata of numeric and boolean params is converted to the declared type, and
 * a `reason` that is not a registry code resolves as `<domain>.<reason in lower case>`.
 *
 * @example
 * ```ts
 * const resolver = createErrorResolver({ intl, adapters: [grpcWebAdapter] });
 * const { code } = resolver.resolve({
 *   code: 3,
 *   rawMessage: "bad",
 *   details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "auth.expired" }],
 * });
 * ```
 */
export const grpcWebAdapter: ErrorWireAdapter = {
  name: "grpcWeb",
  parse(raw, context) {
    if (!isObj(raw)) return undefined;
    const grpcCode = raw["code"];
    const status = parseStatusCode(grpcCode);
    if (status === undefined) return undefined;

    const topMetadata = isObj(raw["metadata"]) ? raw["metadata"] : undefined;
    // `{ code: <number> }` alone is too generic; require some gRPC-specific signal.
    if (!hasGrpcSignal(raw, topMetadata !== undefined)) return undefined;

    const details = Array.isArray(raw["details"]) ? raw["details"] : [];
    const parsed = parseDetails(details, topMetadata ? copyParams(topMetadata) : undefined);
    const { fields } = parsed;
    const params = typedParams(parsed, context);

    const supportId = params ? (str(params["supportId"]) ?? str(params["support_id"])) : undefined;
    const isValidation = fields.length > 0 && grpcCode === GRPC_INVALID_ARGUMENT;

    return {
      code: parsed.reason ?? (isValidation ? "validation.failed" : undefined),
      domain: parsed.domain,
      status,
      params,
      fields: fields.length > 0 ? fields : undefined,
      serverMessage: str(raw["rawMessage"]) ?? str(raw["message"]),
      requestId: pickRequestId(parsed.requestId, params),
      supportId,
    };
  },
};
