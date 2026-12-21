import { isObj, parseFieldPath, toDotPath } from "@typedintl/shared";
import { generateRef } from "./internal.js";
import {
  ProblemError,
  type ProblemDocument,
  type ServerFieldProblem,
  type ServerProblem,
  type WireFieldError,
} from "./problem-error.js";
import {
  decodeParams,
  encodeParams,
  enumSets,
  undeclaredParams,
  wireParams,
  type EnumSets,
} from "./registry/decode.js";
import { INTERNAL_UNEXPECTED, UNEXPECTED_TITLE } from "./registry/transport.js";
import type {
  CodeDef,
  CodeOf,
  ErrorRegistry,
  FieldCodeOf,
  HasRequiredParams,
  ParamDefsOf,
  ParamsInputOf,
  ServerCodeOf,
} from "./registry/types.js";
import { checkDefined } from "./registry/validate.js";
import { setWireForm } from "./trust.js";
import type { FieldPath } from "./types.js";
import { mapIssueToCode } from "./zod-codes.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

/** Field codes a server may send (origin `server` or `both`). */
type ServerFieldCodeOf<TRegistry extends ErrorRegistry> = FieldCodeOf<TRegistry> &
  ServerCodeOf<TRegistry>;

/** Field problems of the server field codes of `TRegistry`, as `problems.field()` creates them. */
export type FieldProblemOf<TRegistry extends ErrorRegistry> =
  string extends CodeOf<TRegistry>
    ? ServerFieldProblem
    : {
        [TCode in ServerFieldCodeOf<TRegistry>]: ServerFieldProblem<
          TCode,
          ParamsInputOf<TRegistry, TCode>
        >;
      }[ServerFieldCodeOf<TRegistry>];

/**
 * Problems of `TRegistry`, as `problems.problem()` creates them (a union narrowed by `code`).
 * Client-origin codes are left out: a server never sends them.
 */
export type ServerProblemOf<TRegistry extends ErrorRegistry> =
  string extends CodeOf<TRegistry>
    ? ServerProblem
    : {
        [TCode in ServerCodeOf<TRegistry>]: ServerProblem<TCode, ParamsInputOf<TRegistry, TCode>>;
      }[ServerCodeOf<TRegistry>];

/** Extra data for `problems.problem()`. */
export interface ProblemOptions<TRegistry extends ErrorRegistry = ErrorRegistry> {
  /** Server text; only sent when non-empty, the code has `safeDetails` and the status is below 500. */
  readonly detail?: string | undefined;
  /** Seconds before a retry may succeed: a non-negative integer (other values are dropped). */
  readonly retryAfter?: number | undefined;
  /** Underlying error; logged through `onInternal`, never sent. */
  readonly cause?: unknown;
  /** Field-level errors, from `problems.field()`. */
  readonly fields?: readonly FieldProblemOf<TRegistry>[] | undefined;
}

/** Params of a code that declares none: nothing, or an empty object. */
export type NoParams = Readonly<Record<string, never>>;

/** Params argument of code `TCode`: `NoParams` without declared params, else its input params. */
type ParamsArg<TRegistry extends ErrorRegistry, TCode extends CodeOf<TRegistry>> = [
  keyof ParamDefsOf<TRegistry, TCode>,
] extends [never]
  ? NoParams
  : ParamsInputOf<TRegistry, TCode>;

/** Rest args of `problem()`: params are required iff the code has required params. */
export type ProblemArgs<TRegistry extends ErrorRegistry, TCode extends CodeOf<TRegistry>> =
  HasRequiredParams<TRegistry, TCode> extends true
    ? [params: ParamsInputOf<TRegistry, TCode>, options?: ProblemOptions<TRegistry>]
    : [params?: ParamsArg<TRegistry, TCode> | undefined, options?: ProblemOptions<TRegistry>];

/** Rest args of `field()`. */
export type FieldArgs<TRegistry extends ErrorRegistry, TCode extends CodeOf<TRegistry>> =
  HasRequiredParams<TRegistry, TCode> extends true
    ? [params: ParamsInputOf<TRegistry, TCode>]
    : [params?: ParamsArg<TRegistry, TCode> | undefined];

