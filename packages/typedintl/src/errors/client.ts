import { isFn, isObj, remapPath } from "@typedintl/shared";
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
  ErrorNamespace,
  ErrorNamespaces,
  FormErrorPayload,
  Presentation,
  ResponseLike,
  ToFormErrorsOptions,
} from "./client-types.js";
import { invokeTranslate } from "./internal.js";
import type { CatalogHasErrorMessages } from "./messages.js";
import { ProblemError } from "./problem-error.js";
import {
  formatArgs,
  isTransportCode,
  matchesParam,
  type CodeDef,
  type ErrorParamFormatters,
  type ErrorRegistry,
  type FormatEnv,
  type HasContext,
} from "./registry/index.js";
import { isMarkedDecoded } from "./trust.js";
import { guarded } from "./utils.js";

/** Same well-known symbol as `core/intl.ts`: the key a namespace value reads under. */
const NAMESPACE_KEY = Symbol.for("typedintl.namespaceKey");

const FALLBACK_MESSAGE = "Something went wrong.";

interface Env extends DecodeEnv {
  readonly intl: ErrorClientIntl;
  /** Every namespace holding error messages, in lookup order (`""` for none). */
  readonly namespaces: readonly string[];
  readonly timeZone: string | undefined;
  readonly formatters: ErrorParamFormatters | undefined;
  /** Raw context values (`undefined` when the option is missing or its function threw). */
  readonly readContext: () => unknown;
}

// ---------------------------------------------------------------------------------------------
// Translation

function has(env: Env, key: string): boolean {
  const { intl } = env;
  if (isFn(intl.has)) return intl.has(key);
  const text = invokeTranslate(intl.t, key);
  return text.length > 0 && text !== key;
}

/** `path` in `namespace` as a full key. */
const fullKey = (namespace: string, path: string): string =>
  namespace === "" ? path : `${namespace}.${path}`;

/** A key `find` found: the full key and the error namespace it is in. */
interface Found {
  readonly key: string;
  readonly namespace: string;
}

/** `path` in the first error namespace that has it. */
function find(env: Env, path: string): Found | undefined {
  for (const namespace of env.namespaces) {
    const key = fullKey(namespace, path);
    if (has(env, key)) return { key, namespace };
  }
  return undefined;
}

function translate(env: Env, key: string, params?: Record<string, unknown>): string {
  return invokeTranslate(env.intl.t, key, params);
}

function formatEnv(env: Env): FormatEnv {
  return {
    locale: env.intl.getLocale(),
    timeZone: env.timeZone,
    formatters: env.formatters,
    enumLabel: (enumName, value) => enumLabel(env, enumName, value),
  };
}

/** Message arguments, enum params at their wire value, with the labels of those values. */
interface Args {
  readonly args: Record<string, unknown>;
  readonly labels?: ReadonlyMap<string, string | undefined>;
}

/**
 * The context params of one render: the arguments the `context` option gave, formatted by their
 * declared types, and the names it did not give (missing, of the wrong type, or it threw).
 */
interface ContextArgs extends Args {
  readonly missing: readonly string[];
}

/**
 * Read the context once for a render; `undefined` when the registry has no context params.
 * Context params the option did not give are reported as `invalid-context`.
 */
function contextFor(env: Env): ContextArgs | undefined {
  const defs = env.registry.context;
  if (defs === undefined) return undefined;
  const raw = env.readContext();
  const values = isObj(raw) ? raw : {};
  const formatted = formatArgs(env.registry, { params: defs }, values, formatEnv(env));
  const given: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const [name, def] of Object.entries(defs)) {
    const value = values[name];
    if (value !== undefined && matchesParam(env.registry, def, value))
      given[name] = formatted.args[name];
    else missing.push(name);
  }
  if (missing.length > 0) env.report({ kind: "invalid-context", invalid: missing });
  return { args: given, labels: formatted.labels, missing };
}

/** One of two different values for a param, to tell whether a message prints it. */
function probe(env: Env, name: string, index: number): unknown {
  const type = env.registry.context?.[name]?.type;
  if (type === "integer" || type === "number") return index + 1;
  return index === 0 ? "\u0001" : "\u0002";
}

