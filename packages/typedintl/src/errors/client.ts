import { isFn, remapPath } from "@typedintl/shared";
import type { ApiFieldErrorInput } from "../forms/types.js";
import {
  codeDef,
  decodeCode,
  DEFAULT_ADAPTERS,
  fromValue,
  isDecodedProblem,
  needsSupport,
  parseResponse,
  CLIENT_ERROR,
  SERVER_ERROR,
  type AnyField,
  type AnyProblem,
  type DecodeEnv,
} from "./client-decode.js";
import type {
  CreateErrorClientOptions,
  ErrorBinding,
  ErrorClient,
  ErrorClientIntl,
  FormErrorPayload,
  Presentation,
  ResponseLike,
  ToFormErrorsOptions,
} from "./client-types.js";
import { invokeTranslate } from "./internal.js";
import type { CatalogHasErrorMessages } from "./messages.js";
import { ProblemError } from "./problem-error.js";
import { formatArgs, isTransportCode, type CodeDef, type ErrorRegistry } from "./registry/index.js";
import { isMarkedDecoded } from "./trust.js";
import { guarded } from "./utils.js";
import type { Namespace } from "../core/types.js";

/** Same well-known symbol as `core/intl.ts`: the key a namespace value reads under. */
const NAMESPACE_KEY = Symbol.for("typedintl.namespaceKey");

const FALLBACK_MESSAGE = "Something went wrong.";

interface Env extends DecodeEnv {
  readonly intl: ErrorClientIntl;
  readonly prefix: string;
  readonly timeZone: string | undefined;
}

// ---------------------------------------------------------------------------------------------
// Translation

function has(env: Env, key: string): boolean {
  const { intl } = env;
  if (isFn(intl.has)) return intl.has(key);
  const text = invokeTranslate(intl.t, key);
  return text.length > 0 && text !== key;
}

function translate(env: Env, key: string, params?: Record<string, unknown>): string {
  return invokeTranslate(env.intl.t, key, params);
}

/**
 * Label of an enum value: its own label, else `_other`. A value the registry does not know and no
 * `_other` covers has none (`undefined`): its raw wire text is never shown.
 */
function enumLabel(env: Env, enumName: string, value: string): string | undefined {
  const base = `${env.prefix}enums.${enumName}.`;
  if (has(env, base + value)) return translate(env, base + value);
  if (has(env, `${base}_other`)) return translate(env, `${base}_other`, { value });
  return env.registry.enums[enumName]?.includes(value) === true ? value : undefined;
}

/** Message arguments, or `undefined` when an enum value in them has no label. */
function args(
  env: Env,
  def: CodeDef,
  params: Readonly<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  let unlabeled = false;
  const out = formatArgs(env.registry, def, params, {
    locale: env.intl.getLocale(),
    timeZone: env.timeZone,
    enumLabel: (enumName, value) => {
      const label = enumLabel(env, enumName, value);
      unlabeled ||= label === undefined;
      return label ?? "";
    },
  });
  return unlabeled ? undefined : out;
}

/** `client` / `server` / `network` copy class of a problem. */
function genericClass(code: string | undefined, status: number | undefined): string {
  if (code?.startsWith("network.") === true) return "network";
  if (status !== undefined && status >= CLIENT_ERROR && status < SERVER_ERROR) return "client";
  return "server";
}

interface KeyRef {
  readonly key: string;
  readonly params?: Record<string, unknown> | undefined;
}

interface Renderable {
  readonly kind: AnyProblem["kind"];
  readonly code: string | undefined;
  readonly params: Readonly<Record<string, unknown>>;
  readonly status?: number | undefined;
}

/** Catalog key and args that render `problem` (see the A5 rendering order). */
function messageRef(env: Env, problem: Renderable): KeyRef | undefined {
  const { code, kind } = problem;
  const def = codeDef(env, code);
  if (kind === "known" && def && code !== undefined) {
    const key = `${env.prefix}${code}.message`;
    if (has(env, key)) {
      // An unknown enum value without an `_other` label falls through to the title or generic copy.
      const params = args(env, def, problem.params);
      if (params !== undefined) return { key, params };
    } else if (!isTransportCode(code)) {
      env.report({ kind: "missing-message", code, key });
    }
  }
  if (kind !== "unknown" && code !== undefined) {
    const titleKey = `${env.prefix}${code}.title`;
    if (has(env, titleKey)) return { key: titleKey };
  }
  const genericKey = `${env.prefix}generic.${genericClass(code, problem.status ?? def?.status)}`;
  return has(env, genericKey) ? { key: genericKey } : undefined;
}