/** Structural Standard Schema / Zod / Valibot issue accepted by `problems.validation()`. */
export interface SchemaIssueLike {
  /** Library message. */
  readonly message?: string | undefined;
  /** Path to the offending value. */
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

/** Status, headers and body for a problem response. */
export interface ProblemBody {
  /** HTTP status. */
  readonly status: number;
  /** `Content-Type: application/problem+json`, plus `Retry-After`, `Typedintl-Contract` and `Content-Language` when relevant. */
  readonly headers: Headers;
  /** The wire document. */
  readonly body: ProblemDocument;
}

/** Per-response context for `toBody()` / `toResponse()`. */
export interface ProblemContext {
  /**
   * Request locale, passed to `localize` and sent as `Content-Language` when localized (only a
   * well-formed language tag is sent).
   */
  readonly locale?: string | undefined;
}

/** Localized `title` / `detail` of a problem response. */
export interface LocalizedProblemText {
  /** Localized title. */
  readonly title?: string | undefined;
  /** Localized detail. */
  readonly detail?: string | undefined;
}

/**
 * An i18n object from `defineI18n({ errors: bindErrors(registry) })`: problems are localized
 * through `forLocale(locale).errors` in the request locale (else the default locale), from the
 * catalog's `errors.<code>.title` and `errors.<code>.message`.
 */
export interface ProblemLocalizer<TRegistry extends ErrorRegistry> {
  /** Locale used when the request locale is missing or unsupported. */
  readonly defaultLocale: string;
  /**
   * Supported-locale guard.
   *
   * @param value - Request locale.
   * @returns Whether it is supported.
   */
  isLocale(this: void, value: unknown): value is string;
  /**
   * The instance pinned to `locale`, with its error client.
   *
   * @param locale - A supported locale.
   * @returns The pinned instance.
   */
  forLocale(
    this: void,
    locale: string,
  ): {
    readonly errors: {
      readonly registry: TRegistry;
      from(input: unknown): unknown;
      present(problem: unknown): { readonly title?: string | undefined; readonly message: string };
    };
  };
}

/** Options for {@link createProblems}. */
export interface CreateProblemsOptions<TRegistry extends ErrorRegistry> {
  /** Problem `type` prefix. @default registry.typeBase ?? "urn:typedintl:" */
  readonly typeBase?: string | undefined;
  /** Current request id (e.g. from `AsyncLocalStorage`). */
  readonly requestId?: (() => string | undefined) | undefined;
  /**
   * Opt-in server localization for clients that do not use typedintl: fills `title` and `detail`.
   * Pass the i18n object of `defineI18n({ errors: bindErrors(registry) })` to render them from
   * the catalog in the request locale, or a function.
   *
   * @param code - Registry code.
   * @param params - Wire params.
   * @param locale - Request locale from the context, if any.
   */
  readonly localize?:
    | ProblemLocalizer<TRegistry>
    | ((
        code: CodeOf<TRegistry>,
        params: Readonly<Record<string, unknown>>,
        locale: string | undefined,
      ) => LocalizedProblemText | undefined)
    | undefined;
  /**
   * Called once for every 5xx response with its cause: `internal.unexpected` (unknown errors,
   * params that do not match their declared types, bodies that cannot be serialized) and
   * registered 5xx problems (the `ProblemError`); in development, also with a `TypeError` naming
   * undeclared params that were dropped (`requestId` is `""` when none is known). A throwing
   * `onInternal` is ignored.
   */
  readonly onInternal?: ((error: unknown, requestId: string) => void) | undefined;
  /** Send `Typedintl-Contract: <name>@<version>`. @default true */
  readonly contractHeader?: boolean | undefined;
  /**
   * Validate params against their declared types in `toBody`; a mismatch (a negative `bytes`, a
   * fractional `amountMinor`, `NaN`, a `bigint`, an enum value the registry does not declare)
   * becomes `internal.unexpected`. When off, such a value is dropped from the body. @default true
   */
  readonly validateParams?: boolean | undefined;
  /**
   * Prefix of the problem `instance`, followed by the request id (percent-encoded like
   * `encodeURIComponent`), e.g. `"urn:acme:request:"`. The generated Go (`InstancePrefix`) and
   * Python (`instance_prefix`) runtimes take the same option.
   * An empty string is the default, as in Go and Python.
   * @default "urn:typedintl:<contract name, percent-encoded>:request:"
   */
  readonly instancePrefix?: string | undefined;
  /**
   * Always send `params` (`{}` when empty), `errors` (`[]`) and `retryAfter` (`null` when
   * unknown), and `params` on every `errors[]` entry, for a profile whose clients read them
   * without a presence check. Go: `EmptyMembers`; Python: `empty_members`. @default false
   */
  readonly emptyMembers?: boolean | undefined;
  /**
   * `Content-Type` of problem responses, e.g. `"application/problem+json; charset=utf-8"`. Go:
   * `ContentType`; Python: `content_type`. An empty string is the default.
   * @default "application/problem+json"
   */
  readonly contentType?: string | undefined;
  /**
   * Extension members of a problem document (RFC 9457 section 3.2), e.g. a legacy error number.
   * They follow the standard members in key order. A key that names a standard member (`type`,
   * `title`, `status`, `instance`, `code`, `params`, `errors`, `requestId`, `retryable`,
   * `retryAfter`, `detail`), or that is not 3+ ASCII letters, digits and underscores starting
   * with a letter (the form RFC 9457 recommends), is never sent, so an extension cannot change
   * the profile. Values must be JSON values: `null`, booleans, strings, finite numbers, arrays
   * and plain objects (a property set to `undefined` is left out; nested keys are sent in
   * code-unit order, as Go sends map keys). Called for `internal.unexpected` too (with that code);
   * a throwing function or a value that is not JSON (`NaN`, a `Date`, a function, a class
   * instance) makes the response `internal.unexpected` without extensions, as in Go and Python.
   * On a 5xx the function sees the whole problem, `detail` and `cause` included, which the body
   * withholds: do not copy them into a member. Go: `Members`; Python: `members`.
   */
  readonly members?:
    | ((problem: ServerProblem) => Readonly<Record<string, unknown>> | undefined)
    | undefined;
  /**
   * Extension members of each `errors[]` entry, after `field`, `code` and `params` (which they
   * never replace), in key order. Go: `FieldMembers`; Python: `field_members`.
   */
  readonly fieldMembers?:
    | ((field: ServerFieldProblem) => Readonly<Record<string, unknown>> | undefined)
    | undefined;
}

/**
 * `problems.validation()`: `validation.failed` carrying `errors[]`, from schema issues (mapped
 * through the shared Zod table) or explicit field problems.
 *
 * @param input - Standard Schema issues or field problems.
 * @param options - Extra problem options.
 * @returns A `ProblemError` to throw.
 */
export type ValidationFn<TRegistry extends ErrorRegistry> = (
  input: readonly SchemaIssueLike[] | readonly FieldProblemOf<TRegistry>[],
  options?: Omit<ProblemOptions<TRegistry>, "fields">,
) => ProblemError<ServerProblem<"validation.failed">>;

/**
 * Type of `problems.validation`: {@link ValidationFn} when the registry has a server code
 * `validation.failed` (the `validationCodes` preset), else `never`, so calling it does not
 * type-check (it could only ever answer 500 `internal.unexpected`).
 */
export type ValidationOf<TRegistry extends ErrorRegistry> =
  "validation.failed" extends ServerCodeOf<TRegistry> ? ValidationFn<TRegistry> : never;

/** Server-side problem factory bound to a registry. */
export interface Problems<TRegistry extends ErrorRegistry> {
  /** The registry. */
  readonly registry: TRegistry;
  /**
   * Create a throwable problem. The params argument is required iff the code has required params.
   * Client-origin codes are not accepted (rendered, they become `internal.unexpected`).
   *
   * @param code - Registry code whose origin is `server` or `both`.
   * @param args - Params, then options (`detail`, `retryAfter`, `cause`, `fields`). Only declared
   *   params are sent; codes without params take none.
   * @returns A `ProblemError` to throw.
   */
  problem<TCode extends ServerCodeOf<TRegistry>>(
    code: TCode,
    ...args: ProblemArgs<TRegistry, TCode>
  ): ProblemError<ServerProblem<TCode, ParamsInputOf<TRegistry, TCode>>>;
  /**
   * Create a field-level error for `errors[]`.
   *
   * @param path - Client path as a dot path or segments.
   * @param code - A code whose surface is `"field"` and whose origin is `server` or `both`.
   * @param args - Params.
   * @returns The field problem.
   */
  field<TCode extends ServerFieldCodeOf<TRegistry>>(
    path: string | FieldPath,
    code: TCode,
    ...args: FieldArgs<TRegistry, TCode>
  ): ServerFieldProblem<TCode, ParamsInputOf<TRegistry, TCode>>;
  /**
   * `validation.failed` carrying `errors[]`, from schema issues (mapped through the shared Zod
   * table) or explicit field problems. Requires the `validationCodes` preset: on a registry
   * without `validation.failed` its type is `never` (not callable).
   */
  readonly validation: ValidationOf<TRegistry>;
  /**
   * Turn anything thrown into a problem response. Never throws: unknown errors, problems of
   * another registry and problems that cannot be encoded become `internal.unexpected` without
   * leaking their message.
   *
   * @param error - What was thrown.
   * @param context - Request locale.
   * @returns Status, headers and body.
   */
  toBody(error: unknown, context?: ProblemContext): ProblemBody;
  /**
   * Web-standard `Response` for Hono, Next route handlers, Workers and Bun. Never throws.
   *
   * @param error - What was thrown.
   * @param context - Request locale.
   * @returns The response.
   */
  toResponse(error: unknown, context?: ProblemContext): Response;
  /**
   * `true` for problems created by this factory (or any problem with a code of this registry).
   *
   * @param error - Anything.
   * @returns Whether `error` is a problem of this registry.
   */
  isProblem(error: unknown): error is ProblemError<ServerProblemOf<TRegistry>>;
}

const PROBLEM_JSON = "application/problem+json";
const SERVER_ERROR = 500;
const MIN_RESPONSE_STATUS = 200;
const MAX_RESPONSE_STATUS = 599;
/** Printable ASCII without spaces: safe as a header value. */
const HEADER_VALUE_RE = /^[!-~]+$/u;
/** A well-formed language tag (RFC 5646 shape), safe for `Content-Language`. */
const LANGUAGE_TAG_RE = /^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/u;

function isServerProblem(value: unknown): value is ServerProblem {
  return isObj(value) && typeof value["code"] === "string" && Array.isArray(value["fields"]);
}

function isFieldProblem(value: unknown): value is ServerFieldProblem {
  return isObj(value) && typeof value["field"] === "string" && typeof value["code"] === "string";
}

function isSchemaIssue(value: unknown): value is SchemaIssueLike {
  return isObj(value) && !isFieldProblem(value);
}

interface Env {
  readonly registry: ErrorRegistry;
  /** `registry.codes`, read once. */
  readonly codes: ErrorRegistry["codes"];
  /** Declared values of each enum: a param value outside them is invalid. */
  readonly enums: EnumSets;
  readonly options: CreateProblemsOptions<ErrorRegistry>;
  readonly typeBase: string;
  readonly validate: boolean;
  /** `Typedintl-Contract` value; `undefined` when disabled or not header-safe. */
  readonly contract: string | undefined;
  /** Prefix of `instance`. */
  readonly instancePrefix: string;
}

function codeDef(env: Env, code: string): CodeDef | undefined {
  return Object.hasOwn(env.codes, code) ? env.codes[code] : undefined;
}

/** Calls `onInternal`; a throwing logger never breaks the response. */
function notify(env: Env, cause: unknown, requestId: string): void {
  try {
    env.options.onInternal?.(cause, requestId);
  } catch {
    // Logging is best effort.
  }
}

/** The problem itself and its field problems, each with the field it belongs to. */
function entriesOf(problem: ServerProblem): readonly ServerFieldProblem[] {
  return [{ field: "", code: problem.code, params: problem.params }, ...problem.fields];
}

/** Names of invalid params of the problem and its fields, or `undefined` when all are valid. */
function findInvalidParams(env: Env, problem: ServerProblem): string | undefined {
  for (const entry of entriesOf(problem)) {
    const def = codeDef(env, entry.code);
    if (!def) return `unknown code ${entry.code}`;
    const { invalid } = decodeParams(def, wireParams(def, entry.params), env.enums);
    if (invalid.length > 0) return `${entry.code}: ${invalid.join(", ")}`;
  }
  return undefined;
}

/** Tells `onInternal` which undeclared params were dropped (development only). */
function reportUndeclared(env: Env, problem: ServerProblem, requestId: string | undefined): void {
  const dropped = entriesOf(problem).flatMap((entry) =>
    undeclaredParams(codeDef(env, entry.code) ?? {}, entry.params).map(
      (name) => `${entry.code}: ${name}`,
    ),
  );
  if (dropped.length === 0) return;
  const message = `[typedintl] Undeclared params were not sent (${dropped.join(", ")})`;
  notify(env, new TypeError(message), requestId ?? "");
}

/** Standard members of a problem document: extension members never replace them. */
const PROBLEM_MEMBERS: ReadonlySet<string> = new Set([
  "type",
  "title",
  "status",
  "instance",
  "code",
  "params",
  "errors",
  "requestId",
  "retryable",
  "retryAfter",
  "detail",
]);
/** Standard members of an `errors[]` entry. */
const FIELD_MEMBERS: ReadonlySet<string> = new Set(["field", "code", "params"]);
/** The form RFC 9457 section 3.2 recommends for extension member names. */
const MEMBER_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{2,}$/u;

/** A failed `members` / `fieldMembers` call: the response is `internal.unexpected`. */
class MembersError extends Error {
  override readonly name = "MembersError";
}

/** Whether `value` is a plain object (an object literal, or one without a prototype). */
function isPlainObject(value: object): value is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * A JSON copy of an extension member value: `null`, booleans, strings, finite numbers, arrays and
 * plain objects (keys in code-unit order, `undefined` properties left out). Anything else throws,
 * as Go's encoder and Python's runtime refuse it.
 */
function memberValue(value: unknown, path: string, depth = 0): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  // Deeper than any JSON a member needs; also stops at a cycle.
  if (typeof value === "object" && depth < MAX_MEMBER_DEPTH) {
    if (Array.isArray(value)) {
      return value.map((item: unknown, index) => memberValue(item, `${path}.${index}`, depth + 1));
    }
    if (isPlainObject(value)) {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value).toSorted()) {
        const item = value[key];
        if (item !== undefined) out[key] = memberValue(item, `${path}.${key}`, depth + 1);
      }
      return out;
    }
  }
  const shown = typeof value === "number" ? String(value) : typeof value;
  throw new TypeError(`${path}: ${shown} is not a JSON value`);
}

