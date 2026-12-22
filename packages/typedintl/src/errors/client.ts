/* oxlint-disable import/max-dependencies -- The client reads the whole decoding pipeline. */
import { isFn, isObj, own, quietly, remapPath } from "@typedintl/shared";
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
  ErrorClientIssue,
  ErrorClientIntl,
  ErrorNamespace,
  ErrorNamespaces,
  FormErrorPayload,
  Presentation,
  RegistryLoader,
  RegistrySourceOf,
  ResponseLike,
  ToFormErrorsOptions,
} from "./client-types.js";
import { createContractCheck } from "./contract-check.js";
import { invokeTranslate } from "./internal.js";
import type { CatalogHasErrorMessages } from "./messages.js";
import { ProblemError } from "./problem-error.js";
import { REGISTRY_BRAND } from "./registry-brand.js";
import {
  formatArgs,
  isTransportCode,
  matchesParam,
  type CodeDef,
  type ErrorParamFormatters,
  type ErrorRegistry,
  type FormatEnv,
  type HasContext,
  type ParamDef,
} from "./registry/index.js";
import { checkDefined } from "./registry/validate.js";
import { isMarkedDecoded } from "./trust.js";
import { guarded } from "./utils.js";

/** Same well-known symbol as `core/intl.ts`: the key a namespace value reads under. */
const NAMESPACE_KEY = Symbol.for("typedintl.namespaceKey");

const FALLBACK_MESSAGE = "Something went wrong.";

/** The end of the HTTP status range (exclusive) that has its own generic copy. */
const STATUS_END = 600;