function renderMessage(env: Env, problem: Renderable): string {
  const ref = messageRef(env, problem);
  const text = ref ? translate(env, ref.key, ref.params) : "";
  if (text.length > 0) return text;
  return codeDef(env, problem.code)?.title ?? FALLBACK_MESSAGE;
}

function isResponse(value: unknown): value is Response {
  return typeof Response !== "undefined" && value instanceof Response;
}

// ---------------------------------------------------------------------------------------------
// Presentation and forms

function renderable(problem: AnyProblem | AnyField): Renderable {
  return "retryable" in problem ? problem : { ...problem, status: undefined };
}

/** `value` when an error client decoded it; anything else is decoded first (never trusted). */
function trusted(env: Env, value: unknown): AnyProblem | AnyField {
  return isMarkedDecoded(value) ? value : fromValue(env, value);
}

function surfaceOf(problem: AnyProblem): string {
  if (problem.code === "network.aborted") return "silent";
  return problem.kind === "unknown" ? "toast" : problem.surface;
}

function optionalText(env: Env, problem: AnyProblem, part: "title" | "action"): string | undefined {
  if (problem.kind === "unknown" || problem.code === undefined) return undefined;
  const key = `${env.prefix}${problem.code}.${part}`;
  return has(env, key) ? translate(env, key) : undefined;
}

function present(
  env: Env,
  problem: AnyProblem,
): Omit<Presentation, "surface"> & { surface: string } {
  const showSupport = needsSupport(problem.code, problem.kind, problem.status);
  const supportText =
    showSupport && problem.supportId !== undefined && has(env, `${env.prefix}support`)
      ? translate(env, `${env.prefix}support`, { id: problem.supportId })
      : undefined;
  return {
    surface: surfaceOf(problem),
    title: optionalText(env, problem, "title"),
    message: renderMessage(env, renderable(problem)),
    action: optionalText(env, problem, "action"),
    retryable: problem.retryable,
    retryAfterSeconds: problem.retryAfterSeconds,
    supportText,
    fields: problem.fields.map((field) => ({
      path: field.path,
      dotPath: field.field,
      code: field.code ?? "",
      message: renderMessage(env, renderable(field)),
    })),
  };
}

/** Form entry: registry code plus JSON params for known problems, a catalog key otherwise. */
function formEntry(
  env: Env,
  problem: Renderable,
): { code: string; params?: Record<string, unknown> } {
  if (problem.kind === "known" && problem.code !== undefined) {
    return Object.keys(problem.params).length > 0
      ? { code: problem.code, params: { ...problem.params } }
      : { code: problem.code };
  }
  return { code: messageRef(env, problem)?.key ?? `${env.prefix}generic.client` };
}

function toFormErrors(
  env: Env,
  problem: AnyProblem,
  options: ToFormErrorsOptions = {},
): FormErrorPayload {
  // Declared fields are whole-segment prefixes in dot form: `items`, `items[0]` take `items.0.name`.
  const known = options.fields?.map((name) => `${remapPath(name, "dot")}.`);
  const fields: ApiFieldErrorInput[] = [];
  const unmatched: ApiFieldErrorInput[] = [];
  let banner: unknown;
  for (const field of problem.fields) {
    const path = remapPath(field.path, "dot", options.fieldMap);
    const entry = formEntry(env, renderable(field));
    if (known?.some((prefix) => `${path}.`.startsWith(prefix)) === false) {
      banner ??= entry;
      unmatched.push({ path, ...entry });
    } else fields.push({ path, ...entry });
  }
  return {
    ...formEntry(env, renderable(problem)),
    fields,
    unmatched,
    ...(banner === undefined ? {} : { form: banner }),
  };
}

/** Registry code named by `key`: the code itself or `<namespace>.<code>.message`. */
function codeFromKey(env: Env, key: string): string | undefined {
  if (codeDef(env, key)) return key;
  if (!key.startsWith(env.prefix) || !key.endsWith(".message")) return undefined;
  const code = key.slice(env.prefix.length, -".message".length);
  return codeDef(env, code) ? code : undefined;
}

/** The translator as the untyped implementation sees it. */
interface Translator {
  (key: string, params?: Readonly<Record<string, unknown>>): string;
  readonly dynamic: (key: string, params?: Readonly<Record<string, unknown>>) => string;
  readonly has: (key: string) => boolean;
}