const MAX_MEMBER_DEPTH = 64;

/**
 * The extension members a hook returns that do not name a standard one and have a recommended
 * name, in key order, as JSON copies. Such names are never integer-like, so they keep this order
 * in the JSON. A hook that throws or returns a value that is not JSON throws a MembersError.
 */
function callMembers<TArg>(
  hook: ((arg: TArg) => Readonly<Record<string, unknown>> | undefined) | undefined,
  arg: TArg,
  standard: ReadonlySet<string>,
): Record<string, unknown> {
  const extensions: Record<string, unknown> = {};
  if (hook === undefined) return extensions;
  try {
    const members = hook(arg);
    if (!isObj(members)) return extensions;
    for (const key of Object.keys(members).toSorted()) {
      const value = members[key];
      if (!standard.has(key) && MEMBER_NAME_RE.test(key) && value !== undefined) {
        extensions[key] = memberValue(value, key);
      }
    }
  } catch (error) {
    throw new MembersError("[typedintl] Extension members failed", { cause: error });
  }
  return extensions;
}

function wireFields(
  env: Env,
  fields: readonly ServerFieldProblem[],
  extend: boolean,
): WireFieldError[] {
  const { emptyMembers, fieldMembers } = env.options;
  return fields.map((field) => {
    const params = encodeParams(codeDef(env, field.code) ?? {}, field.params, env.enums);
    const entry =
      emptyMembers === true || Object.keys(params).length > 0
        ? { field: field.field, code: field.code, params }
        : { field: field.field, code: field.code };
    return extend ? Object.assign(entry, callMembers(fieldMembers, field, FIELD_MEMBERS)) : entry;
  });
}

