import {
  TRANSPORT_CODES,
  toRegistryJson,
  validateRegistry,
  type RegistryJson,
} from "@typedintl/core/errors";
import { isObj } from "@typedintl/shared";
import type { LocaleCatalog } from "../catalog/catalog.js";
import { loadRegistryFile } from "../codegen/generate.js";
import type { CheckRuleId, Diagnostic, SourceProvider } from "../types.js";

/** Codes, their params (`true` when optional) and enums of a loaded error registry. */
export interface ErrorContract {
  /** Registry file, relative to the project root. */
  readonly file: string;
  /** Catalog namespaces holding the error messages, in lookup order, e.g. `["errors"]`. */
  readonly namespaces: readonly string[];
  /** Param names of every code, mapped to `true` when the param is optional. */
  readonly codes: ReadonlyMap<string, ReadonlyMap<string, boolean>>;
  /** Enum values by enum name. */
  readonly enums: ReadonlyMap<string, readonly string[]>;
  /** Context params (filled in by the client) by name, with their types. */
  readonly context: ReadonlyMap<string, string>;
  /** The validated registry's canonical projection (for `--render-errors`). */
  readonly registry: RegistryJson;
}

type EmitError = (
  rule: CheckRuleId,
  defaultSeverity: "error" | "warning" | "info",
  diagnostic: Omit<Diagnostic, "rule" | "severity">,
) => void;

/** What the error rules read from a check run. */
export interface ErrorRuleContext {
  readonly defaultLocale: string;
  readonly catalogs: ReadonlyMap<string, LocaleCatalog>;
  readonly locales: readonly string[];
  readonly emit: EmitError;
}

/** One ICU argument of a message and how it is formatted. */
export interface IcuArgUsage {
  /** Argument name. */
  readonly name: string;
  /** `plain` for `{x}`; else the ICU argument type. */
  readonly kind: "plain" | "number" | "date" | "time" | "plural" | "selectordinal" | "select";
  /** Case keys of `plural`, `selectordinal` and `select`. */
  readonly cases?: readonly string[] | undefined;
}

/** Placeholders of one parsed message. */
interface MessageParams {
  readonly params: ReadonlySet<string>;
  /** ICU arguments with their formatting (absent for simple and i18next syntax). */
  readonly args?: readonly IcuArgUsage[] | undefined;
}

const NUMERIC_KINDS: ReadonlySet<string> = new Set(["plain", "number", "plural", "selectordinal"]);
const BOOLEAN_CASES: ReadonlySet<string> = new Set(["true", "false", "other"]);

/** Why a number param's formatting does not fit (`undefined`: it fits). */
function numberMismatch(param: string, arg: IcuArgUsage, usage: string): string | undefined {
  const name = `{${arg.name}}`;
  if (NUMERIC_KINDS.has(arg.kind)) return undefined;
  if (arg.kind === "select") {
    return `${param}: select matches strings, so a number only ever reaches "other". Use plural (exact cases such as =0) or selectordinal, or ${name}`;
  }
  return `${param}: use ${name}, {${arg.name}, number}, plural or selectordinal, not ${usage}`;
}

/**
 * Why an argument's formatting does not fit its param type (`undefined`: it fits). Numbers allow
 * `{n}`, `{n, number}`, `plural` and `selectordinal`; strings `{s}` and `select`; booleans a
 * `select` over `true` / `false` / `other`; enums `{e}` (their label) or a `select` over their
 * values and `other` (the wire value). Every other type reaches messages as a pre-formatted string
 * (list, date, money, ...) and only fits `{x}`.
 */
