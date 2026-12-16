import {
  isFn,
  isObj,
  own,
  parseFieldPath,
  PLACEHOLDER_RE,
  primitiveStr,
  str,
  toBracketPath,
  toDotPath,
} from "@typedintl/shared";
import type { RegisteredCatalog, RegisteredLocale, RegisteredSyntax } from "../core/types.js";
import { invokeTranslate } from "./internal.js";
import type {
  CreateErrorResolverOptions,
  ErrorResolver,
  NormalizedError,
  NormalizedFieldError,
  ResolvedError,
  ResolvedFieldError,
} from "./types.js";
import { copyParams, guarded, wireId } from "./utils.js";

/** Splits error codes into segments on `.`, `:`, `/` and `_`. */
const CODE_SEPARATOR_RE = /[.:/_]/u;
/** Matches `validation.failed`, `validation:failed`, `validation_failed`, `validationfailed`. */
const VALIDATION_FAILED_RE = /^validation[.:/_]?failed$/iu;
/** Matches the `.`, `:` and `/` separators that are normalized to `.` in catalog keys. */
const KEY_SEPARATOR_RE = /[.:/]/gu;
/** Same well-known symbol as `core/intl.ts`: the instance's internal `onMissing` reporter. */
const REPORT_MISSING = Symbol.for("typedintl.reportMissing");
/** `formatKey` result for a message that exists but references a param that was not supplied. */
const INCOMPLETE = Symbol("incomplete");

function isNormalizedError(value: unknown): value is NormalizedError {
  return isObj(value);
}

/** True when an adapter produced anything worth resolving (otherwise try the next adapter). */
function hasContent(error: NormalizedError): boolean {
  return (
    error.code !== undefined ||
    error.status !== undefined ||
    error.serverMessage !== undefined ||
    (error.fields?.length ?? 0) > 0
  );
}

/** Accepts both `[{ path, ... }]` and `{ "a.b": "message" | { ... } }` field shapes. */
function toFieldList(fields: unknown): Record<string, unknown>[] {
  if (Array.isArray(fields)) {
    const list: Record<string, unknown>[] = [];
    for (const item of fields) {
      if (isObj(item)) list.push(item);
    }
    return list;
  }
  if (!isObj(fields)) return [];
  const list: Record<string, unknown>[] = [];
  for (const [path, value] of Object.entries(fields)) {
    list.push(isObj(value) ? { ...value, path } : { path, message: value });
  }
  return list;
}

interface CandidateKeyInput {
  readonly code?: string | undefined;
  readonly domain?: string | undefined;
  readonly status?: number | undefined;
}

/** The explicit domain, else the first segment of a multi-segment code ("auth.expired"). */
function resolveDomain(domain: string | undefined, segments: readonly string[]): string {
  if (domain !== undefined && domain.length > 0) return domain;
  return segments.length > 1 ? (segments[0] ?? "") : "";
}

/** Keys derived from the code itself: normalized, `a.b_c` and `a.b.c` forms. */
function codeKeys(code: string | undefined, segments: readonly string[]): string[] {
  const normalized = code === undefined ? "" : code.replaceAll(KEY_SEPARATOR_RE, ".");
  if (segments.length < 2) return [normalized, "", ""];
  return [normalized, `${segments[0]}.${segments.slice(1).join("_")}`, segments.join(".")];
}

/**
 * Builds catalog keys (without namespace prefix) to try, most specific first.
 *
 * Precedence: `domain.code`, `domainRoot.code`, normalized `code`, `a.b_c` form, `a.b.c` form,
 * `domain.default`, `domainRoot.default`, then `http.<status>`. Empty and repeated keys are dropped.
 */
function candidateKeys(input: CandidateKeyInput): string[] {
  return [...new Set(allCandidateKeys(input))].filter((key) => key.length > 0);
}

function allCandidateKeys({ code, domain, status }: CandidateKeyInput): string[] {
  const hasCode = code !== undefined && code.length > 0;
  const hasDomain = domain !== undefined && domain.length > 0;
  const segments = hasCode ? code.split(CODE_SEPARATOR_RE).filter(Boolean) : [];
  const effectiveDomain = resolveDomain(domain, segments);
  const domainRoot = effectiveDomain.split(CODE_SEPARATOR_RE)[0] ?? "";
  const hasDomainRoot = domainRoot.length > 0;

  return [
    hasCode && hasDomain ? `${domain}.${code}` : "",
    hasCode && hasDomainRoot && domainRoot !== domain ? `${domainRoot}.${code}` : "",
    ...codeKeys(code, segments),
    effectiveDomain.length > 0 ? `${effectiveDomain}.default` : "",
    hasDomainRoot && domainRoot !== effectiveDomain ? `${domainRoot}.default` : "",
    status !== undefined && status !== 0 ? `http.${status}` : "",
  ];
}