interface Resolved {
  readonly problem: ServerProblem;
  readonly def: CodeDef;
  readonly requestId: string | undefined;
  /** What `onInternal` gets once the response is built: the cause of a 5xx. */
  readonly cause?: unknown;
  /** Whether this is `internal.unexpected` standing in for the error. */
  readonly internal?: boolean | undefined;
}

function internalProblem(env: Env, cause: unknown, requestId: string | undefined): Resolved {
  const def = codeDef(env, INTERNAL_UNEXPECTED) ?? { status: SERVER_ERROR };
  return {
    problem: { code: INTERNAL_UNEXPECTED, params: {}, fields: [] },
    def,
    requestId: requestId ?? generateRef("req"),
    cause,
    internal: true,
  };
}

/** Picks the problem to send: valid problems as is, anything else as `internal.unexpected`. */
function resolveProblem(env: Env, error: unknown): Resolved {
  const requestId = env.options.requestId?.();
  const candidate: unknown = error instanceof ProblemError ? error.problem : undefined;
  const def = isServerProblem(candidate) ? codeDef(env, candidate.code) : undefined;
  // Client-origin codes (a server never sends those) become internal.unexpected.
  if (!isServerProblem(candidate) || def?.origin === "client") {
    return internalProblem(env, error, requestId);
  }
  // So do `visibility: "internal"` codes, on the problem or a field: the public projection strips
  // them, so neither the code nor its developer title may reach the wire. `onInternal` gets them.
  if (entriesOf(candidate).some((entry) => codeDef(env, entry.code)?.visibility === "internal")) {
    return internalProblem(env, error, requestId);
  }
  // Unknown codes (e.g. validation.failed without the validationCodes preset) are always
  // reported, by name; params only when validateParams is on.
  const invalid = env.validate || !def ? findInvalidParams(env, candidate) : undefined;
  if (invalid !== undefined || !def) {
    const cause = new TypeError(`[typedintl] Invalid problem params (${invalid})`, {
      cause: error,
    });
    return internalProblem(env, cause, requestId);
  }
  return sendable(env, error, { problem: candidate, def, requestId });
}