/**
 * The text of `key` with `values` when it prints none of `names`, else `undefined`: it renders
 * twice, with two different values for them, and a message that does not print them renders the
 * same both times.
 */
function unprinted(
  env: Env,
  key: string,
  values: Record<string, unknown>,
  names: readonly string[],
): string | undefined {
  const at = (index: number): string =>
    translate(env, key, {
      ...values,
      ...Object.fromEntries(names.map((name) => [name, probe(env, name, index)])),
    });
  const first = at(0);
  return first === at(1) ? first : undefined;
}

/**
 * The text of `key` with `params` and the context arguments; `undefined` when it prints an enum
 * value that has no label, or uses a context param the context lacks, so the caller falls back
 * instead of showing a raw value or `{placeholder}`. An enum param the message prints gets its
 * label; one it only selects on keeps its wire value, so an unknown value reaches `other`.
 * Without enum params or missing context params it renders once.
 */
function renderKey(
  env: Env,
  key: string,
  params: Args | undefined,
  context: ContextArgs | undefined,
): string | undefined {
  if (params === undefined && context === undefined) return translate(env, key);
  const values: Record<string, unknown> = { ...params?.args, ...context?.args };
  for (const labels of [params?.labels, context?.labels]) {
    for (const [name, label] of labels ?? []) {
      if (unprinted(env, key, values, [name]) !== undefined) continue;
      if (label === undefined) return undefined;
      values[name] = label;
    }
  }
  if (context === undefined || context.missing.length === 0) return translate(env, key, values);
  return unprinted(env, key, values, context.missing);
}

/**
 * Label of an enum value: its own label, else `_other`. A value the registry does not know and no
 * `_other` covers has none (`undefined`): its raw wire text is never shown.
 */
function enumLabel(env: Env, enumName: string, value: string): string | undefined {
  const base = `enums.${enumName}.`;
  const own = find(env, base + value);
  if (own !== undefined) return translate(env, own.key);
  const other = find(env, `${base}_other`);
  if (other !== undefined) return translate(env, other.key, { value });
  return env.registry.enums[enumName]?.includes(value) === true ? value : undefined;
}

/** Message arguments, or `undefined` when an enum item of a list in them has no label. */
function args(env: Env, def: CodeDef, params: Readonly<Record<string, unknown>>): Args | undefined {
  const formatted = formatArgs(env.registry, def, params, formatEnv(env));
  return formatted.complete ? formatted : undefined;
}

/** `client` / `server` / `network` copy class of a problem. */
function genericClass(code: string | undefined, status: number | undefined): string {
  if (code?.startsWith("network.") === true) return "network";
  if (status !== undefined && status >= CLIENT_ERROR && status < SERVER_ERROR) return "client";
  return "server";
}

interface Renderable {
  readonly kind: AnyProblem["kind"];
  readonly code: string | undefined;
  readonly params: Readonly<Record<string, unknown>>;
  readonly status?: number | undefined;
}

/** A rendered message and where it came from (no key for the registry title or the fallback). */
interface Rendered {
  readonly text: string;
  /** The key without its namespace: `<code>.message`, `<code>.title`, `generic.<class>`. */
  readonly path?: string | undefined;
  readonly found?: Found | undefined;
}

/**
 * `path` rendered from the first error namespace with a non-empty message for it; `undefined`
 * when none has one, or the message uses a context param the context lacks.
 */
function renderPath(
  env: Env,
  path: string,
  params: Args | undefined,
  context: ContextArgs | undefined,
): Rendered | undefined {
  for (const namespace of env.namespaces) {
    const key = fullKey(namespace, path);
    if (!has(env, key)) continue;
    const text = renderKey(env, key, params, context);
    if (text === undefined) return undefined;
    if (text.length > 0) return { text, path, found: { key, namespace } };
  }
  return undefined;
}

