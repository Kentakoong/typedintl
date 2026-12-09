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
  /** Catalog section holding the error messages, e.g. `"errors"`. */
  readonly namespace: string;
  /** Param names of every code, mapped to `true` when the param is optional. */
  readonly codes: ReadonlyMap<string, ReadonlyMap<string, boolean>>;
  /** Enum values by enum name. */
  readonly enums: ReadonlyMap<string, readonly string[]>;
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
 * `select` over `true` / `false` / `other`. Every other type reaches messages as a pre-formatted
 * string (enum label, list, date, money, ...) and only fits `{x}`.
 */
function argMismatch(type: string, arg: IcuArgUsage): string | undefined {
  const name = `{${arg.name}}`;
  const usage = arg.kind === "plain" ? name : `{${arg.name}, ${arg.kind}}`;
  const param = `${name} is ${/^[aeiou]/u.test(type) ? "an" : "a"} ${type} param`;
  if (type === "integer" || type === "number") return numberMismatch(param, arg, usage);
  if (type === "string") {
    if (arg.kind === "plain" || arg.kind === "select") return undefined;
    return `${param}: use ${name} or select, not ${usage}`;
  }
  if (type === "boolean") {
    const extra = (arg.cases ?? []).filter((key) => !BOOLEAN_CASES.has(key));
    if (arg.kind === "select" && extra.length === 0) return undefined;
    const not = arg.kind === "select" ? `the case(s) ${extra.join(", ")}` : usage;
    return `${param}: use a select over true, false and other, not ${not}`;
  }
  if (arg.kind === "plain") return undefined;
  return `${param}, passed to messages as a formatted string: use ${name}, not ${usage}`;
}