/** A valid problem: 5xx get a request id (generated when none is known) and reach `onInternal`. */
function sendable(env: Env, error: unknown, resolved: Resolved): Resolved {
  const isServerError = (resolved.def.status ?? SERVER_ERROR) >= SERVER_ERROR;
  const requestId = isServerError ? (resolved.requestId ?? generateRef("req")) : resolved.requestId;
  // Inlined (not a helper call) so production builds drop the report.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  ) {
    reportUndeclared(env, resolved.problem, requestId);
  }
  return isServerError ? { ...resolved, requestId, cause: error } : { ...resolved, requestId };
}

/**
 * Problem `instance`: `urn:typedintl:<contract>:request:<requestId>`, both parts encoded with
 * `encodeURIComponent` (every UTF-8 byte outside `A-Za-z0-9-_.!~*'()` as uppercase `%XX`, as the
 * generated Go and Python runtimes do), so it is a valid URN (RFC 8141) whatever they contain.
 * Lone surrogates become U+FFFD instead of throwing.
 */
function instanceUri(env: Env, requestId: string): string {
  return env.instancePrefix + encodeURIComponent(requestId.toWellFormed());
}

/** `undefined` for an empty string: empty titles and details count as unset. */
const textOf = (value: string | undefined): string | undefined =>
  value === "" ? undefined : value;