interface Env extends DecodeEnv {
  readonly intl: ErrorClientIntl;
  /** Every namespace holding error messages, in lookup order (`""` for none). */
  readonly namespaces: readonly string[];
  /** The `timeZone` option, read for each message. */
  readonly timeZone: () => unknown;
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

/** The `timeZone` option's zone, if it gave a string. */
function zoneOf(zone: unknown): string | undefined {
  return typeof zone === "string" ? zone : undefined;
}

function formatEnv(env: Env): FormatEnv {
  return {
    locale: env.intl.getLocale(),
    timeZone: zoneOf(env.timeZone()),
    formatters: env.formatters,
    enumLabel: (enumName, value) => enumLabel(env, enumName, value),
  };
}

/**
 * Message arguments, enum params at their wire value, with the labels of those values and the
 * declared params that were not given (by type).
 */
interface Args {
  readonly args: Record<string, unknown>;
  readonly labels?: ReadonlyMap<string, string | undefined>;
  readonly absent?: ReadonlyMap<string, ParamDef>;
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
  const invalid: string[] = [];
  for (const [name, def] of Object.entries(defs)) {
    const value = own(values, name);
    if (value === undefined || !matchesParam(env.registry, def, value)) invalid.push(name);
    else if (!formatted.absent.has(name)) given[name] = formatted.args[name];
  }
  if (invalid.length > 0) env.report({ kind: "invalid-context", invalid });
  // Missing: the invalid ones and those a formatter hid.
  const missing = Object.keys(defs).filter((name) => !Object.hasOwn(given, name));
  return { args: given, labels: formatted.labels, missing };
}

/**
 * Values for a param of type `type`, to tell whether a message depends on it: a message that does
 * not renders the same with each.
 */
function probes(env: Env, def: ParamDef | undefined): readonly unknown[] {
  const type = def?.type;
  if (type === "integer" || type === "number") return [0, 1, 2];
  if (type === "boolean") return ["true", "false"];
  const values = type === "enum" ? (env.enums[def?.enum ?? ""] ?? []) : [];
  return ["\u0001", "\u0002", ...values];
}

/** The probe values of each param of `defs`, led by its current value in `current`, if given. */
function probeSets(
  env: Env,
  defs: ReadonlyMap<string, ParamDef | undefined>,
  current?: Record<string, unknown>,
): Map<string, readonly unknown[]> {
  return new Map(
    [...defs].map(([name, def]) => {
      const set = probes(env, def);
      // With the current value too, a select case only it picks is seen.
      return [name, current === undefined ? set : [own(current, name), ...set]];
    }),
  );
}

/**
 * The text of `key` with `values` when it depends on none of the params of `names`, else
 * `undefined`: it renders once per probe value and once without the params, and a message that
 * does not depend on them renders the same every time. A render that throws or returns the key
 * (a format that cannot take the probe) counts as depending on them.
 */
function unprinted(
  env: Env,
  key: string,
  values: Record<string, unknown>,
  names: ReadonlyMap<string, readonly unknown[]>,
): string | undefined {
  const sets = [...names];
  const rounds = Math.max(...sets.map(([, set]) => set.length));
  const show = (given: Record<string, unknown>): string | undefined => {
    try {
      const text = translate(env, key, given);
      return text === key ? undefined : text;
    } catch {
      return undefined;
    }
  };
  const absent = { ...values };
  for (const [name] of sets) delete absent[name];
  // Probe renders are checks: they report nothing.
  return quietly(() => {
    const first = show(absent);
    if (first === undefined) return undefined;
    for (let index = 0; index < rounds; index++) {
      const text = show({
        ...values,
        ...Object.fromEntries(
          sets.map(([name, set]) => [name, set[Math.min(index, set.length - 1)]]),
        ),
      });
      if (text !== first) return undefined;
    }
    return first;
  });
}

/** What `key` renders with, or `undefined` when it prints an enum value without a label. */
interface Prepared {
  readonly values: Record<string, unknown>;
  /** Params without a value (missing context params, absent declared params), by definition. */
  readonly unknown: ReadonlyMap<string, ParamDef | undefined>;
}

/**
 * Put the label of each enum `key` prints into `values` (one it only selects on keeps its wire
 * value); `false` when one it prints has no label.
 */
function applyLabels(
  env: Env,
  key: string,
  values: Record<string, unknown>,
  labels: ReadonlyMap<string, string | undefined>,
): boolean {
  for (const [name, label] of labels) {
    if (unprinted(env, key, values, probeSets(env, new Map([[name, undefined]]))) !== undefined)
      continue;
    if (label === undefined) return false;
    values[name] = label;
  }
  return true;
}

function prepare(
  env: Env,
  key: string,
  params: Args | undefined,
  context: ContextArgs | undefined,
): Prepared | undefined {
  const values: Record<string, unknown> = { ...params?.args, ...context?.args };
  for (const labels of [params?.labels, context?.labels]) {
    if (labels !== undefined && !applyLabels(env, key, values, labels)) return undefined;
  }
  return { values, unknown: valueless(env, values, params, context) };
}

/** Params without a value: declared params not sent, and context params the context lacks. */
function valueless(
  env: Env,
  values: Record<string, unknown>,
  params: Args | undefined,
  context: ContextArgs | undefined,
): Map<string, ParamDef | undefined> {
  const unknown = new Map<string, ParamDef | undefined>();
  for (const [name, def] of params?.absent ?? []) {
    if (own(values, name) === undefined) unknown.set(name, def);
  }
  for (const name of context?.missing ?? []) unknown.set(name, env.registry.context?.[name]);
  return unknown;
}

/**
 * The text of `key` with `params` and the context arguments; `undefined` when it prints an enum
 * value that has no label, or uses a param without a value (a context param the context lacks, an
 * optional param or list count that was not sent), so the caller falls back instead of showing a
 * raw value or `{placeholder}`. An enum param the message prints gets its label; one it only
 * selects on keeps its wire value, so an unknown value reaches `other`. Without enum params or
 * params lacking a value it renders once.
 */
function renderKey(
  env: Env,
  key: string,
  params: Args | undefined,
  context: ContextArgs | undefined,
): Rendering | undefined {
  if (params === undefined && context === undefined) return { text: translate(env, key) };
  const prepared = prepare(env, key, params, context);
  if (prepared === undefined) return undefined;
  const { values, unknown } = prepared;
  if (unknown.size === 0) return { text: translate(env, key, values), values };
  const text = unprinted(env, key, values, probeSets(env, unknown));
  if (text === undefined) return undefined;
  // The probes reported nothing: the render that is kept reports as a known problem's does (a
  // message served from the fallback locale reports its miss), and gives the same text.
  const shown = { ...values };
  for (const name of unknown.keys()) delete shown[name];
  return { text: translate(env, key, shown), values };
}

/** A message's text and the values it rendered with. */
interface Rendering {
  readonly text: string;
  readonly values?: Record<string, unknown>;
}

/** The given context params `key` depends on, rendered with `values`. */
function contextUsed(
  env: Env,
  key: string,
  values: Record<string, unknown>,
  context: ContextArgs | undefined,
): string[] {
  const defs = env.registry.context ?? {};
  const given = Object.keys(context?.args ?? {});
  const all = new Map(given.map((name) => [name, defs[name]]));
  if (given.length === 0 || unprinted(env, key, values, probeSets(env, all, values)) !== undefined)
    return [];
  return given.filter((name) => {
    const one = probeSets(env, new Map([[name, defs[name]]]), values);
    return unprinted(env, key, values, one) === undefined;
  });
}

/**
 * Label of an enum value: its own label, else `_other`. A value the registry does not know and no
 * `_other` covers has none (`undefined`): its raw wire text is never shown.
 */
function enumLabel(env: Env, enumName: string, value: string): string | undefined {
  const base = `enums.${enumName}.`;
  const named = find(env, base + value);
  if (named !== undefined) return translate(env, named.key);
  const other = find(env, `${base}_other`);
  if (other !== undefined) return translate(env, other.key, { value });
  return env.enums[enumName]?.includes(value) === true ? value : undefined;
}

/** Message arguments of a code's params. */
function args(env: Env, def: CodeDef, params: Readonly<Record<string, unknown>>): Args {
  return formatArgs(env.registry, def, params, formatEnv(env));
}

/**
 * The generic copy of a problem, most specific first: `generic.<status>` for a 4xx or 5xx status,
 * then its class, `generic.client` / `generic.server` / `generic.network`.
 */
function genericPaths(code: string | undefined, status: number | undefined): readonly string[] {
  if (code?.startsWith("network.") === true) return ["generic.network"];
  if (status === undefined || status < CLIENT_ERROR || status >= STATUS_END)
    return ["generic.server"];
  return [`generic.${status}`, status < SERVER_ERROR ? "generic.client" : "generic.server"];
}

/** The first of `paths` (with `part`, as `<path>.<part>`) that renders. */
function firstPath(
  env: Env,
  paths: readonly string[],
  part: "message" | "title",
  context: ContextArgs | undefined,
): Rendered | undefined {
  for (const path of paths) {
    const rendered = renderPath(env, `${path}.${part}`, undefined, context);
    if (rendered !== undefined) return rendered;
  }
  return undefined;
}

/** The status a problem's generic copy is chosen by: its own, else its code's. */
function statusOf(env: Env, problem: Renderable): number | undefined {
  return problem.status ?? codeDef(env, problem.code)?.status;
}

interface Renderable {
  readonly kind: AnyProblem["kind"];
  readonly code: string | undefined;
  readonly params: Readonly<Record<string, unknown>>;
  readonly status?: number | undefined;
}

/** A rendered message and where it came from (no key for the registry title or the fallback). */
interface Rendered extends Rendering {
  /** The key without its namespace: `<code>.message`, `<code>.title`, `generic.<…>.message`. */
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
    const rendering = renderKey(env, key, params, context);
    if (rendering === undefined) return undefined;
    if (rendering.text.length > 0) return { ...rendering, path, found: { key, namespace } };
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
  if ((problem.kind !== "known" && problem.kind !== "degraded") || !def || code === undefined) {
    return undefined;
  }
  const path = `${code}.message`;
  if (find(env, path) === undefined) {
    if (!isTransportCode(code)) {
      env.report({ kind: "missing-message", code, key: fullKey(env.namespaces[0] ?? "", path) });
    }
    return undefined;
  }
  // A degraded problem's params hold only the valid ones: the missing or ill-typed ones count as
  // absent, so the message shows only when it renders the same without them. A printed value that
  // cannot be shown falls through to the title or generic copy.
  return renderPath(env, path, args(env, def, problem.params), context);
}

/**
 * The message of `problem`: its code's message, its title (unless `titled`: the title is shown
 * apart), the generic copy, then the registry title (unless `titled`) or the built-in fallback.
 */
function render(
  env: Env,
  problem: Renderable,
  context: ContextArgs | undefined,
  titled = false,
): Rendered {
  const { code } = problem;
  const title =
    !titled && problem.kind !== "unknown" && code !== undefined
      ? renderPath(env, `${code}.title`, undefined, context)
      : undefined;
  return (
    codeMessage(env, problem, context) ??
    title ??
    firstPath(env, genericPaths(code, statusOf(env, problem)), "message", context) ?? {
      text: (titled ? undefined : codeDef(env, code)?.title) ?? FALLBACK_MESSAGE,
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

/**
 * Whether the person can only report `problem`: a 5xx, unknown or `internal.unexpected` problem,
 * or one whose own message cannot be shown (missing, its params degraded or unshowable), so a
 * title or generic copy stands in for it. Transport codes have no message of their own.
 */
function onlyReportable(problem: AnyProblem, message: Rendered): boolean {
  const { code } = problem;
  if (needsSupport(code, problem.kind, problem.status)) return true;
  return code !== undefined && !isTransportCode(code) && message.path !== `${code}.message`;
}

/** A presentation before its surface and context names are narrowed to the registry's. */
type Shown = Omit<Presentation, "surface" | "contextUsed"> & {
  surface: string;
  contextUsed?: readonly string[];
};

function present(env: Env, problem: AnyProblem): Shown {
  // The context is read once for the whole presentation.
  const context = contextFor(env);
  const title =
    optionalText(env, problem, "title", context) ??
    firstPath(env, genericPaths(problem.code, statusOf(env, problem)), "title", context)?.text;
  // With a title shown, the message never repeats it: the generic copy stands in instead.
  const message = render(env, renderable(problem), context, title !== undefined);
  const supportText =
    onlyReportable(problem, message) && problem.supportId !== undefined
      ? renderPath(env, "support", { args: { id: problem.supportId } }, context)?.text
      : undefined;
  const used =
    message.found === undefined || message.values === undefined
      ? []
      : contextUsed(env, message.found.key, message.values, context);
  return {
    surface: surfaceOf(problem),
    title,
    message: message.text,
    ...(message.found === undefined
      ? {}
      : { messageKey: message.path, namespace: message.found.namespace }),
    ...(used.length === 0 ? {} : { contextUsed: used }),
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
  return { code: found?.key ?? fullKey(env.namespaces[0] ?? "", "generic.client.message") };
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
      const given = params === undefined ? undefined : { ...params };
      // Error-namespace keys (a generic message from `toFormErrors`) get the context params too;
      // one that uses a context param the context lacks renders nothing, never a `{placeholder}`.
      const inErrors = env.namespaces.some((namespace) => key.startsWith(`${namespace}.`));
      return inErrors
        ? (renderKey(env, key, given && { args: given }, contextFor(env))?.text ?? "")
        : translate(env, key, given);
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

/** Where a client reads its registry from: the value it was given, or what a loader resolved to. */
interface RegistrySource {
  /** The registry; an empty one until a loader's registry arrives (reading starts the load). */
  readonly get: () => ErrorRegistry;
  /** The registry as it is now, without starting a load. */
  readonly peek: () => ErrorRegistry;
  readonly ready: () => boolean;
  /** Loads the registry (once); never rejects. */
  readonly load: () => Promise<void>;
  /** The registry itself when the client was given one (not a loader). */
  readonly fixed: ErrorRegistry | undefined;
  /** Calls `listener` once the registry is loaded. */
  readonly subscribe: (listener: () => void) => () => void;
  /** The contract check, shared by every client of the source: each contract is reported once. */
  readonly checkContract: (header: string | null) => void;
}

const NO_UNSUBSCRIBE = (): void => undefined;

const LOADED = /* @__PURE__ */ Promise.resolve();

const isRegistry = (value: unknown): value is ErrorRegistry =>
  (isObj(value) || isFn(value)) && Reflect.get(value, REGISTRY_BRAND) === true;

/**
 * The registry a loader's module gives: the module itself, its `default` export when that is a
 * registry, else its one registry export. Anything else is a failed load that names the exports.
 */
function registryOf(module: unknown): ErrorRegistry {
  if (isRegistry(module)) return module;
  const exports: Record<string, unknown> = isObj(module) ? module : {};
  if (isRegistry(exports["default"])) return exports["default"];
  const found = Object.keys(exports).filter((name) => isRegistry(exports[name]));
  const [only] = found;
  if (only !== undefined && found.length === 1 && isRegistry(exports[only])) return exports[only];
  throw new TypeError(
    `The loaded module has ${found.length} error registries; its exports: ${Object.keys(exports).join(", ")}`,
  );
}

/** Stands in for the registry of a loader that has not resolved: every code is unknown. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The client reads only these fields.
const EMPTY_REGISTRY = { name: "", version: "", enums: {}, codes: {} } as unknown as ErrorRegistry;

const isLoader = (registry: ErrorRegistry | RegistryLoader): registry is RegistryLoader =>
  typeof registry === "function";

function registrySource(
  registry: ErrorRegistry | RegistryLoader,
  onIssue: ((issue: ErrorClientIssue) => void) | undefined,
): RegistrySource {
  const report = guarded(onIssue);
  // A loader gives a registry, or a module with a registry export.
  const fetchRegistry = async (loader: RegistryLoader): Promise<void> => {
    const fetched = registryOf(await loader());
    // Checked before it is kept: an invalid registry never becomes the client's, and the next
    // `preload()` loads again.
    checkDefined(fetched);
    loaded = fetched;
    for (const listener of listeners) guarded(listener)();
    // Later subscriptions are refused (the registry is loaded): nothing more to call.
    listeners.clear();
  };
  let loaded = isLoader(registry) ? undefined : registry;
  checkDefined(loaded);
  const listeners = new Set<() => void>();
  let pending: Promise<void> | undefined;
  let tried = false;
  const load = (): Promise<void> => {
    tried = true;
    if (isLoader(registry)) {
      pending ??= fetchRegistry(registry).catch((error: unknown) => {
        // The next `preload()` or `parse()` tries again; synchronous calls do not (they would
        // retry a failing import on every render).
        pending = undefined;
        report({ kind: "registry-load-failed", error });
      });
    }
    return pending ?? LOADED;
  };
  return {
    fixed: loaded,
    get: () => {
      if (!tried) void load();
      return loaded ?? EMPTY_REGISTRY;
    },
    peek: () => loaded ?? EMPTY_REGISTRY,
    ready: () => loaded !== undefined,
    load,
    subscribe: (listener) => {
      if (loaded !== undefined) return NO_UNSUBSCRIBE;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    checkContract: createContractCheck(
      {
        get registry() {
          return loaded ?? EMPTY_REGISTRY;
        },
      },
      onIssue,
    ),
  };
}

/**
 * A loader's registry changes once, from the empty stand-in to the loaded one: the client's
 * `registry`, `codes` and `enums` follow it.
 */
function followLoader(env: Env, source: RegistrySource): void {
  if (source.fixed !== undefined) return;
  Object.defineProperties(env, {
    registry: { get: source.get },
    codes: { get: () => source.get().codes },
    enums: { get: () => source.get().enums },
  });
}

function buildClient(
  source: RegistrySource,
  options: CreateErrorClientOptions<ErrorRegistry> & {
    readonly namespace?: ErrorNamespaces | undefined;
    readonly intl: ErrorClientIntl;
  },
  isHeld = false,
): ErrorClient<ErrorRegistry> {
  const report = guarded(options.onIssue);
  const first = source.fixed ?? EMPTY_REGISTRY;
  const env: Env = {
    // A registry given as a value is the same object for the client's life, so the client keeps
    // its `codes` and `enums` and decoding never goes back through the registry.
    registry: first,
    codes: first.codes,
    enums: first.enums,
    intl: options.intl,
    namespaces: namespaceNames(options.intl, options.namespace),
    adapters: options.adapters ?? DEFAULT_ADAPTERS,
    timeZone: guarded(() => {
      const { timeZone } = options;
      return isFn(timeZone) ? timeZone() : timeZone;
    }),
    formatters: options.formatters,
    // User callbacks never break decoding (a throwing `supportId` falls back to the default).
    supportId: guarded(options.supportId),
    // Until a loader's registry arrives every code is unknown: that is not worth a report.
    report: (issue) => {
      if (source.ready()) report(issue);
    },
    checkContract: source.checkContract,
    readContext: guarded(() => {
      const context: unknown = options.context;
      return isFn(context) ? context() : context;
    }),
  };
  followLoader(env, source);
  const decode = (input: unknown): Promise<AnyProblem> =>
    isResponse(input) ? parseResponse(env, input) : Promise.resolve(fromValue(env, input));
  const client = {
    // Reading it never starts the load (spreading or serializing a client would).
    get registry() {
      return source.peek();
    },
    get ready() {
      return source.ready();
    },
    preload: source.load,
    subscribe: source.subscribe,
    parse: (input: unknown): Promise<AnyProblem> =>
      source.ready() ? decode(input) : source.load().then(() => decode(input)),
    from: (input: unknown) => fromValue(env, input),
    is: (problem: unknown, code: string) =>
      isDecodedProblem(problem) && problem.kind === "known" && problem.code === code,
    message: (problem: unknown) => renderMessage(env, renderable(trusted(env, problem))),
    present: (problem: unknown) => present(env, fromValue(env, problem)),
    toFormErrors: (problem: unknown, formOptions?: ToFormErrorsOptions) =>
      toFormErrors(env, fromValue(env, problem), formOptions),
    async throwIfProblem<TResponse extends ResponseLike>(response: TResponse): Promise<TResponse> {
      if (response.ok) return response;
      await source.load();
      throw new ProblemError(
        isResponse(response) ? await parseResponse(env, response) : fromValue(env, response),
      );
    },
    t: createTranslator(env),
  };
  // A client of a loader has a held sibling for server renders and hydration (see `HOLD`).
  if (source.fixed === undefined && !isHeld) {
    let held: unknown;
    Object.defineProperty(client, HOLD, {
      value: () => {
        if (held === undefined) {
          const { held: heldSource, release } = holdSource(source);
          held = buildClient(heldSource, options, true);
          Object.defineProperty(held, RELEASE, { value: release });
        }
        return held;
      },
    });
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The erased implementation has the runtime shape of ErrorClient.
  return client as unknown as ErrorClient<ErrorRegistry>;
}

/**
 * Well-known symbol read by `useErrorClient` (providers/react/error-client-hook.ts): on a client
 * of a loader, a function giving a sibling client that reads as if the registry had not arrived,
 * whether or not it has. The hook uses it on the server and while hydrating, so the first browser
 * render matches the server's whatever either has loaded by then.
 */
const HOLD = Symbol.for("typedintl.hold");
/** On a held client: a function that makes it follow the real one (hydration is over). */
const RELEASE = Symbol.for("typedintl.release");

/**
 * The source of a held client, and the function that releases it. Once released (the hook calls
 * it when hydration is over, or a `parse()` or `throwIfProblem()` has waited for the load) the
 * held client reads the real registry, so a client a component kept from a hydrating render gives
 * real results afterwards.
 */
function holdSource(source: RegistrySource): {
  readonly held: RegistrySource;
  readonly release: () => void;
} {
  let released = false;
  const release = (): void => {
    released = true;
  };
  return {
    release,
    held: {
      fixed: undefined,
      // Reading still starts the load, as the real client's does.
      get: () => {
        const registry = source.get();
        return released ? registry : EMPTY_REGISTRY;
      },
      peek: () => (released ? source.peek() : EMPTY_REGISTRY),
      ready: () => released && source.ready(),
      load: () =>
        source.load().then(() => {
          release();
          return undefined;
        }),
      subscribe: source.subscribe,
      checkContract: source.checkContract,
    },
  };
}

/**
 * Create the client-side error decoder and renderer for a registry. `parse()` turns responses and
 * thrown errors into `known | degraded | unknown` problems with params checked by their declared
 * types; `message()` / `present()` render through the catalog (checked once with `errorMessages`),
 * so call sites need no per-code switch.
 *
 * Pass the registry as a loader (`() => import("./api-errors")`) to keep it out of the app's
 * first load: the module is fetched on the first `parse()` (or `preload()`), `parse()` waits for
 * it, and the types come from the module. See {@link ErrorClient.preload} for what the
 * synchronous methods return before it arrives.
 *
 * @param registry - Registry from `defineErrors`, or a loader of it (or of a module with one
 *   registry export).
 * @param options - `intl` plus optional adapters, namespace(s), time zone, support ids, `onIssue`
 *   and `context` (required when the registry declares context params).
 * @returns The error client.
 * @example
 * ```ts
 * const errors = createErrorClient(apiErrors, { intl });
 * const problem = await errors.parse(response);
 * toast(errors.present(problem).message);
 * ```
 * @example
 * ```ts
 * // The registry is fetched when the first error arrives, not at startup.
 * const errors = createErrorClient(() => import("./api-errors"), { intl });
 * ```
 */
export function createErrorClient<
  TSource extends ErrorRegistry | RegistryLoader,
  TIntl extends ErrorClientIntl,
  const TNamespace extends ErrorNamespaces = "errors",
>(
  registry: TSource,
  options: CreateErrorClientOptions<RegistrySourceOf<TSource>> & {
    readonly namespace?: TNamespace | undefined;
    // The typed catalog's `errors` section is checked; messages read from other namespaces are
    // checked where the namespaces are bound (`defineI18n({ errors })`) and by `typedintl check`.
    readonly intl: TIntl &
      ([TNamespace] extends ["errors"]
        ? CatalogHasErrorMessages<TIntl, RegistrySourceOf<TSource>>
        : unknown);
  },
): ErrorClient<RegistrySourceOf<TSource>>;
export function createErrorClient(
  registry: ErrorRegistry | RegistryLoader,
  options: Parameters<typeof buildClient>[1],
): ErrorClient<ErrorRegistry> {
  return buildClient(registrySource(registry, options.onIssue), options);
}

/**
 * Bind a registry to error-client options for `defineI18n({ errors })`, which then checks the
 * default catalog's errors section against the registry and exposes `i18n.errors` (and
 * `i18n.forLocale(locale).errors`) as clients bound to the instance. A loader
 * (`() => import("./api-errors")`) binds a registry fetched on first use, loaded once for every
 * client of the binding.
 *
 * @param registry - Registry from `defineErrors`, or a loader of it (or of a module with one
 *   registry export).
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
  TSource extends ErrorRegistry | RegistryLoader,
  const TNamespace extends ErrorNamespaces = "errors",
>(
  registry: TSource,
  ...[options]: HasContext<RegistrySourceOf<TSource>> extends true
    ? [
        options: CreateErrorClientOptions<RegistrySourceOf<TSource>> & {
          readonly namespace?: TNamespace | undefined;
        },
      ]
    : [
        options?: CreateErrorClientOptions<RegistrySourceOf<TSource>> & {
          readonly namespace?: TNamespace | undefined;
        },
      ]
): ErrorBinding<RegistrySourceOf<TSource>, TNamespace>;
export function bindErrors(
  registry: ErrorRegistry | RegistryLoader,
  options?: Omit<Parameters<typeof buildClient>[1], "intl">,
): ErrorBinding<ErrorRegistry, ErrorNamespaces> {
  const source = registrySource(registry, options?.onIssue);
  return {
    // Reading the binding (`defineI18n` and `createReactI18n` do) never starts the load.
    get registry() {
      return source.peek();
    },
    namespace: options?.namespace,
    create: (intl) => buildClient(source, { ...options, intl }),
  };
}