/** The code's own message, when the catalog has it and its params render. */
function codeMessage(
  env: Env,
  problem: Renderable,
  context: ContextArgs | undefined,
): Rendered | undefined {
  const { code } = problem;
  const def = codeDef(env, code);
  if (problem.kind !== "known" || !def || code === undefined) return undefined;
  const path = `${code}.message`;
  if (find(env, path) === undefined) {
    if (!isTransportCode(code)) {
      env.report({ kind: "missing-message", code, key: fullKey(env.namespaces[0] ?? "", path) });
    }
    return undefined;
  }
  // A printed enum value without a label falls through to the title or generic copy.
  const params = args(env, def, problem.params);
  return params === undefined ? undefined : renderPath(env, path, params, context);
}

/**
 * The message of `problem` (see the A5 rendering order): its code's message, its title, the
 * generic copy, then the registry title or the built-in fallback.
 */
function render(env: Env, problem: Renderable, context: ContextArgs | undefined): Rendered {
  const { code } = problem;
  const title =
    problem.kind !== "unknown" && code !== undefined
      ? renderPath(env, `${code}.title`, undefined, context)
      : undefined;
  const status = problem.status ?? codeDef(env, code)?.status;
  return (
    codeMessage(env, problem, context) ??
    title ??
    renderPath(env, `generic.${genericClass(code, status)}`, undefined, context) ?? {
      text: codeDef(env, code)?.title ?? FALLBACK_MESSAGE,
    }
  );
}

