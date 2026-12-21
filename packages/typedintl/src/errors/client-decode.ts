import { isObj, toDotPath } from "@typedintl/shared";
import { rfc9457Adapter } from "./adapters/rfc9457.js";
import { structuredCodeAdapter } from "./adapters/structured.js";
import type { ErrorClientIssue, FieldProblem, Problem, ProblemMeta } from "./client-types.js";
import { generateRef } from "./internal.js";
import { ProblemError } from "./problem-error.js";
import {
  decodeParams,
  INTERNAL_UNEXPECTED,
  type CodeDef,
  type ErrorRegistry,
} from "./registry/index.js";
import { isMarkedDecoded, markDecoded, wireFormOf } from "./trust.js";
import type { ErrorWireAdapter, NormalizedError, NormalizedFieldError } from "./types.js";
import { copyParams, domainCode, retrySeconds, wireId } from "./utils.js";

/** First 4xx status. */
export const CLIENT_ERROR = 400;
/** First 5xx status. */
export const SERVER_ERROR = 500;
/**
 * Statuses a retry may fix, used when the registry has no say (no readable body, or a code it
 * does not know): 408 Request Timeout, 425 Too Early, 429 Too Many Requests, 502 Bad Gateway,
 * 503 Service Unavailable, 504 Gateway Timeout. A plain 500 is a server bug: not retryable.
 */
export const RETRYABLE_STATUSES: readonly number[] = [408, 425, 429, 502, 503, 504];
const CONTRACT_HEADER = "Typedintl-Contract";
/** An IMF-fixdate (or obsolete RFC 850) `Retry-After`, e.g. `Wed, 21 Oct 2026 07:28:00 GMT`. */
const HTTP_DATE_RE = /GMT$/u;
/** Messages of fetch network failures: Chrome, Firefox, Safari, undici. */
const NETWORK_MESSAGE_RE = /fetch|network|load failed/iu;
/** Default wire adapters of the error client. */
export const DEFAULT_ADAPTERS: readonly ErrorWireAdapter[] = [
  rfc9457Adapter,
  structuredCodeAdapter,
];

/** Problems as the internals see them (registry generics erased). */
export type AnyProblem = Problem;
/** Field problems as the internals see them. */
export type AnyField = FieldProblem;

/** What decoding needs. */
export interface DecodeEnv {
  readonly registry: ErrorRegistry;
  /** `registry.codes` of the registry in use (read once per registry, not once per problem). */
  readonly codes: ErrorRegistry["codes"];
  /** `registry.enums` of the registry in use. */
  readonly enums: ErrorRegistry["enums"];
  readonly adapters: readonly ErrorWireAdapter[];
  /** Never throws (a throwing user callback counts as `undefined`). */
  readonly supportId: (problem: AnyProblem) => string | undefined;
  /** Never throws. */
  readonly report: (issue: ErrorClientIssue) => void;
}

/** What the response around a body says: its status and `Retry-After` header. */
export interface DecodeHint {
  readonly status?: number | undefined;
  readonly retryAfterSeconds?: number | undefined;
}

/** Outcome of decoding one code and its params. */
export interface Decoded {
  readonly kind: AnyProblem["kind"];
  readonly params: Readonly<Record<string, unknown>>;
  readonly invalid: readonly string[];
}

type Meta = Omit<ProblemMeta, "retryable" | "supportId"> & {
  readonly retryable?: boolean | undefined;
  readonly supportId?: string | undefined;
  readonly fields: readonly AnyField[];
};

/**
 * Definition of `code` in the registry.
 *
 * @param env - Decode environment.
 * @param code - Code, if any.
 * @returns The definition, or `undefined` for unknown codes.
 */
export function codeDef(env: DecodeEnv, code: string | undefined): CodeDef | undefined {
  if (code === undefined) return undefined;
  const { codes } = env;
  return Object.hasOwn(codes, code) ? codes[code] : undefined;
}

/**
 * Decode one code and its params: unknown codes, degraded (invalid required params) or known.
 *
 * @param env - Decode environment.
 * @param code - Code from the wire.
 * @param raw - Params from the wire.
 * @param field - Field dot path, for diagnostics.
 * @returns The decoded kind and params.
 */
export function decodeCode(
  env: DecodeEnv,
  code: string | undefined,
  raw: unknown,
  field?: string,
): Decoded {
  const { codes } = env;
  const def = code !== undefined && Object.hasOwn(codes, code) ? codes[code] : undefined;
  const fieldInfo = field === undefined ? {} : { field };
  if (!def || code === undefined) {
    env.report({ kind: "unknown-code", code, ...fieldInfo });
    return { kind: "unknown", params: copyParams(raw), invalid: [] };
  }
  const decoded = decodeParams(def, raw, env.enums);
  for (const entry of decoded.unknownEnums) {
    env.report({ kind: "unknown-enum-value", code, ...entry });
  }
  if (decoded.invalid.length > 0) {
    env.report({ kind: "invalid-params", code, invalid: decoded.invalid, ...fieldInfo });
    return { kind: "degraded", params: decoded.params, invalid: decoded.invalid };
  }
  return { kind: "known", params: decoded.params, invalid: [] };
}