function argMismatch(def: ParamJson, arg: IcuArgUsage): string | undefined {
  const { type } = def;
  const name = `{${arg.name}}`;
  const usage = arg.kind === "plain" ? name : `{${arg.name}, ${arg.kind}}`;
  const param = `${name} is ${/^[aeiou]/u.test(type) ? "an" : "a"} ${type} param`;
  if (type === "integer" || type === "number") return numberMismatch(param, arg, usage);
  if (type === "string") {
    if (arg.kind === "plain" || arg.kind === "select") return undefined;
    return `${param}: use ${name} or select, not ${usage}`;
  }
  if (type === "boolean") {
    // Worded as the types word it: `{flag}` shows the user "true" or "false".
    if (arg.kind !== "select") {
      return `uses ${name} but boolean params arrive as "true" | "false": write {${arg.name}, select, true {…} false {…} other {…}}`;
    }
    const extra = (arg.cases ?? []).filter((key) => !BOOLEAN_CASES.has(key));
    if (extra.length === 0) return undefined;
    return `${param}: use a select over true, false and other, not the case(s) ${extra.join(", ")}`;
  }
  if (type === "enum") return enumMismatch(def, arg, { name, usage, param });
  if (arg.kind === "plain") return undefined;
  return `${param}, passed to messages as a formatted string: use ${name}, not ${usage}`;
}

/** Why an enum argument does not fit: a select over other cases than its values, or a format. */
function enumMismatch(
  def: ParamJson,
  arg: IcuArgUsage,
  text: { readonly name: string; readonly usage: string; readonly param: string },
): string | undefined {
  if (arg.kind === "plain") return undefined;
  if (arg.kind !== "select") {
    return `${text.param}: use ${text.name} (its label) or a select over its values, not ${text.usage}`;
  }
  const values = new Set(def.values);
  const extra = (arg.cases ?? []).filter((key) => key !== "other" && !values.has(key));
  if (extra.length === 0) return undefined;
  return `${text.param}: a select over it takes the values of enum "${def.enum ?? ""}" and other, not the case(s) ${extra.join(", ")}`;
}

/** What the rules read of one param: its type, its enum and that enum's values. */
interface ParamJson {
  readonly type: string;
  /** Enum name (`enum` params; for lists, of the items). */
  readonly enum?: string | undefined;
  /** Values of that enum. */
  readonly values?: readonly string[] | undefined;
  /** Item definition (`list` params). */
  readonly of?: unknown;
  /** Field definitions (`object` items). */
  readonly fields?: unknown;
}

function toParamJson(contract: ErrorContract, raw: unknown): ParamJson | undefined {
  if (!isObj(raw) || typeof raw["type"] !== "string") return undefined;
  const name = typeof raw["enum"] === "string" ? raw["enum"] : undefined;
  return {
    type: raw["type"],
    enum: name,
    values: name === undefined ? undefined : contract.enums.get(name),
    of: raw["of"],
    fields: raw["fields"],
  };
}

const COUNT_SUFFIX = "Count";

/**
 * The list param `name` counts: every list param `x` offers its length as `{xCount}`, unless the
 * code declares a param of that name.
 */
function countedList(contract: ErrorContract, code: string, name: string): string | undefined {
  const params = contract.codes.get(code);
  if (params === undefined || params.has(name) || !name.endsWith(COUNT_SUFFIX)) return undefined;
  const list = name.slice(0, -COUNT_SUFFIX.length);
  return codeParamJson(contract, code, list)?.type === "list" ? list : undefined;
}

function codeParamJson(contract: ErrorContract, code: string, name: string): ParamJson | undefined {
  const codes = contract.registry["codes"];
  const def = isObj(codes) ? codes[code] : undefined;
  const params = isObj(def) ? def["params"] : undefined;
  return toParamJson(contract, isObj(params) ? params[name] : undefined);
}

/**
 * Definition of a code's param (a list's count is an integer), else of the context param of that
 * name, in the canonical registry.
 */
function paramJson(contract: ErrorContract, code: string, name: string): ParamJson | undefined {
  const own = codeParamJson(contract, code, name);
  if (own !== undefined) return own;
  if (countedList(contract, code, name) !== undefined) return { type: "integer" };
  const context = contract.registry["context"];
  return toParamJson(contract, isObj(context) ? context[name] : undefined);
}