/**
 * The key a reader expects for a code: the normalized code, under the explicit domain unless the
 * code already starts with it (`AUTH_EXPIRED` -> `AUTH_EXPIRED`, `min` + `validation` -> `validation.min`).
 */
function naturalKey(code: string, domain: string | undefined): string {
  const normalized = code.replaceAll(KEY_SEPARATOR_RE, ".");
  if (domain === undefined || domain.length === 0 || normalized.startsWith(`${domain}.`)) {
    return normalized;
  }
  return `${domain}.${normalized}`;
}

interface ResolveMessageInput {
  readonly params: Record<string, unknown>;
  readonly code?: string | undefined;
  readonly domain?: string | undefined;
  readonly status?: number | undefined;
  readonly serverMessage?: string | undefined;
}

/** Everything the resolver's helpers need, with the instance generics erased. */
interface ResolverEnv extends Pick<
  CreateErrorResolverOptions,
  "adapters" | "allowServerMessage" | "onIssue" | "paramFormatters" | "contextParams"
> {
  readonly intl: object;
  readonly getLocale: () => string;
  readonly translate: unknown;
  /** `intl.has(key)` probes a key without formatting or firing `onMissing`; older instances lack it. */
  readonly hasMethod: unknown;
  /** The instance's internal `onMissing` reporter; absent on instances not built by `createIntl`. */
  readonly reportMissing: unknown;
  readonly keyPrefix: string;
  readonly unknownKey: string;
}

/** Translates `key`, returning `""` when it is missing (probing with `has` when available). */
function translateIfPresent(
  env: ResolverEnv,
  key: string,
  params?: Record<string, unknown>,
): string {
  const { hasMethod, intl, translate } = env;
  if (isFn(hasMethod)) {
    return hasMethod.call(intl, key) === true ? invokeTranslate(translate, key, params) : "";
  }
  // Without `has`, a plain `t` signals a missing key with "" or by echoing the key back.
  const text = invokeTranslate(translate, key, params);
  return text === key ? "" : text;
}

/** The first `{placeholder}` of `text` that names no supplied param, if any. */
function missingParam(text: string, params: Record<string, unknown>): string | undefined {
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    const paramName = match[1];
    if (paramName !== undefined && own(params, paramName) == null) return paramName;
  }
  return undefined;
}

/** Matches the braces a param value could add to a formatted message. */
const BRACE_RE = /[{}]/gu;

/** `params` with braces removed from string values, so they cannot look like placeholders. */
function withoutBraces(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(params)) {
    out[name] = typeof value === "string" ? value.replaceAll(BRACE_RE, "") : value;
  }
  return out;
}

/**
 * Translates `key`; `undefined` when missing, `INCOMPLETE` when a `{placeholder}` of the message
 * itself has no param. A placeholder-looking `{name}` that comes from a param value does not count:
 * it is checked against a render whose param values have no braces.
 */
function formatKey(
  env: ResolverEnv,
  key: string,
  params: Record<string, unknown>,
  code?: string,
): string | typeof INCOMPLETE | undefined {
  const text = translateIfPresent(env, key, params);
  if (text.length === 0) return undefined;
  if (missingParam(text, params) === undefined) return text;
  const template = translateIfPresent(env, key, withoutBraces(params));
  const paramName = missingParam(template, params);
  if (paramName === undefined) return text;
  env.onIssue?.({ kind: "missing-param", key, param: paramName, code });
  return INCOMPLETE;
}

/** Outcome of one candidate: `text` is `undefined` when the key exists but params are missing. */
interface CandidateHit {
  readonly key: string;
  readonly text: string | undefined;
}

