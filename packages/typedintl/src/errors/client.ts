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
  ActionHint,
  ActionHintInput,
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
  /** `<namespace>.` of every namespace holding error messages, in lookup order. */
  readonly prefixes: readonly string[];
  readonly timeZone: string | undefined;
  /** Raw context values (never throws; `undefined` when the option is missing or throws). */
  readonly context: () => unknown;
  readonly actionHint: (input: ActionHintInput) => ActionHint | undefined;
}

// ---------------------------------------------------------------------------------------------
// Translation

function has(env: Env, key: string): boolean {
  const { intl } = env;
  if (isFn(intl.has)) return intl.has(key);
  const text = invokeTranslate(intl.t, key);
  return text.length > 0 && text !== key;
}

/** Full key of `path` in the first error namespace that has it. */
function find(env: Env, path: string): string | undefined {
  for (const prefix of env.prefixes) {
    if (has(env, prefix + path)) return prefix + path;
  }
  return undefined;
}

function translate(env: Env, key: string, params?: Record<string, unknown>): string {
  return invokeTranslate(env.intl.t, key, params);
}

function formatEnv(env: Env, enumLabelOf: FormatEnv["enumLabel"]): FormatEnv {
  return { locale: env.intl.getLocale(), timeZone: env.timeZone, enumLabel: enumLabelOf };
}

/**
 * Context params as message arguments, formatted by their declared types; `undefined` when the
 * registry has none. Only declared names are kept, and a value of the wrong type is left out.
 */
function contextArgs(env: Env): Record<string, unknown> | undefined {
  const defs = env.registry.context;
  if (defs === undefined) return undefined;
  const raw = env.context();
  const values = isObj(raw) ? raw : {};
  const formatted = formatArgs(env.registry, { params: defs }, values, {
    ...formatEnv(env, (enumName, value) => enumLabel(env, enumName, value) ?? ""),
  });
  const out: Record<string, unknown> = {};
  for (const name of Object.keys(defs)) {
    const value = values[name];
    if (value !== undefined && defs[name] && matchesParam(env.registry, defs[name], value)) {
      out[name] = formatted[name];
    }
  }
  return out;
}

/** `params` with the context arguments on top (a server never sends a context param). */
function withContext(
  env: Env,
  params: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const context = contextArgs(env);
  if (context === undefined) return params;
  return params === undefined ? context : { ...params, ...context };
}

/**
 * Label of an enum value: its own label, else `_other`. A value the registry does not know and no
 * `_other` covers has none (`undefined`): its raw wire text is never shown.
 */
function enumLabel(env: Env, enumName: string, value: string): string | undefined {
  const base = `enums.${enumName}.`;
  const own = find(env, base + value);
  if (own !== undefined) return translate(env, own);
  const other = find(env, `${base}_other`);
  if (other !== undefined) return translate(env, other, { value });
  return env.registry.enums[enumName]?.includes(value) === true ? value : undefined;
}

/** Message arguments, or `undefined` when an enum value in them has no label. */
function args(
  env: Env,
  def: CodeDef,
  params: Readonly<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  let unlabeled = false;
  const out = formatArgs(
    env.registry,
    def,
    params,
    formatEnv(env, (enumName, value) => {
      const label = enumLabel(env, enumName, value);
      unlabeled ||= label === undefined;
      return label ?? "";
    }),
  );
  return unlabeled ? undefined : withContext(env, out);
}

/** `client` / `server` / `network` copy class of a problem. */
function genericClass(code: string | undefined, status: number | undefined): string {
  if (code?.startsWith("network.") === true) return "network";
  if (status !== undefined && status >= CLIENT_ERROR && status < SERVER_ERROR) return "client";
  return "server";
}

interface KeyRef {
  /** Full catalog key. */
  readonly key: string;
  /** The key without its namespace: `<code>.message`, `<code>.title`, `generic.<class>`. */
  readonly path: string;
  readonly params?: Record<string, unknown> | undefined;
}

interface Renderable {
  readonly kind: AnyProblem["kind"];
  readonly code: string | undefined;
  readonly params: Readonly<Record<string, unknown>>;
  readonly status?: number | undefined;
}

/** A found key as a {@link KeyRef}. */
function ref(env: Env, path: string, params?: Record<string, unknown>): KeyRef | undefined {
  const key = find(env, path);
  return key === undefined ? undefined : { key, path, params };
}

/** Catalog key and args that render `problem` (see the A5 rendering order). */
function messageRef(env: Env, problem: Renderable): KeyRef | undefined {
  const { code, kind } = problem;
  const def = codeDef(env, code);
  if (kind === "known" && def && code !== undefined) {
    const path = `${code}.message`;
    const key = find(env, path);
    if (key !== undefined) {
      // An unknown enum value without an `_other` label falls through to the title or generic copy.
      const params = args(env, def, problem.params);
      if (params !== undefined) return { key, path, params };
    } else if (!isTransportCode(code)) {
      env.report({ kind: "missing-message", code, key: (env.prefixes[0] ?? "") + path });
    }
  }
  if (kind !== "unknown" && code !== undefined) {
    const title = ref(env, `${code}.title`, contextArgs(env));
    if (title !== undefined) return title;
  }
  return ref(env, `generic.${genericClass(code, problem.status ?? def?.status)}`, contextArgs(env));
}