/** Declared type of a code's param in the canonical registry. */
function paramType(contract: ErrorContract, code: string, name: string): string | undefined {
  const codes = contract.registry["codes"];
  const def = isObj(codes) ? codes[code] : undefined;
  const params = isObj(def) ? def["params"] : undefined;
  const param = isObj(params) ? params[name] : undefined;
  return isObj(param) && typeof param["type"] === "string" ? param["type"] : undefined;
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
 * @param settings - The config's `errors` section with a `registry` path.
 * @param emit - Diagnostic sink.
 * @returns The contract, or `undefined` when it could not be loaded or is invalid.
 */
export async function loadErrorContract(
  sources: SourceProvider,
  settings: { readonly registry: string; readonly namespace: string },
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
    namespace: settings.namespace,
    codes: readCodes(json["codes"]),
    enums: readEnums(json["enums"]),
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

/**
 * Report `key` in every locale that lacks it, unless the default locale has it (then `missing-key`
 * already reports the other locales).
 */
function requireKey(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  rule: "error-message-missing" | "error-enum-label-missing" | "error-generic-missing",
  what: { readonly key: string; readonly message: (locale: string) => string },
): void {
  if (ctx.catalogs.get(ctx.defaultLocale)?.leaves.has(what.key) === true) return;
  // Without generic copy the client still falls back to the registry title: a warning.
  const severity = rule === "error-generic-missing" ? "warning" : "error";
  for (const locale of ctx.locales) {
    const catalog = ctx.catalogs.get(locale);
    if (catalog === undefined || catalog.leaves.has(what.key)) continue;
    ctx.emit(rule, severity, {
      locale,
      key: what.key,
      file: sectionFile(catalog, `${contract.namespace}.`) ?? contract.file,
      message: what.message(locale),
    });
  }
}

function checkMissing(ctx: ErrorRuleContext, contract: ErrorContract): void {
  const ns = contract.namespace;
  for (const code of contract.codes.keys()) {
    if (TRANSPORT.has(code)) continue;
    requireKey(ctx, contract, "error-message-missing", {
      key: `${ns}.${code}.message`,
      message: (locale) =>
        `Error code "${code}" has no message "${ns}.${code}.message" in "${locale}".`,
    });
  }
  for (const [name, values] of contract.enums) {
    for (const value of values) {
      requireKey(ctx, contract, "error-enum-label-missing", {
        key: `${ns}.enums.${name}.${value}`,
        message: (locale) =>
          `Enum "${name}" has no label for "${value}" ("${ns}.enums.${name}.${value}") in "${locale}".`,
      });
    }
  }
}

/** Catalog keys `message(problem)` and `present(problem)` fall back to. */
const GENERIC_KEYS = ["generic.client", "generic.server", "generic.network", "support"];

function checkGeneric(ctx: ErrorRuleContext, contract: ErrorContract): void {
  for (const rest of GENERIC_KEYS) {
    const key = `${contract.namespace}.${rest}`;
    requireKey(ctx, contract, "error-generic-missing", {
      key,
      message: (locale) =>
        `"${key}" is missing in "${locale}": problems without a message (unknown codes, ${rest === "support" ? "support ids" : "fallbacks"}) need it.`,
    });
  }
}

/** Titles and actions render without params (degraded problems have none): no placeholders. */
function checkTitleParams(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  locale: string,
  meta: ReadonlyMap<string, MessageParams>,
): void {
  const catalog = ctx.catalogs.get(locale);
  for (const code of contract.codes.keys()) {
    for (const part of ["title", "action"]) {
      const key = `${contract.namespace}.${code}.${part}`;
      const leaf = catalog?.leaves.get(key);
      const used = meta.get(key)?.params;
      if (leaf === undefined || used === undefined || used.size === 0) continue;
      ctx.emit("error-title-has-params", "error", {
        locale,
        key,
        file: leaf.file,
        line: leaf.line,
        column: leaf.column,
        message: `"${key}" (${locale}) uses {${[...used].join("}, {")}}; a ${part} renders without params.`,
      });
    }
  }
}

/** An action in some locale but not in the default one (when the default has it, `missing-key` reports). */
function checkActionParity(ctx: ErrorRuleContext, contract: ErrorContract): void {
  const base = ctx.catalogs.get(ctx.defaultLocale);
  if (base === undefined) return;
  for (const code of contract.codes.keys()) {
    const key = `${contract.namespace}.${code}.action`;
    if (base.leaves.has(key)) continue;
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

/** Why `key` (under the error namespace) matches nothing in the registry, or `undefined`. */
function orphanReason(contract: ErrorContract, key: string): string | undefined {
  const rest = key.slice(contract.namespace.length + 1);
  if (rest === "support" || rest.startsWith("generic.") || rest.startsWith("enums.")) {
    return undefined;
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

function checkOrphans(ctx: ErrorRuleContext, contract: ErrorContract): void {
  const base = ctx.catalogs.get(ctx.defaultLocale);
  if (base === undefined) return;
  const prefix = `${contract.namespace}.`;
  for (const [key, leaf] of base.leaves) {
    if (!key.startsWith(prefix)) continue;
    const reason = orphanReason(contract, key);
    if (reason === undefined) continue;
    ctx.emit("error-message-orphan", "warning", {
      locale: ctx.defaultLocale,
      key,
      file: leaf.file,
      line: leaf.line,
      column: leaf.column,
      message: reason,
    });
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
  for (const arg of message.args) {
    const type = paramType(contract, message.code, arg.name);
    const reason = type === undefined ? undefined : argMismatch(type, arg);
    if (reason === undefined || reported.has(reason)) continue;
    reported.add(reason);
    ctx.emit("error-param-type-mismatch", "error", {
      ...message.at,
      message: `"${String(message.at.key)}" (${String(message.at.locale)}): ${reason}.`,
    });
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
    const key = `${contract.namespace}.${code}.message`;
    const leaf = catalog?.leaves.get(key);
    const used = meta.get(key)?.params;
    if (leaf === undefined || used === undefined) continue;
    const at = { locale, key, file: leaf.file, line: leaf.line, column: leaf.column };
    checkArgTypes(ctx, contract, { code, at, args: meta.get(key)?.args ?? [] });
    for (const param of used) {
      const optional = params.get(param);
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
}

/**
 * Error-contract rules of `typedintl check`: every non-transport code has a message and every
 * enum value a label (`error-message-missing`, `error-enum-label-missing`), messages exist only
 * for registry codes (`error-message-orphan`), and messages use only declared, required params
 * (`error-param-undeclared`, `error-param-optional-in-message`) formatted as their declared type
 * allows (`error-param-type-mismatch`), the generic copy exists
 * (`error-generic-missing`), titles and actions take no params (`error-title-has-params`) and an
 * action exists in every locale or none (`error-action-parity`).
 *
 * @param ctx - Catalogs, locales and the diagnostic sink.
 * @param contract - The loaded registry.
 * @param parsedByLocale - Placeholders of every message, by locale and key.
 */
export function checkErrorMessages(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  parsedByLocale: ReadonlyMap<string, ReadonlyMap<string, MessageParams>>,
): void {
  checkMissing(ctx, contract);
  checkGeneric(ctx, contract);
  checkOrphans(ctx, contract);
  checkActionParity(ctx, contract);
  for (const [locale, meta] of parsedByLocale) {
    checkLocaleParams(ctx, contract, locale, meta);
    checkTitleParams(ctx, contract, locale, meta);
  }
}