/** `retryAfter` when it is a non-negative safe integer, else `undefined`. */
const retryAfterOf = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : undefined;

/** `title` and `detail` of a document: localized text first, `detail` only when it is safe. */
function documentText(
  resolved: Resolved,
  status: number,
  localized: LocalizedProblemText | undefined,
): { readonly title: string; readonly detail: string | undefined } {
  const { problem, def } = resolved;
  const safeDetail = def.safeDetails === true && status < SERVER_ERROR ? problem.detail : undefined;
  return {
    title: textOf(localized?.title) ?? textOf(def.title) ?? problem.code,
    detail: textOf(localized?.detail) ?? textOf(safeDetail),
  };
}

function buildDocument(
  env: Env,
  resolved: Resolved,
  localized: LocalizedProblemText | undefined,
  extend = true,
): ProblemDocument {
  const { problem, def, requestId } = resolved;
  const { emptyMembers, members } = env.options;
  const always = emptyMembers === true;
  const status = def.status ?? SERVER_ERROR;
  const params = encodeParams(def, problem.params, env.enums);
  const { title, detail } = documentText(resolved, status, localized);
  const retryAfter = retryAfterOf(problem.retryAfter) ?? (always ? null : undefined);
  const body: ProblemDocument = {
    type: env.typeBase + problem.code,
    title,
    status,
    ...(requestId === undefined ? {} : { instance: instanceUri(env, requestId) }),
    code: problem.code,
    ...(always || Object.keys(params).length > 0 ? { params } : {}),
    ...(always || problem.fields.length > 0
      ? { errors: wireFields(env, problem.fields, extend) }
      : {}),
    ...(requestId === undefined ? {} : { requestId }),
    retryable: def.retryable === true,
    ...(retryAfter === undefined ? {} : { retryAfter }),
    ...(detail === undefined ? {} : { detail }),
  };
  return extend ? Object.assign(body, callMembers(members, problem, PROBLEM_MEMBERS)) : body;
}

/** Localized text and its language, through a `localize` function or an i18n object. */
function localizeProblem(
  env: Env,
  resolved: Resolved,
  locale: string | undefined,
): { readonly text?: LocalizedProblemText | undefined; readonly language?: string | undefined } {
  const { localize } = env.options;
  if (localize === undefined) return {};
  if (typeof localize === "function") {
    const params = encodeParams(resolved.def, resolved.problem.params, env.enums);
    const text = localize(resolved.problem.code, params, locale);
    return { text, language: text === undefined ? undefined : locale };
  }
  const language = localize.isLocale(locale) ? locale : localize.defaultLocale;
  const client = localize.forLocale(language).errors;
  const shown = client.present(client.from(buildDocument(env, resolved, undefined, false)));
  return { text: { title: shown.title, detail: shown.message }, language };
}

/** A problem response with its serialized body. */
interface Rendered extends ProblemBody {
  /** `JSON.stringify(body)`. */
  readonly json: string;
}