function decodeField(env: DecodeEnv, input: NormalizedFieldError): AnyField {
  const field = toDotPath(input.path);
  const decoded = decodeCode(env, input.code, input.params, field);
  const base = { path: input.path, field, code: input.code, params: decoded.params };
  if (decoded.kind === "degraded") {
    return markDecoded(
      { ...base, kind: "degraded", code: input.code ?? "", invalid: decoded.invalid },
      env.registry,
    );
  }
  const draft = { ...base, kind: decoded.kind };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Erased registry: known/unknown share this runtime shape.
  return markDecoded(draft as AnyField, env.registry);
}

/**
 * Whether a problem shows a support id: unknown problems, `internal.unexpected` and 5xx.
 *
 * @param code - Problem code.
 * @param kind - Problem kind.
 * @param status - HTTP status.
 * @returns Whether to show support text.
 */
export function needsSupport(
  code: string | undefined,
  kind: string,
  status: number | undefined,
): boolean {
  return kind === "unknown" || code === INTERNAL_UNEXPECTED || (status ?? 0) >= SERVER_ERROR;
}

/**
 * Whether a status is one a retry may fix, for problems the registry has no default for.
 *
 * @param status - HTTP status.
 * @returns Whether `status` is in {@link RETRYABLE_STATUSES}.
 */
export function isRetryableStatus(status: number | undefined): boolean {
  return status !== undefined && RETRYABLE_STATUSES.includes(status);
}

/** Registry-derived fields of a problem: surface/origin (not for unknown), invalid (degraded). */
function registryFields(def: CodeDef | undefined, decoded: Decoded): Record<string, unknown> {
  if (decoded.kind === "unknown") return {};
  const base = { surface: def?.surface ?? "toast", origin: def?.origin ?? "server" };
  return decoded.kind === "degraded" ? { ...base, invalid: decoded.invalid } : base;
}

/** `{ detail }` only for codes with `safeDetails` below 500. */
function safeDetail(
  def: CodeDef | undefined,
  status: number | undefined,
  detail: string | undefined,
): { detail?: string } {
  const allowed = def?.safeDetails === true && (status ?? 0) < SERVER_ERROR;
  return allowed && detail !== undefined ? { detail } : {};
}

function buildProblem(
  env: DecodeEnv,
  code: string | undefined,
  decoded: Decoded,
  meta: Meta,
): AnyProblem {
  const def = codeDef(env, code);
  const { supportId: wireSupportId, retryable, detail, ...rest } = meta;
  const status = meta.status ?? def?.status;
  const draft = {
    ...rest,
    ...(status === undefined ? {} : { status }),
    kind: decoded.kind,
    code,
    params: decoded.params,
    // Without a registry default, the status decides (see RETRYABLE_STATUSES).
    retryable: retryable ?? (def ? def.retryable === true : isRetryableStatus(status)),
    ...safeDetail(def, status, detail),
    ...registryFields(def, decoded),
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Erased registry: the draft has the runtime shape of Problem.
  const problem = draft as AnyProblem;
  const supportId =
    env.supportId(problem) ??
    wireSupportId ??
    meta.requestId ??
    (needsSupport(code, decoded.kind, status) ? generateRef("c") : undefined);
  return markDecoded(supportId === undefined ? problem : { ...problem, supportId }, env.registry);
}

/** A known transport problem (`network.*`, `response.invalid`, `internal.unexpected`). */
function transportProblem(
  env: DecodeEnv,
  code: string,
  meta: Omit<Meta, "fields"> = {},
): AnyProblem {
  return buildProblem(
    env,
    code,
    { kind: "known", params: {}, invalid: [] },
    { ...meta, fields: [] },
  );
}

function decodeNormalized(
  env: DecodeEnv,
  normalized: NormalizedError,
  hint: DecodeHint,
): AnyProblem {
  const status = normalized.status ?? hint.status;
  const code = domainCode(env.codes, normalized.code, normalized.domain);
  const fields = (normalized.fields ?? []).map((field) => decodeField(env, field));
  const decoded = decodeCode(env, code, normalized.params);
  const meta = {
    ...(status === undefined ? {} : { status }),
    requestId: wireId(normalized.requestId),
    supportId: wireId(normalized.supportId),
    retryable: normalized.retryable,
    retryAfterSeconds: retrySeconds(normalized.retryAfterSeconds) ?? hint.retryAfterSeconds,
    detail: normalized.detail,
  };
  // Any 5xx that does not decode to a registry code is internal.unexpected, retryable by status.
  return decoded.kind !== "known" && (status ?? 0) >= SERVER_ERROR
    ? transportProblem(env, INTERNAL_UNEXPECTED, {
        ...meta,
        retryable: meta.retryable ?? isRetryableStatus(status),
      })
    : buildProblem(env, code, decoded, { ...meta, fields });
}

function hasContent(parsed: NormalizedError): boolean {
  return (
    parsed.code !== undefined || parsed.status !== undefined || (parsed.fields?.length ?? 0) > 0
  );
}

function normalize(env: DecodeEnv, raw: unknown): NormalizedError | undefined {
  for (const adapter of env.adapters) {
    try {
      const parsed = adapter.parse(raw, env);
      if (parsed && hasContent(parsed)) return parsed;
    } catch {
      // A throwing adapter must never break decoding; try the next one.
    }
  }
  return undefined;
}

function transportCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const name: unknown = Reflect.get(error, "name");
  if (name === "AbortError") return "network.aborted";
  if (name === "TimeoutError") return "network.timeout";
  if (error instanceof TypeError && NETWORK_MESSAGE_RE.test(error.message)) {
    return "network.offline";
  }
  return undefined;
}