/**
 * The enum whose labels printing a param of definition `def` shows: an enum param's, a list of
 * enums', or a list of objects' whose first field (the one rendered) is one.
 */
function labelledEnum(contract: ErrorContract, def: ParamJson | undefined): string | undefined {
  if (def?.type === "enum") return def.enum;
  if (def?.type === "list") return labelledEnum(contract, toParamJson(contract, def.of));
  if (def?.type === "object" && isObj(def.fields)) {
    const [first] = Object.values(def.fields);
    return labelledEnum(contract, toParamJson(contract, first));
  }
  return undefined;
}

const CODE_PARTS: ReadonlySet<string> = new Set(["message", "title", "action"]);
const TRANSPORT: ReadonlySet<string> = new Set(Object.keys(TRANSPORT_CODES));

function readCodes(raw: unknown): Map<string, ReadonlyMap<string, boolean>> {
  const codes = new Map<string, ReadonlyMap<string, boolean>>();
  for (const [code, def] of Object.entries(isObj(raw) ? raw : {})) {
    const params = new Map<string, boolean>();
    const defs = isObj(def) && isObj(def["params"]) ? def["params"] : {};
    for (const [name, param] of Object.entries(defs)) {
      params.set(name, isObj(param) && param["optional"] === true);
    }
    codes.set(code, params);
  }
  return codes;
}

function readContext(raw: unknown): Map<string, string> {
  const context = new Map<string, string>();
  for (const [name, def] of Object.entries(isObj(raw) ? raw : {})) {
    if (isObj(def) && typeof def["type"] === "string") context.set(name, def["type"]);
  }
  return context;
}

function readEnums(raw: unknown): Map<string, readonly string[]> {
  const enums = new Map<string, readonly string[]>();
  for (const [name, values] of Object.entries(isObj(raw) ? raw : {})) {
    if (Array.isArray(values)) {
      enums.set(
        name,
        values.filter((value): value is string => typeof value === "string"),
      );
    }
  }
  return enums;
}

/**
 * Load `errors.registry` for `typedintl check`. Load failures and registry issues are reported as
 * `error-registry-invalid`, and the error rules are then skipped.
 *
 * @param sources - Project file access.
 * @param settings - One registry of the config's `errors`, with its namespaces.
 * @param emit - Diagnostic sink.
 * @returns The contract, or `undefined` when it could not be loaded or is invalid.
 */
export async function loadErrorContract(
  sources: SourceProvider,
  settings: { readonly registry: string; readonly namespaces: readonly string[] },
  emit: EmitError,
): Promise<ErrorContract | undefined> {
  const file = settings.registry;
  let raw: unknown;
  try {
    raw = await loadRegistryFile(sources, file);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    emit("error-registry-invalid", "error", {
      file,
      message: `Cannot load error registry ${file}: ${reason}`,
    });
    return undefined;
  }
  const issues = validateRegistry(raw);
  for (const issue of issues) {
    emit("error-registry-invalid", "error", {
      file,
      message: `Invalid error registry ${file}: ${issue.path}: ${issue.message}`,
    });
  }
  if (issues.length > 0) return undefined;
  const json = toRegistryJson(raw);
  return {
    file,
    namespaces: settings.namespaces,
    codes: readCodes(json["codes"]),
    enums: readEnums(json["enums"]),
    context: readContext(json["context"]),
    registry: json,
  };
}

/** {@link sectionFile} results by catalog and prefix: one leaf scan per locale, not per key. */
const sectionFiles = new WeakMap<LocaleCatalog, Map<string, string | undefined>>();