function renderMessage(env: Env, problem: Renderable, context = contextFor(env)): string {
  return render(env, problem, context).text;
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

function optionalText(
  env: Env,
  problem: AnyProblem,
  part: "title" | "action",
  context: ContextArgs | undefined,
): string | undefined {
  if (problem.kind === "unknown" || problem.code === undefined) return undefined;
  return renderPath(env, `${problem.code}.${part}`, undefined, context)?.text;
}

/** A presentation before its surface is narrowed to the registry's. */
type Shown = Omit<Presentation, "surface"> & { surface: string };

function present(env: Env, problem: AnyProblem): Shown {
  // The context is read once for the whole presentation.
  const context = contextFor(env);
  const showSupport = needsSupport(problem.code, problem.kind, problem.status);
  const supportText =
    showSupport && problem.supportId !== undefined
      ? renderPath(env, "support", { args: { id: problem.supportId } }, context)?.text
      : undefined;
  const message = render(env, renderable(problem), context);
  return {
    surface: surfaceOf(problem),
    title: optionalText(env, problem, "title", context),
    message: message.text,
    ...(message.found === undefined
      ? {}
      : { messageKey: message.path, namespace: message.found.namespace }),
    action: optionalText(env, problem, "action", context),
    retryable: problem.retryable,
    retryAfterSeconds: problem.retryAfterSeconds,
    supportText,
    fields: problem.fields.map((field) => ({
      path: field.path,
      dotPath: field.field,
      code: field.code ?? "",
      message: renderMessage(env, renderable(field), context),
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
  const found = render(env, problem, contextFor(env)).found;
  return { code: found?.key ?? fullKey(env.namespaces[0] ?? "", "generic.client") };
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
  if (!key.endsWith(".message")) return undefined;
  for (const namespace of env.namespaces) {
    const prefix = fullKey(namespace, "");
    if (!key.startsWith(prefix)) continue;
    const code = key.slice(prefix.length, -".message".length);
    if (codeDef(env, code)) return code;
  }
  return undefined;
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
    if (code === undefined) {
      const own = params === undefined ? undefined : { ...params };
      // Error-namespace keys (a generic message from `toFormErrors`) get the context params too;
      // one that uses a context param the context lacks renders nothing, never a `{placeholder}`.
      const inErrors = env.namespaces.some((namespace) => key.startsWith(`${namespace}.`));
      return inErrors
        ? (renderKey(env, key, own && { args: own }, contextFor(env)) ?? "")
        : translate(env, key, own);
    }
    const decoded = decodeCode(env, code, params);
    return renderMessage(env, { kind: decoded.kind, code, params: decoded.params });
  };
  return Object.assign(translator, {
    dynamic: translator,
    has: (key: string): boolean => codeFromKey(env, key) !== undefined || has(env, key),
  });
}

/** The name of one error namespace: a name, or a namespace value read under its id. */
function namespaceName(intl: ErrorClientIntl, named: ErrorNamespace): string {
  if (typeof named === "string") return named;
  // A namespace value reads under the key the instance stores it at (its id).
  const keyOf: unknown = Reflect.get(intl, NAMESPACE_KEY);
  return String(isFn(keyOf) ? Reflect.apply(keyOf, intl, [named]) : "");
}

/** The error namespaces of the `namespace` option, in lookup order (`errors` when not set). */
function namespaceNames(
  intl: ErrorClientIntl,
  namespace: ErrorNamespaces | undefined,
): readonly string[] {
  const list: readonly ErrorNamespace[] = Array.isArray(namespace)
    ? namespace
    : [namespace ?? "errors"];
  return list.map((named) => namespaceName(intl, named));
}

/**
 * Create the client-side error decoder and renderer for a registry. `parse()` turns responses and
 * thrown errors into `known | degraded | unknown` problems with params checked by their declared
 * types; `message()` / `present()` render through the catalog (checked once with `errorMessages`),
 * so call sites need no per-code switch.
 *
 * @param registry - Registry from `defineErrors`.
 * @param options - `intl` plus optional adapters, namespace(s), time zone, support ids, `onIssue`
 *   and `context` (required when the registry declares context params).
 * @returns The error client.
 * @example
 * ```ts
 * const errors = createErrorClient(apiErrors, { intl });
 * const problem = await errors.parse(response);
 * toast(errors.present(problem).message);
 * ```
 */
export function createErrorClient<
  TRegistry extends ErrorRegistry,
  TIntl extends ErrorClientIntl,
  const TNamespace extends ErrorNamespaces = "errors",
>(
  registry: TRegistry,
  options: CreateErrorClientOptions<TRegistry> & {
    readonly namespace?: TNamespace | undefined;
    // The typed catalog's `errors` section is checked; messages read from other namespaces are
    // checked where the namespaces are bound (`defineI18n({ errors })`) and by `typedintl check`.
    readonly intl: TIntl &
      ([TNamespace] extends ["errors"] ? CatalogHasErrorMessages<TIntl, TRegistry> : unknown);
  },
): ErrorClient<TRegistry> {
  const env: Env = {
    registry,
    intl: options.intl,
    namespaces: namespaceNames(options.intl, options.namespace),
    adapters: options.adapters ?? DEFAULT_ADAPTERS,
    timeZone: options.timeZone,
    formatters: options.formatters,
    // User callbacks never break decoding (a throwing `supportId` falls back to the default).
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Erase the registry generic for the untyped internals.
    supportId: guarded(options.supportId as Env["supportId"] | undefined),
    report: guarded(options.onIssue),
    readContext: guarded(() => {
      const { context } = options;
      return isFn(context) ? context() : context;
    }),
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
 * @param options - Error-client options (adapters, namespace, time zone, support ids, `onIssue`,
 *   `context`); required when the registry declares context params.
 * @returns The binding.
 * @example
 * ```ts
 * export const i18n = defineI18n({ messages: en, errors: bindErrors(apiErrors) });
 * toast(i18n.errors.present(await i18n.errors.parse(response)).message);
 * ```
 */
export function bindErrors<
  TRegistry extends ErrorRegistry,
  const TNamespace extends ErrorNamespaces = "errors",
>(
  registry: TRegistry,
  ...[options]: HasContext<TRegistry> extends true
    ? [
        options: CreateErrorClientOptions<TRegistry> & {
          readonly namespace?: TNamespace | undefined;
        },
      ]
    : [
        options?: CreateErrorClientOptions<TRegistry> & {
          readonly namespace?: TNamespace | undefined;
        },
      ]
): ErrorBinding<TRegistry, TNamespace> {
  return {
    registry,
    namespace: options?.namespace,
    create: (intl) =>
      createErrorClient<TRegistry, ErrorClientIntl, ErrorNamespaces>(registry, {
        ...options,
        intl,
      }),
  };
}