/**
 * `true` for problems an error client decoded. Objects that only look decoded (a response body
 * with `kind: "known"`, a restored `ProblemError` payload) are untrusted and decoded again.
 *
 * @param value - Anything.
 * @returns Whether `value` is a problem an error client decoded.
 */
export function isDecodedProblem(value: unknown): value is AnyProblem {
  return isMarkedDecoded(value) && "retryable" in value;
}

/** A hand-made server-side `ProblemError` payload (`{ code, params, fields }`) as a wire body. */
function serverProblemBody(problem: unknown): unknown {
  if (!isObj(problem) || !Array.isArray(problem["fields"])) return problem;
  return { code: problem["code"], params: problem["params"], fields: problem["fields"] };
}

/**
 * Decode a parsed body, thrown error, `ProblemError` or already decoded problem. A `ProblemError`
 * from `problems.problem()` (in-process: SSR loaders, error boundaries) decodes from the same
 * sanitized document `toBody` sends, rendered without the server's `onInternal` side effects.
 *
 * @param env - Decode environment.
 * @param input - Anything.
 * @param hint - Status and `Retry-After` of the response the body came from.
 * @returns The decoded problem.
 */
export function fromValue(env: DecodeEnv, input: unknown, hint: DecodeHint = {}): AnyProblem {
  if (isDecodedProblem(input)) return input;
  if (input instanceof ProblemError) {
    const render = wireFormOf(input);
    if (render) return fromValue(env, render(true));
    const payload: unknown = input.problem;
    return isDecodedProblem(payload) ? payload : fromValue(env, serverProblemBody(payload));
  }
  const transport = transportCode(input);
  if (transport !== undefined) return transportProblem(env, transport);
  // A body nothing reads: `unknown` with the response's status (`internal.unexpected` for 5xx).
  return decodeNormalized(env, normalize(env, input) ?? {}, hint);
}

/**
 * Seconds from a `Retry-After` header: delta-seconds or an HTTP-date (0 when it is past).
 *
 * @param value - Header value.
 * @param now - Current time in milliseconds.
 * @returns Seconds, or `undefined` when missing or malformed.
 */
export function parseRetryAfter(
  value: string | null,
  now: number = Date.now(),
): number | undefined {
  const text = value?.trim() ?? "";
  let seconds = Number.NaN;
  if (/^\d+$/u.test(text)) seconds = Number(text);
  else if (HTTP_DATE_RE.test(text)) seconds = Math.ceil((Date.parse(text) - now) / 1000);
  return Number.isSafeInteger(seconds) ? Math.max(0, seconds) : undefined;
}

function checkContract(env: DecodeEnv, response: Response): void {
  const server = response.headers.get(CONTRACT_HEADER);
  const client = `${env.registry.name}@${env.registry.version}`;
  if (server !== null && server !== client) env.report({ kind: "contract-skew", server, client });
}

/**
 * Decode a fetch `Response`. An empty or non-JSON error body (4xx/5xx) decodes like a body no
 * adapter reads: `unknown` with the status (`internal.unexpected` for 5xx), retryable by
 * {@link RETRYABLE_STATUSES}; a non-JSON body on another status is `response.invalid`. The
 * `Retry-After` header fills `retryAfterSeconds` when the body has none, and a differing
 * `Typedintl-Contract` header is reported.
 *
 * @param env - Decode environment.
 * @param response - The response.
 * @returns The decoded problem.
 */
export async function parseResponse(env: DecodeEnv, response: Response): Promise<AnyProblem> {
  checkContract(env, response);
  const { status } = response;
  const hint = { status, retryAfterSeconds: parseRetryAfter(response.headers.get("Retry-After")) };
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    return fromValue(env, error, hint);
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // An empty or non-JSON error body decodes like a body no adapter reads.
    if (status < CLIENT_ERROR) return transportProblem(env, "response.invalid", { status });
  }
  return fromValue(env, body, hint);
}