/** Catalog file holding the error section of `catalog`, else its first file. */
function sectionFile(catalog: LocaleCatalog, prefix: string): string | undefined {
  let byPrefix = sectionFiles.get(catalog);
  if (byPrefix === undefined) {
    byPrefix = new Map();
    sectionFiles.set(catalog, byPrefix);
  }
  if (byPrefix.has(prefix)) return byPrefix.get(prefix);
  let file = catalog.files[0];
  for (const [key, leaf] of catalog.leaves) {
    if (key.startsWith(prefix)) {
      file = leaf.file;
      break;
    }
  }
  byPrefix.set(prefix, file);
  return file;
}

/** `<namespace>.` (`""` for the whole catalog). */
const prefixOf = (namespace: string): string => (namespace.length > 0 ? `${namespace}.` : "");

/** Whether `catalog` has a non-empty message at `key` (an empty one counts as missing, as at run time). */
const hasText = (catalog: LocaleCatalog, key: string): boolean =>
  (catalog.leaves.get(key)?.value ?? "") !== "";

/** Full key of `path` in the first of the contract's namespaces that `catalog` has it in. */
function locate(
  contract: ErrorContract,
  catalog: LocaleCatalog | undefined,
  path: string,
): string | undefined {
  if (catalog === undefined) return undefined;
  for (const namespace of contract.namespaces) {
    const key = prefixOf(namespace) + path;
    if (hasText(catalog, key)) return key;
  }
  return undefined;
}

/** `path` under the contract's first namespace: where a missing key belongs. */
const firstKey = (contract: ErrorContract, path: string): string =>
  prefixOf(contract.namespaces[0] ?? "") + path;

/** Every key `path` may take, one per namespace of the contract. */
const keysOf = (contract: ErrorContract, path: string): string[] =>
  contract.namespaces.map((namespace) => prefixOf(namespace) + path);

/**
 * Report `path` (under the error namespaces) in every locale that lacks it in all of them, unless
 * the default locale has it (then `missing-key` already reports the other locales).
 */
function requireKey(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  rule: "error-message-missing" | "error-enum-label-missing" | "error-generic-missing",
  what: { readonly path: string; readonly message: (locale: string, key: string) => string },
): void {
  if (locate(contract, ctx.catalogs.get(ctx.defaultLocale), what.path) !== undefined) return;
  // Without generic copy the client still falls back to the registry title: a warning.
  const severity = rule === "error-generic-missing" ? "warning" : "error";
  const key = firstKey(contract, what.path);
  for (const locale of ctx.locales) {
    const catalog = ctx.catalogs.get(locale);
    if (catalog === undefined || locate(contract, catalog, what.path) !== undefined) continue;
    ctx.emit(rule, severity, {
      locale,
      key,
      file: sectionFile(catalog, prefixOf(contract.namespaces[0] ?? "")) ?? contract.file,
      message: what.message(locale, key),
    });
  }
}

/**
 * Enums whose labels a message of `locale` shows: a code param (or list item) a message prints,
 * or a context param any message, title, action or generic copy prints. An enum a message only
 * selects on reaches it as its wire value and needs no label.
 */
function printedEnums(
  contract: ErrorContract,
  meta: ReadonlyMap<string, MessageParams>,
): Set<string> {
  const names = new Set<string>();
  const scan = (key: string, code: string | undefined): void => {
    const parsed = meta.get(key);
    if (parsed === undefined) return;
    // Without ICU arguments (simple, i18next) every placeholder is printed.
    const uses = parsed.args ?? [...parsed.params].map((name) => ({ name, kind: "plain" }));
    for (const { name, kind } of uses) {
      const def =
        code === undefined
          ? toParamJson(contract, contextJson(contract)[name])
          : paramJson(contract, code, name);
      const label = labelledEnum(contract, def);
      if (label !== undefined && (kind !== "select" || def?.type !== "enum")) names.add(label);
    }
  };
  for (const code of contract.codes.keys()) {
    for (const key of keysOf(contract, `${code}.message`)) scan(key, code);
    for (const part of ["title", "action"]) {
      for (const key of keysOf(contract, `${code}.${part}`)) scan(key, undefined);
    }
  }
  for (const key of meta.keys()) if (isGenericKey(contract, key)) scan(key, undefined);
  for (const key of keysOf(contract, "support")) scan(key, undefined);
  return names;
}