/** Tries `key`, then its lower-cased form; `undefined` when neither exists. */
function formatCandidate(
  env: ResolverEnv,
  key: string,
  params: Record<string, unknown>,
  code: string | undefined,
): CandidateHit | undefined {
  const exact = formatKey(env, key, params, code);
  const lowerKey = key.toLowerCase();
  if (exact === INCOMPLETE) return { key, text: undefined };
  if (exact !== undefined) return { key, text: exact };
  if (lowerKey === key) return undefined;
  const lower = formatKey(env, lowerKey, params, code);
  if (lower === undefined) return undefined;
  return { key: lowerKey, text: lower === INCOMPLETE ? undefined : lower };
}

/**
 * Fires the instance's `onMissing` once when no candidate matched: for the first key that exists
 * but lacked params (`reason: "missing-params"`), else for the code's natural key. Candidates are
 * probed with `has()`, which never reports misses, so without this a missing error translation
 * would be invisible to `onMissing` / `createTestIntl`.
 */
function reportMissingCandidate(
  env: ResolverEnv,
  natural: string,
  probed: readonly string[],
  incomplete?: string,
): void {
  const { hasMethod, intl, translate, reportMissing } = env;
  if (incomplete !== undefined) {
    if (isFn(reportMissing)) reportMissing(incomplete, { reason: "missing-params" });
    return;
  }
  // Without `has`, every candidate already went through `t()` (and its `onMissing`).
  if (!isFn(hasMethod)) return;
  // A natural key that was a candidate is known to be missing: no need to probe it again.
  if (!probed.includes(natural) && hasMethod.call(intl, natural) === true) return;
  invokeTranslate(translate, natural);
}

/** First translatable candidate as `[message, key]`; reports through `onMissing` when none is. */
function resolveCandidates(
  env: ResolverEnv,
  { params, code, domain, status }: ResolveMessageInput,
): readonly [string, string] | undefined {
  let incomplete: string | undefined;
  const probed = candidateKeys({ code, domain, status }).map((key) => env.keyPrefix + key);
  for (const candidate of probed) {
    const hit = formatCandidate(env, candidate, params, code);
    if (hit?.text !== undefined) return [hit.text, hit.key];
    incomplete ??= hit?.key;
  }
  if (code !== undefined && code.length > 0) {
    reportMissingCandidate(env, env.keyPrefix + naturalKey(code, domain), probed, incomplete);
  }
  return undefined;
}

/** Returns `[message, key]` for the first translatable candidate, else the server message or `unknown`. */
function resolveMessage(env: ResolverEnv, input: ResolveMessageInput): readonly [string, string] {
  const hit = resolveCandidates(env, input);
  if (hit !== undefined) return hit;
  const { params, code, serverMessage } = input;
  if (env.allowServerMessage === true && serverMessage !== undefined && serverMessage.length > 0) {
    return [serverMessage, ""];
  }
  const unknownText = formatKey(env, env.unknownKey, params, code);
  const fallback = typeof unknownText === "string" ? unknownText : "";
  if (code !== undefined && code.length > 0) {
    env.onIssue?.({ kind: "missing-translation", code, fallbackKey: env.unknownKey });
  }
  return [fallback, fallback.length > 0 ? env.unknownKey : ""];
}

function normalizeError(env: ResolverEnv, raw: unknown): NormalizedError {
  for (const adapter of env.adapters) {
    try {
      const parse: unknown = adapter.parse;
      if (!isFn(parse)) continue;
      const parsed = parse(raw);
      if (isNormalizedError(parsed) && hasContent(parsed)) return parsed;
    } catch {
      // A throwing adapter must never break resolution; fall through to the next one.
      continue;
    }
  }
  if (isObj(raw) && typeof raw["message"] === "string") {
    return { serverMessage: raw["message"] };
  }
  return {};
}

/** Merges wire params, extra params and `contextParams`, then applies `paramFormatters`. */
function buildParams(
  env: ResolverEnv,
  wireParams: Record<string, unknown> | undefined,
  error: NormalizedError,
  extraParams?: Record<string, unknown>,
): Record<string, unknown> {
  const { contextParams, paramFormatters } = env;
  const params: Record<string, unknown> = {
    ...copyParams(wireParams),
    ...extraParams,
    ...(typeof contextParams === "function" ? contextParams(error) : contextParams),
  };
  if (paramFormatters) {
    const locale = env.getLocale();
    for (const [name, formatter] of Object.entries(paramFormatters)) {
      if (Object.hasOwn(params, name)) {
        params[name] = formatter(params[name], locale, params);
      }
    }
  }
  return params;
}