function createTranslator(env: Env): Translator {
  const translator = (key: string, params?: Readonly<Record<string, unknown>>): string => {
    const code = codeFromKey(env, key);
    if (code === undefined)
      return translate(env, key, params === undefined ? undefined : { ...params });
    const decoded = decodeCode(env, code, params);
    return renderMessage(env, { kind: decoded.kind, code, params: decoded.params });
  };
  return Object.assign(translator, {
    dynamic: translator,
    has: (key: string): boolean => codeFromKey(env, key) !== undefined || has(env, key),
  });
}

/**
 * Create the client-side error decoder and renderer for a registry. `parse()` turns responses and
 * thrown errors into `known | degraded | unknown` problems with params checked by their declared
 * types; `message()` / `present()` render through the catalog (checked once with `errorMessages`),
 * so call sites need no per-code switch.
 *
 * @param registry - Registry from `defineErrors`.
 * @param options - `intl` plus optional adapters, namespace, time zone, support ids and `onIssue`.
 * @returns The error client.
 * @example
 * ```ts
 * const errors = createErrorClient(apiErrors, { intl });
 * const problem = await errors.parse(response);
 * toast(errors.present(problem).message);
 * ```
 */
export function createErrorClient<TRegistry extends ErrorRegistry, TIntl extends ErrorClientIntl>(
  registry: TRegistry,
  options: CreateErrorClientOptions<TRegistry> & {
    readonly intl: TIntl & CatalogHasErrorMessages<TIntl, TRegistry>;
  },
): ErrorClient<TRegistry> {
  const named = options.namespace ?? "errors";
  // A namespace value reads under the key the instance stores it at (its id).
  const keyOf: unknown = Reflect.get(options.intl, NAMESPACE_KEY);
  const namespace =
    typeof named === "string"
      ? named
      : String(isFn(keyOf) ? Reflect.apply(keyOf, options.intl, [named]) : "");
  const env: Env = {
    registry,
    intl: options.intl,
    prefix: namespace.length > 0 ? `${namespace}.` : "",
    adapters: options.adapters ?? DEFAULT_ADAPTERS,
    timeZone: options.timeZone,
    // User callbacks never break decoding (a throwing `supportId` falls back to the default).
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Erase the registry generic for the untyped internals.
    supportId: guarded(options.supportId as Env["supportId"] | undefined),
    report: guarded(options.onIssue),
  };
  const client = {
    registry,
    parse: (input: unknown): Promise<AnyProblem> =>
      isResponse(input) ? parseResponse(env, input) : Promise.resolve(fromValue(env, input)),
    from: (input: unknown) => fromValue(env, input),
    is: (problem: unknown, code: string) =>
      isDecodedProblem(problem) && problem.kind === "known" && problem.code === code,
    message: (problem: unknown) => renderMessage(env, renderable(trusted(env, problem))),
    present: (problem: unknown) => present(env, fromValue(env, problem)),
    toFormErrors: (problem: unknown, formOptions?: ToFormErrorsOptions) =>
      toFormErrors(env, fromValue(env, problem), formOptions),
    async throwIfProblem<TResponse extends ResponseLike>(response: TResponse): Promise<TResponse> {
      if (response.ok) return response;
      throw new ProblemError(
        isResponse(response) ? await parseResponse(env, response) : fromValue(env, response),
      );
    },
    t: createTranslator(env),
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The erased implementation has the runtime shape of ErrorClient<TRegistry>.
  return client as unknown as ErrorClient<TRegistry>;
}

/**
 * Bind a registry to error-client options for `defineI18n({ errors })`, which then checks the
 * default catalog's errors section against the registry and exposes `i18n.errors` (and
 * `i18n.forLocale(locale).errors`) as clients bound to the instance.
 *
 * @param registry - Registry from `defineErrors`.
 * @param options - Error-client options (adapters, namespace, time zone, support ids, `onIssue`).
 * @returns The binding.
 * @example
 * ```ts
 * export const i18n = defineI18n({ messages: en, errors: bindErrors(apiErrors) });
 * toast(i18n.errors.present(await i18n.errors.parse(response)).message);
 * ```
 */
export function bindErrors<
  TRegistry extends ErrorRegistry,
  const TNamespace extends string | Namespace = "errors",
>(
  registry: TRegistry,
  options: CreateErrorClientOptions<TRegistry> & {
    readonly namespace?: TNamespace | undefined;
  } = {},
): ErrorBinding<TRegistry, TNamespace> {
  return {
    registry,
    namespace: options.namespace,
    create: (intl) => createErrorClient(registry, { ...options, intl }),
  };
}