const contextJson = (contract: ErrorContract): Record<string, unknown> => {
  const context = contract.registry["context"];
  return isObj(context) ? context : {};
};

function checkMissing(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  parsedByLocale: ReadonlyMap<string, ReadonlyMap<string, MessageParams>>,
): void {
  for (const code of contract.codes.keys()) {
    if (TRANSPORT.has(code)) continue;
    requireKey(ctx, contract, "error-message-missing", {
      path: `${code}.message`,
      message: (locale, key) => `Error code "${code}" has no message "${key}" in "${locale}".`,
    });
  }
  const printed = new Map(
    [...parsedByLocale].map(([locale, meta]) => [locale, printedEnums(contract, meta)]),
  );
  for (const [name, values] of contract.enums) {
    // Only the locales whose messages print the enum need its labels.
    const locales = ctx.locales.filter((locale) => printed.get(locale)?.has(name) === true);
    if (locales.length === 0) continue;
    for (const value of values) {
      requireKey({ ...ctx, locales }, contract, "error-enum-label-missing", {
        path: `enums.${name}.${value}`,
        message: (locale, key) =>
          `Enum "${name}" has no label for "${value}" ("${key}") in "${locale}", whose messages print it.`,
      });
    }
  }
}

/** Catalog keys `message(problem)` and `present(problem)` fall back to. */
const GENERIC_KEYS = [
  "generic.client.message",
  "generic.server.message",
  "generic.network.message",
  "support",
];

/** Generic copy: a status class's, or a 4xx or 5xx status's (tried first), message or title. */
const GENERIC_RE = /^generic\.(?:client|server|network|[45]\d\d)\.(?:message|title)$/u;

/** Generic copy as a string under its key, the form before `{ message, title }`. */
const GENERIC_STRING_RE = /^generic\.(?:client|server|network|[45]\d\d)$/u;

function checkGeneric(ctx: ErrorRuleContext, contract: ErrorContract): void {
  for (const rest of GENERIC_KEYS) {
    requireKey(ctx, contract, "error-generic-missing", {
      path: rest,
      message: (locale, key) =>
        `"${key}" is missing in "${locale}": problems without a message (unknown codes, ${rest === "support" ? "support ids" : "fallbacks"}) need it.`,
    });
  }
}

/** Whether catalog key `key` is generic copy in one of the contract's namespaces. */
function isGenericKey(contract: ErrorContract, key: string): boolean {
  return contract.namespaces.some((namespace) => {
    const prefix = prefixOf(namespace);
    return key.startsWith(prefix) && GENERIC_RE.test(key.slice(prefix.length));
  });
}

/**
 * Generic copy stands in for any problem, so it uses context params only, each as its type allows
 * (a select on a boolean or enum takes only its values).
 */
function checkGenericParams(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  locale: string,
  meta: ReadonlyMap<string, MessageParams>,
): void {
  const catalog = ctx.catalogs.get(locale);
  for (const [key, leaf] of catalog?.leaves ?? []) {
    if (!isGenericKey(contract, key)) continue;
    checkContextArgs(ctx, contract, { locale, key, leaf, meta });
    const used = [...(meta.get(key)?.params ?? [])].filter((name) => !contract.context.has(name));
    if (used.length === 0) continue;
    ctx.emit("error-title-has-params", "error", {
      locale,
      key,
      file: leaf.file,
      line: leaf.line,
      column: leaf.column,
      message: `"${key}" (${locale}) uses {${used.join("}, {")}}; generic copy stands in for any problem, so it uses context params only.`,
    });
  }
}

/**
 * The context params of a title, action, generic message or support text, each as its type allows (a select on a
 * boolean or enum takes only its values).
 */