function baseHeaders(env: Env): Headers {
  const headers = new Headers({ "Content-Type": textOf(env.options.contentType) ?? PROBLEM_JSON });
  if (env.contract !== undefined) headers.set("Typedintl-Contract", env.contract);
  return headers;
}

/**
 * The document of a resolved problem, and what `onInternal` gets for it. A failing extension
 * hook makes it `internal.unexpected` without extensions (logged with the hook's error), and so
 * does one failing for `internal.unexpected` itself (logged with the original cause), as the
 * generated Go and Python runtimes do: one call, with the request id the body carries.
 */
function resolvedDocument(
  env: Env,
  resolved: Resolved,
  locale: string | undefined,
): { readonly body: ProblemDocument; readonly language?: string | undefined; cause: unknown } {
  const { text, language } = localizeProblem(env, resolved, locale);
  try {
    return { body: buildDocument(env, resolved, text), language, cause: resolved.cause };
  } catch (error) {
    if (!(error instanceof MembersError)) throw error;
    const internal = resolved.internal === true ? resolved : internalProblem(env, error, undefined);
    const fallback = { ...internal, requestId: resolved.requestId ?? internal.requestId };
    const localized = localizeProblem(env, fallback, locale);
    return {
      body: buildDocument(env, fallback, localized.text, false),
      language: localized.language,
      cause: fallback.cause,
    };
  }
}

function renderProblem(env: Env, error: unknown, context: ProblemContext | undefined): Rendered {
  const resolved = resolveProblem(env, error);
  const { body, language, cause } = resolvedDocument(env, resolved, context?.locale);
  if (
    !Number.isInteger(body.status) ||
    body.status < MIN_RESPONSE_STATUS ||
    body.status > MAX_RESPONSE_STATUS
  ) {
    throw new RangeError(`[typedintl] Status ${body.status} of ${body.code} cannot be sent`);
  }
  const json = JSON.stringify(body);
  if (cause !== undefined) notify(env, cause, body.requestId ?? "");
  const headers = baseHeaders(env);
  if (typeof body.retryAfter === "number") headers.set("Retry-After", String(body.retryAfter));
  if (language !== undefined && LANGUAGE_TAG_RE.test(language)) {
    headers.set("Content-Language", language);
  }
  return { status: body.status, headers, body, json };
}

/** The configured request id, or a generated one when there is none or it throws. */
function fallbackRequestId(env: Env): string {
  try {
    const id = env.options.requestId?.();
    if (typeof id === "string" && id.length > 0) return id;
  } catch {
    // Fall through to a generated id.
  }
  return generateRef("req");
}

/**
 * `internal.unexpected` built from constants only, for when rendering a problem threw. Same
 * fields as every other `internal.unexpected` (and the generated Go and Python runtimes).
 */
function renderFallback(env: Env, cause: unknown): Rendered {
  const requestId = fallbackRequestId(env);
  notify(env, cause, requestId);
  const always = env.options.emptyMembers === true;
  const body: ProblemDocument = {
    type: `${env.typeBase}${INTERNAL_UNEXPECTED}`,
    title: UNEXPECTED_TITLE,
    status: SERVER_ERROR,
    instance: instanceUri(env, requestId),
    code: INTERNAL_UNEXPECTED,
    ...(always ? { params: {}, errors: [] } : {}),
    requestId,
    retryable: false,
    ...(always ? { retryAfter: null } : {}),
  };
  return { status: SERVER_ERROR, headers: baseHeaders(env), body, json: JSON.stringify(body) };
}

/** Renders a problem response; never throws. */
function render(env: Env, error: unknown, context?: ProblemContext): Rendered {
  try {
    return renderProblem(env, error, context);
  } catch (cause) {
    return renderFallback(env, cause);
  }
}

function fromIssues(env: Env, issues: readonly SchemaIssueLike[]): ServerFieldProblem[] {
  const isCode = (code: string): boolean => Object.hasOwn(env.codes, code);
  return issues.map((issue) => {
    const { code, params } = mapIssueToCode(issue, isCode);
    return { field: toDotPath(parseFieldPath(issue.path)), code, params };
  });
}

/** `ProblemOptions` as the untyped implementation sees them. */
interface ProblemInit extends Omit<ProblemOptions, "fields"> {
  readonly fields?: readonly unknown[] | undefined;
}