/** The message of `problem` and the key it came from (none for the registry title or fallback). */
function render(env: Env, problem: Renderable): { text: string; ref: KeyRef | undefined } {
  const found = messageRef(env, problem);
  const text = found ? translate(env, found.key, found.params) : "";
  if (text.length > 0) return { text, ref: found };
  return { text: codeDef(env, problem.code)?.title ?? FALLBACK_MESSAGE, ref: undefined };
}

function renderMessage(env: Env, problem: Renderable): string {
  return render(env, problem).text;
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
  const key = find(env, `${problem.code}.${part}`);
  return key === undefined ? undefined : translate(env, key, contextArgs(env));
}

/** Namespace of a full key that `find` returned (the matching prefix without its dot). */
function namespaceOf(env: Env, key: string): string | undefined {
  const prefix = env.prefixes.find((candidate) => key.startsWith(candidate));
  return prefix === undefined ? undefined : prefix.slice(0, -1);
}

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value !== "";

/** A presentation before its surface is narrowed to the registry's. */
type Shown = Omit<Presentation, "surface"> & { surface: string };

/** `presentation` with the `actionHint` hook's hint, message and action (empty text is ignored). */
function hinted(
  env: Env,
  problem: AnyProblem,
  found: KeyRef | undefined,
  presentation: Shown,
): Shown {
  const hint = env.actionHint({
    problem,
    messageKey: found?.path,
    namespace: found === undefined ? undefined : namespaceOf(env, found.key),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The surface is the registry's; the erased internals type it as a string.
    presentation: presentation as Presentation,
    t: (key, values) => translate(env, key, withContext(env, { ...values })),
  });
  if (hint === undefined || typeof hint !== "object") return presentation;
  return {
    ...presentation,
    ...(nonEmpty(hint.hint) ? { hint: hint.hint } : {}),
    ...(nonEmpty(hint.message) ? { message: hint.message } : {}),
    ...(nonEmpty(hint.action) ? { action: hint.action } : {}),
  };
}

function present(env: Env, problem: AnyProblem): Shown {
  const showSupport = needsSupport(problem.code, problem.kind, problem.status);
  const supportKey =
    showSupport && problem.supportId !== undefined ? find(env, "support") : undefined;
  const supportText =
    supportKey === undefined || problem.supportId === undefined
      ? undefined
      : translate(env, supportKey, withContext(env, { id: problem.supportId }));
  const message = render(env, renderable(problem));
  return hinted(env, problem, message.ref, {
    surface: surfaceOf(problem),
    title: optionalText(env, problem, "title"),
    message: message.text,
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
  });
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
  return { code: messageRef(env, problem)?.key ?? `${env.prefixes[0] ?? ""}generic.client` };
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
  for (const prefix of env.prefixes) {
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
      // Error-namespace keys (a generic message from `toFormErrors`) get the context params too.
      const inErrors = env.prefixes.some((prefix) => prefix !== "" && key.startsWith(prefix));
      return translate(env, key, inErrors ? withContext(env, own) : own);
    }
    const decoded = decodeCode(env, code, params);
    return renderMessage(env, { kind: decoded.kind, code, params: decoded.params });
  };
  return Object.assign(translator, {
    dynamic: translator,
    has: (key: string): boolean => codeFromKey(env, key) !== undefined || has(env, key),
  });
}

/** `<name>.` of one error namespace: a name, or a namespace value read under its id. */
function namespacePrefix(intl: ErrorClientIntl, named: ErrorNamespace): string {
  // A namespace value reads under the key the instance stores it at (its id).
  const keyOf: unknown = Reflect.get(intl, NAMESPACE_KEY);
  const name =
    typeof named === "string"
      ? named
      : String(isFn(keyOf) ? Reflect.apply(keyOf, intl, [named]) : "");
  return name.length > 0 ? `${name}.` : "";
}

/** Prefixes of the `namespace` option, in lookup order (`errors.` when it is not set). */
function namespacePrefixes(
  intl: ErrorClientIntl,
  namespace: ErrorNamespaces | undefined,
): readonly string[] {
  const list: readonly ErrorNamespace[] = Array.isArray(namespace)
    ? namespace
    : [namespace ?? "errors"];
  return list.map((named) => namespacePrefix(intl, named));
}

/**
 * Create the client-side error decoder and renderer for a registry. `parse()` turns responses and
 * thrown errors into `known | degraded | unknown` problems with params checked by their declared
 * types; `message()` / `present()` render through the catalog (checked once with `errorMessages`),
 * so call sites need no per-code switch.
 *
 * @param registry - Registry from `defineErrors`.
 * @param options - `intl` plus optional adapters, namespace(s), time zone, support ids, `onIssue`
 *   and `actionHint`, and `context` (required when the registry declares context params).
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
    prefixes: namespacePrefixes(options.intl, options.namespace),
    adapters: options.adapters ?? DEFAULT_ADAPTERS,
    timeZone: options.timeZone,
    // User callbacks never break decoding (a throwing `supportId` falls back to the default).
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Erase the registry generic for the untyped internals.
    supportId: guarded(options.supportId as Env["supportId"] | undefined),
    report: guarded(options.onIssue),
    context: guarded(() => {
      const { context } = options;
      return isFn(context) ? context() : context;
    }),
    actionHint: guarded(options.actionHint as Env["actionHint"] | undefined),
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
 *   `context`, `actionHint`); required when the registry declares context params.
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