function checkContextArgs(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  message: {
    readonly locale: string;
    readonly key: string;
    readonly leaf: { readonly file: string; readonly line: number; readonly column: number };
    readonly meta: ReadonlyMap<string, MessageParams>;
  },
): void {
  const { locale, key, leaf, meta } = message;
  const at = { locale, key, file: leaf.file, line: leaf.line, column: leaf.column };
  const args = (meta.get(key)?.args ?? []).filter((arg) => contract.context.has(arg.name));
  // No code: only context params resolve.
  checkArgTypes(ctx, contract, { code: "", at, args });
}

/**
 * Titles and actions render without code params (degraded problems have none): context params
 * only, each as its type allows.
 */
function checkTitleParams(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  locale: string,
  meta: ReadonlyMap<string, MessageParams>,
): void {
  checkGenericParams(ctx, contract, locale, meta);
  const catalog = ctx.catalogs.get(locale);
  // The support text takes `{id}` and context params; the context ones as their types allow.
  for (const key of keysOf(contract, "support")) {
    const leaf = catalog?.leaves.get(key);
    if (leaf !== undefined) checkContextArgs(ctx, contract, { locale, key, leaf, meta });
  }
  for (const code of contract.codes.keys()) {
    for (const part of ["title", "action"]) {
      for (const key of keysOf(contract, `${code}.${part}`)) {
        const leaf = catalog?.leaves.get(key);
        if (leaf === undefined) continue;
        checkContextArgs(ctx, contract, { locale, key, leaf, meta });
        const used = [...(meta.get(key)?.params ?? [])].filter(
          (name) => !contract.context.has(name),
        );
        if (used.length === 0) continue;
        ctx.emit("error-title-has-params", "error", {
          locale,
          key,
          file: leaf.file,
          line: leaf.line,
          column: leaf.column,
          message: `"${key}" (${locale}) uses {${used.join("}, {")}}; a ${part} renders without params${contract.context.size > 0 ? " (context params aside)" : ""}.`,
        });
      }
    }
  }
}

/** An action in some locale but not in the default one (when the default has it, `missing-key` reports). */
function checkActionParity(ctx: ErrorRuleContext, contract: ErrorContract): void {
  const base = ctx.catalogs.get(ctx.defaultLocale);
  if (base === undefined) return;
  for (const code of contract.codes.keys()) {
    if (locate(contract, base, `${code}.action`) !== undefined) continue;
    for (const key of keysOf(contract, `${code}.action`)) {
      for (const locale of ctx.locales) {
        const leaf = ctx.catalogs.get(locale)?.leaves.get(key);
        if (leaf === undefined) continue;
        ctx.emit("error-action-parity", "error", {
          locale,
          key,
          file: leaf.file,
          line: leaf.line,
          column: leaf.column,
          message: `"${key}" exists in "${locale}" but not in "${ctx.defaultLocale}": an action exists in every locale or in none.`,
        });
      }
    }
  }
}

/** Why `rest` (a key under an error namespace, without it) matches nothing in the registry, or `undefined`. */
function orphanReason(contract: ErrorContract, key: string, rest: string): string | undefined {
  if (rest === "support" || rest.startsWith("enums.")) return undefined;
  if (rest.startsWith("generic.")) {
    if (GENERIC_RE.test(rest)) return undefined;
    return GENERIC_STRING_RE.test(rest)
      ? `"${key}" is generic copy in the 0.5 string form: move it to "${key}.message".`
      : `"${key}" is not generic copy: write generic.<client, server, network or a 4xx/5xx status>.<message or title>.`;
  }
  const dot = rest.lastIndexOf(".");
  if (dot < 0) return `"${key}" is not a message, title or action of an error code.`;
  const code = rest.slice(0, dot);
  if (!contract.codes.has(code)) {
    return `"${key}" is a message for "${code}", which is not a code of the error registry.`;
  }
  const part = rest.slice(dot + 1);
  return CODE_PARTS.has(part)
    ? undefined
    : `"${key}" is not a message, title or action of error code "${code}".`;
}