function makeProblem(env: Env, code: string, params: unknown, options?: ProblemInit): ProblemError {
  const problem: ServerProblem = {
    code,
    params: isObj(params) ? params : {},
    fields: (options?.fields ?? []).filter((field) => isFieldProblem(field)),
    ...(options?.detail === undefined ? {} : { detail: options.detail }),
    ...(options?.retryAfter === undefined ? {} : { retryAfter: options.retryAfter }),
  };
  const error = new ProblemError(problem, { cause: options?.cause });
  // `quiet` (in-process `errors.from`) renders without `onInternal`: the response logs once.
  setWireForm(error, (quiet) => {
    const quietEnv = { ...env, options: { ...env.options, onInternal: undefined } };
    return render(quiet === true ? quietEnv : env, error).body;
  });
  return error;
}

/**
 * The `Typedintl-Contract` response header value of a registry, `name@version`, as
 * `createProblems` sends it (and the generated Go `ContractHeader` and Python `CONTRACT_HEADER`
 * hold), for a server that writes problem responses itself.
 *
 * @param registry - The registry's `name` and `version`.
 * @returns `name@version`, or `""` when it is not a valid header value.
 */
export function contractHeader(registry: {
  readonly name: string;
  readonly version: string;
}): string {
  const value = `${registry.name}@${registry.version}`;
  return HEADER_VALUE_RE.test(value) ? value : "";
}

/** `name@version` for the `Typedintl-Contract` header, unless disabled or not header-safe. */
function contractValue(registry: ErrorRegistry, enabled: boolean | undefined): string | undefined {
  if (enabled === false) return undefined;
  return contractHeader(registry) || undefined;
}

/**
 * Create the server-side problem factory for a registry: typed `problem()` / `field()` /
 * `validation()` constructors and `toBody()` / `toResponse()`, which render the wire profile
 * (RFC 9457 plus `code`, `params`, `errors`, `requestId`, `retryable`, `retryAfter`). Only declared
 * params are sent, params are checked against their declared types, and rendering never throws.
 * No framework dependencies.
 *
 * @param registry - Registry from `defineErrors`.
 * @param options - `typeBase`, `requestId`, opt-in `localize`, `onInternal` logging and flags.
 * @returns The problem factory.
 * @example
 * ```ts
 * const problems = createProblems(apiErrors, { onInternal: (error, id) => log.error(id, error) });
 * throw problems.problem("credits.insufficient", { required: 3, balance: 1 });
 * ```
 */
export function createProblems<TRegistry extends ErrorRegistry>(
  registry: TRegistry,
  options: CreateProblemsOptions<TRegistry> = {},
): Problems<TRegistry> {
  checkDefined(registry);
  const env: Env = {
    registry,
    codes: registry.codes,
    enums: enumSets(registry),
    options,
    typeBase: options.typeBase ?? registry.typeBase ?? "urn:typedintl:",
    validate: options.validateParams ?? true,
    contract: contractValue(registry, options.contractHeader),
    // An empty prefix or content type is unset, as in Go and Python (Go cannot tell them apart).
    instancePrefix:
      textOf(options.instancePrefix) ??
      `urn:typedintl:${encodeURIComponent(registry.name.toWellFormed())}:request:`,
  };
  const isProblem = (error: unknown): error is ProblemError<ServerProblemOf<TRegistry>> =>
    error instanceof ProblemError &&
    isServerProblem(error.problem) &&
    Object.hasOwn(registry.codes, error.problem.code);
  return {
    registry,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Params are typed by ProblemArgs at the call site; the runtime object carries them as is.
    problem: ((code: string, params?: unknown, problemOptions?: ProblemInit) =>
      makeProblem(env, code, params, problemOptions)) as Problems<TRegistry>["problem"],
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Same as `problem`: params are checked by FieldArgs at the call site.
    field: ((path: string | FieldPath, code: string, params?: unknown) => ({
      field: toDotPath(parseFieldPath(path)),
      code,
      params: isObj(params) ? params : {},
    })) as Problems<TRegistry>["field"],
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ValidationOf<TRegistry> is never on registries without validation.failed; the runtime then answers internal.unexpected and tells onInternal which code is missing.
    validation: ((input: readonly unknown[], problemOptions?: ProblemInit) => {
      const fields = input.every((item) => isFieldProblem(item))
        ? input.filter((item) => isFieldProblem(item))
        : fromIssues(
            env,
            input.filter((item) => isSchemaIssue(item)),
          );
      return makeProblem(env, "validation.failed", {}, { ...problemOptions, fields });
    }) as ValidationOf<TRegistry>,
    toBody: (error, context) => {
      const { status, headers, body } = render(env, error, context);
      return { status, headers, body };
    },
    toResponse(error, context) {
      const { status, headers, json } = render(env, error, context);
      return new Response(json, { status, headers });
    },
    isProblem,
  };
}
