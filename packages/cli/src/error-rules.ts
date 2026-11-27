import { isObj } from "@typedintl/shared";
import { TRANSPORT_CODES, toRegistryJson, validateRegistry } from "typedintl/errors";
import type { LocaleCatalog } from "./catalog.js";
import { loadRegistryFile } from "./gen-errors.js";
import type { CheckRuleId, Diagnostic, SourceProvider } from "./types.js";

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

/** Placeholders of one parsed message. */
interface MessageParams {
  readonly params: ReadonlySet<string>;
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
  };
}

/** Catalog file holding the error section of `catalog`, else its first file. */
function sectionFile(catalog: LocaleCatalog, prefix: string): string | undefined {
  for (const [key, leaf] of catalog.leaves) {
    if (key.startsWith(prefix)) return leaf.file;
  }
  return catalog.files[0];
}

/**
 * Report `key` in every locale that lacks it, unless the default locale has it (then `missing-key`
 * already reports the other locales).
 */
function requireKey(
  ctx: ErrorRuleContext,
  contract: ErrorContract,
  rule: "error-message-missing" | "error-enum-label-missing",
  what: { readonly key: string; readonly message: (locale: string) => string },
): void {
  if (ctx.catalogs.get(ctx.defaultLocale)?.leaves.has(what.key) === true) return;
  for (const locale of ctx.locales) {
    const catalog = ctx.catalogs.get(locale);
    if (catalog === undefined || catalog.leaves.has(what.key)) continue;
    ctx.emit(rule, "error", {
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
 * (`error-param-undeclared`, `error-param-optional-in-message`).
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
  checkOrphans(ctx, contract);
  for (const [locale, meta] of parsedByLocale) checkLocaleParams(ctx, contract, locale, meta);
}