/** A key under an error namespace that no registry reading that namespace knows. */
function checkOrphans(ctx: ErrorRuleContext, contracts: readonly ErrorContract[]): void {
  const base = ctx.catalogs.get(ctx.defaultLocale);
  if (base === undefined) return;
  const readers = new Map<string, ErrorContract[]>();
  for (const contract of contracts) {
    // The whole catalog (`""`) holds other words too: its keys are not checked.
    for (const namespace of contract.namespaces.filter((name) => name.length > 0)) {
      readers.set(namespace, [...(readers.get(namespace) ?? []), contract]);
    }
  }
  for (const [key, leaf] of base.leaves) {
    const at = {
      locale: ctx.defaultLocale,
      key,
      file: leaf.file,
      line: leaf.line,
      column: leaf.column,
    };
    for (const [namespace, list] of readers) {
      const prefix = prefixOf(namespace);
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const reasons = list.map((contract) => orphanReason(contract, key, rest));
      const reason = reasons.includes(undefined) ? undefined : reasons[0];
      if (reason !== undefined)
        ctx.emit("error-message-orphan", "warning", { ...at, message: reason });
    }
  }
}

/**
 * A message, in any locale, that an earlier namespace of a contract also has: the client reads
 * the earlier one, so it is never shown.
 */
function checkShadows(ctx: ErrorRuleContext, contracts: readonly ErrorContract[]): void {
  const reported = new Set<string>();
  for (const contract of contracts) {
    const prefixes = contract.namespaces.map(prefixOf);
    for (const locale of ctx.locales) {
      const catalog = ctx.catalogs.get(locale);
      if (catalog === undefined) continue;
      for (const [key, leaf] of catalog.leaves) {
        const index = prefixes.findIndex((prefix) => prefix !== "" && key.startsWith(prefix));
        if (index <= 0 || leaf.value === "" || reported.has(`${locale}\0${key}`)) continue;
        const rest = key.slice(prefixes[index]?.length ?? 0);
        const earlier = prefixes.slice(0, index).find((prefix) => hasText(catalog, prefix + rest));
        if (earlier === undefined) continue;
        reported.add(`${locale}\0${key}`);
        ctx.emit("error-message-orphan", "warning", {
          locale,
          key,
          file: leaf.file,
          line: leaf.line,
          column: leaf.column,
          message: `"${key}" (${locale}) is never shown: "${earlier + rest}" comes first in the error namespaces.`,
        });
      }
    }
  }
}

function checkArgTypes(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  message: {
    readonly code: string;
    readonly at: Omit<Diagnostic, "rule" | "severity" | "message">;
    readonly args: readonly IcuArgUsage[];
  },
): void {
  const reported = new Set<string>();
  const report = (reason: string): void => {
    if (reported.has(reason)) return;
    reported.add(reason);
    ctx.emit("error-param-type-mismatch", "error", {
      ...message.at,
      // A reason worded as the types word it (`uses {flag} but …`) follows the key as theirs does.
      message: `"${String(message.at.key)}" (${String(message.at.locale)})${reason.startsWith("uses ") ? " " : ": "}${reason}.`,
    });
  };
  const printed = new Set<string>();
  const selected = new Set<string>();
  for (const arg of message.args) {
    const def = paramJson(contract, message.code, arg.name);
    if (def === undefined) continue;
    const reason = argMismatch(def, arg);
    if (reason !== undefined) report(reason);
    if (def.type !== "enum") continue;
    (arg.kind === "select" ? selected : printed).add(arg.name);
  }
  // One value reaches both uses: the label (printed) or the wire value (selected on), not both.
  for (const name of selected) {
    if (!printed.has(name)) continue;
    report(
      `{${name}} is an enum param both printed and selected on: a select sees its wire value and printing it shows its label, so do one`,
    );
  }
}