function mapFieldError(
  env: ResolverEnv,
  error: NormalizedError,
  field: Record<string, unknown>,
): ResolvedFieldError {
  const path = parseFieldPath(field["path"]);
  const labelKey = `fields.${path.filter((segment) => typeof segment === "string").join(".")}`;
  const rawLabel = translateIfPresent(env, labelKey);
  const label = rawLabel.length > 0 ? rawLabel : undefined;
  const code = str(field["code"]);
  const rawParams = isObj(field["params"]) ? field["params"] : undefined;
  const [message, key] = resolveMessage(env, {
    params: buildParams(
      env,
      rawParams,
      error,
      label === undefined ? undefined : { field: label, label },
    ),
    code,
    domain: "validation",
    status: 0,
    serverMessage: primitiveStr(field["message"]),
  });
  return {
    path,
    dotPath: toDotPath(path),
    bracketPath: toBracketPath(path),
    label,
    code,
    message,
    key,
  };
}

function mapFieldErrors(env: ResolverEnv, error: NormalizedError): ResolvedFieldError[] {
  const rawFields: readonly NormalizedFieldError[] | undefined = error.fields;
  return toFieldList(rawFields).map((field) => mapFieldError(env, error, field));
}

function resolveError(env: ResolverEnv, raw: unknown): ResolvedError {
  const error = normalizeError(env, raw);
  const [message, key] = resolveMessage(env, {
    params: buildParams(env, error.params, error),
    code: error.code,
    domain: error.domain,
    status: error.status,
    serverMessage: error.serverMessage,
  });
  return {
    message,
    code: error.code ?? "unknown",
    key,
    status: error.status,
    requestId: wireId(error.requestId),
    supportId: wireId(error.supportId),
    fields: mapFieldErrors(env, error),
  };
}

/**
 * Create a pure, non-throwing error resolver over a typedintl instance and wire adapters.
 *
 * Adapters are tried in order; the first one that returns a non-empty normalized error wins.
 * The resolver never throws: unknown shapes resolve to `{ code: "unknown", message: "" }` or
 * `<namespace>.unknown` when that key is translated.
 *
 * The wire picks the catalog key: any code the response names is looked up under `namespace`
 * (`errors.` by default), with the response's params. Use it only with APIs you trust. For
 * untrusted APIs prefer `createErrorClient`, which renders only the codes of an error registry and
 * decodes their params by type.
 *
 * @param options - Instance, adapters and optional resolution tweaks.
 * @returns An {@link ErrorResolver} with `resolve`, `resolveFields` and `toToastError`.
 * @example
 * ```ts
 * const resolver = createErrorResolver({
 *   intl,
 *   adapters: [rfc9457Adapter, structuredCodeAdapter],
 * });
 * const { message, code } = resolver.resolve(await response.json());
 * ```
 */
export function createErrorResolver<
  TCatalog = RegisteredCatalog<Record<string, unknown>>,
  TLocale extends string = RegisteredLocale,
  TSyntaxId extends string = RegisteredSyntax,
>(options: CreateErrorResolverOptions<TCatalog, TLocale, TSyntaxId>): ErrorResolver {
  const { intl, namespace = "errors" } = options;
  const keyPrefix = namespace.length > 0 ? `${namespace}.` : "";
  const env: ResolverEnv = {
    intl,
    getLocale: intl.getLocale,
    translate: intl.t,
    hasMethod: Reflect.get(intl, "has"),
    reportMissing: Reflect.get(intl, REPORT_MISSING),
    keyPrefix,
    unknownKey: `${keyPrefix}unknown`,
    adapters: options.adapters,
    allowServerMessage: options.allowServerMessage,
    // A throwing `onIssue` is ignored: the resolver never throws.
    onIssue: guarded(options.onIssue),
    paramFormatters: options.paramFormatters,
    contextParams: options.contextParams,
  };
  const resolve = (raw: unknown): ResolvedError => resolveError(env, raw);

  return {
    resolve,
    resolveFields: (raw) => mapFieldErrors(env, normalizeError(env, raw)),
    toToastError(raw) {
      const { fields, ...resolved } = resolve(raw);
      const firstField = VALIDATION_FAILED_RE.test(resolved.code) ? fields[0] : undefined;
      return firstField
        ? {
            ...resolved,
            message: firstField.message,
            code: firstField.code ?? resolved.code,
            key: firstField.key.length > 0 ? firstField.key : resolved.key,
            field: firstField,
          }
        : resolved;
    },
  };
}