function checkLocaleParams(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  locale: string,
  meta: ReadonlyMap<string, MessageParams>,
): void {
  const catalog = ctx.catalogs.get(locale);
  for (const [code, params] of contract.codes) {
    for (const key of keysOf(contract, `${code}.message`)) {
      checkMessageParams(ctx, contract, {
        code,
        params,
        key,
        locale,
        leaf: catalog?.leaves.get(key),
        meta,
      });
    }
  }
}

function checkMessageParams(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  message: {
    readonly code: string;
    readonly params: ReadonlyMap<string, boolean>;
    readonly key: string;
    readonly locale: string;
    readonly leaf:
      | { readonly file: string; readonly line: number; readonly column: number }
      | undefined;
    readonly meta: ReadonlyMap<string, MessageParams>;
  },
): void {
  const { code, params, key, locale, leaf, meta } = message;
  const used = meta.get(key)?.params;
  if (leaf === undefined || used === undefined) return;
  const at = { locale, key, file: leaf.file, line: leaf.line, column: leaf.column };
  checkArgTypes(ctx, contract, { code, at, args: meta.get(key)?.args ?? [] });
  for (const param of used) {
    const list = countedList(contract, code, param);
    // A list's count is as optional as its list.
    const optional = params.get(list ?? param);
    if (optional === undefined && contract.context.has(param)) continue;
    if (optional === undefined) {
      ctx.emit("error-param-undeclared", "error", {
        ...at,
        message: `"${key}" (${locale}) uses {${param}}, which is not a param of error code "${code}".`,
      });
    } else if (optional) {
      ctx.emit("error-param-optional-in-message", "error", {
        ...at,
        message: `"${key}" (${locale}) uses the optional param {${param}}; a message may only use required params.`,
      });
    }
  }
}

/**
 * Error-contract rules of `typedintl check`: every non-transport code has a message, and every
 * value of an enum a locale's messages print a label there (`error-message-missing`,
 * `error-enum-label-missing`), in one of the contract's namespaces; messages exist only for
 * registry codes and are not shadowed by an earlier namespace (`error-message-orphan`), and
 * messages use only declared, required params, a list's `{xCount}` or context params
 * (`error-param-undeclared`, `error-param-optional-in-message`) formatted as their declared type
 * allows (`error-param-type-mismatch`), the generic copy exists (`error-generic-missing`),
 * titles and actions take no params but context params (`error-title-has-params`) and an action
 * exists in every locale or none (`error-action-parity`).
 *
 * @param ctx - Catalogs, locales and the diagnostic sink.
 * @param contracts - The loaded registries (a key under a namespace two registries share is an
 *   orphan only when neither knows it).
 * @param parsedByLocale - Placeholders of every message, by locale and key.
 */
export function checkErrorMessages(
  ctx: ErrorRuleContext,
  contracts: readonly ErrorContract[],
  parsedByLocale: ReadonlyMap<string, ReadonlyMap<string, MessageParams>>,
): void {
  checkOrphans(ctx, contracts);
  checkShadows(ctx, contracts);
  // Registries that share the namespace of their generic copy need it once.
  const generic = new Set<string>();
  const genericCtx: ErrorRuleContext = {
    ...ctx,
    emit: (rule, severity, diagnostic) => {
      const id = `${diagnostic.locale ?? ""}\0${diagnostic.key ?? ""}`;
      if (generic.has(id)) return;
      generic.add(id);
      ctx.emit(rule, severity, diagnostic);
    },
  };
  for (const contract of contracts) {
    checkMissing(ctx, contract, parsedByLocale);
    checkGeneric(genericCtx, contract);
    checkActionParity(ctx, contract);
    for (const [locale, meta] of parsedByLocale) {
      checkLocaleParams(ctx, contract, locale, meta);
      checkTitleParams(ctx, contract, locale, meta);
    }
  }
}
