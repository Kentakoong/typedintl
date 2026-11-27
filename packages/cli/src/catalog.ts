import { isObj } from "@typedintl/shared";
import {
  parseSync,
  type Expression,
  type ObjectProperty,
  type Program,
  type VariableDeclarator,
} from "oxc-parser";
import type { CliConfig } from "./config.js";
import { flattenCatalogNode, type MutableLocaleCatalog } from "./flatten.js";
import {
  parseJsonWithLocations,
  offsetToLineCol,
  buildLineStarts,
  JsonLocationError,
  type ParsedValueNode,
} from "./json-source-map.js";
import type { SourceProvider } from "./types.js";

/** One message string in a loaded catalog, with its source location. */
export interface CatalogLeaf {
  /** The message text. */
  readonly value: string;
  /** Catalog file the message came from. */
  readonly file: string;
  /** 1-based line of the value in `file`. */
  readonly line: number;
  /** 1-based column of the value in `file`. */
  readonly column: number;
  /** `true` when the message is an element of an array message. */
  readonly isArrayItem?: boolean | undefined;
}

/** All catalog files of one locale, flattened to dotted keys. */
export interface LocaleCatalog {
  /** Locale code, e.g. `"en"`. */
  readonly locale: string;
  /** Catalog files merged into this locale. */
  readonly files: readonly string[];
  /** Message strings by dotted key. */
  readonly leaves: ReadonlyMap<string, CatalogLeaf>;
  /** Dotted keys of nested objects (branches, not messages). */
  readonly containers: ReadonlySet<string>;
  /** Keys of string arrays, usable with `t.list()`. */
  readonly listPaths: ReadonlySet<string>;
  /** Keys of arrays of message objects, usable with `t.map(key, cb)`. */
  readonly arrayMapPaths: ReadonlySet<string>;
  /** Keys of flat string maps, usable with `t.map(key)`. */
  readonly mapPaths: ReadonlySet<string>;
}

const LEADING_DOT_SLASH_RE = /^\.\//u;
const GLOB_META_RE = /[*?{]/u;
const MODULE_EXT_RE = /\.(json|ts|mts|cts|js|mjs|cjs)$/iu;

function unwrapExpression(expr: Expression): Expression {
  let curr = expr;
  while (
    curr.type === "TSAsExpression" ||
    curr.type === "TSSatisfiesExpression" ||
    curr.type === "TSTypeAssertion" ||
    curr.type === "TSNonNullExpression" ||
    curr.type === "ParenthesizedExpression"
  ) {
    curr = curr.expression;
  }
  return curr;
}

function getPropertyKeyName(prop: ObjectProperty): string | undefined {
  if (prop.computed) return undefined;
  if (prop.key.type === "Identifier") return prop.key.name;
  if (prop.key.type === "Literal") {
    if (typeof prop.key.value === "string") return prop.key.value;
    if (typeof prop.key.value === "number") return String(prop.key.value);
  }
  return undefined;
}

interface EvalEnv {
  readonly vars: ReadonlyMap<string, Expression>;
  readonly starts: readonly number[];
}

function evalLiteral(node: Expression, loc: { line: number; column: number }) {
  if (node.type === "Literal") {
    const { value } = node;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      return { kind: "string" as const, value: String(value), ...loc };
    }
    return undefined;
  }
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    const text = node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join("");
    return { kind: "string" as const, value: text, ...loc };
  }
  return undefined;
}

function evalArray(
  node: Extract<Expression, { type: "ArrayExpression" }>,
  env: EvalEnv,
  loc: { line: number; column: number },
): ParsedValueNode {
  const items: ParsedValueNode[] = [];
  for (const element of node.elements) {
    if (!element || element.type === "SpreadElement") continue;
    const evaluated = evalAstExpression(element, env);
    if (evaluated) items.push(evaluated);
  }
  return { kind: "array", value: items, ...loc };
}

function mergeObjectInto(
  map: Map<string, ParsedValueNode>,
  value: ParsedValueNode | undefined,
): void {
  if (value?.kind !== "object") return;
  for (const [key, child] of value.value) map.set(key, child);
}

function evalObject(
  node: Extract<Expression, { type: "ObjectExpression" }>,
  env: EvalEnv,
  loc: { line: number; column: number },
): ParsedValueNode {
  const map = new Map<string, ParsedValueNode>();
  for (const prop of node.properties) {
    if (prop.type === "SpreadElement") {
      mergeObjectInto(map, evalAstExpression(prop.argument, env));
      continue;
    }
    if (prop.kind !== "init") continue;
    const key = getPropertyKeyName(prop);
    if (key === undefined) continue;
    const val = evalAstExpression(prop.value, env);
    if (val) map.set(key, val);
  }
  return { kind: "object", value: map, ...loc };
}

/** Library helpers that return their (curried) argument unchanged: `errorMessages(registry)({...})`. */
const CURRIED_IDENTITY_HELPERS: ReadonlySet<string> = new Set(["errorMessages"]);
/** Library helpers that return their first argument unchanged. */
const IDENTITY_HELPERS: ReadonlySet<string> = new Set(["variableList"]);

function evalFirstArgument(
  node: Extract<Expression, { type: "CallExpression" }>,
  env: EvalEnv,
): ParsedValueNode | undefined {
  const first = node.arguments[0];
  return first && first.type !== "SpreadElement" ? evalAstExpression(first, env) : undefined;
}

/** `errorMessages(registry)`, inline or bound to a local (`const check = errorMessages(r)`). */
function isCurriedIdentityCall(callee: Expression, env: EvalEnv): boolean {
  const bound = callee.type === "Identifier" ? env.vars.get(callee.name) : undefined;
  const call = bound === undefined ? callee : unwrapExpression(bound);
  if (call.type !== "CallExpression") return false;
  const factory = unwrapExpression(call.callee);
  return factory.type === "Identifier" && CURRIED_IDENTITY_HELPERS.has(factory.name);
}

function evalCall(
  node: Extract<Expression, { type: "CallExpression" }>,
  env: EvalEnv,
  loc: { line: number; column: number },
): ParsedValueNode | undefined {
  const callee = unwrapExpression(node.callee);
  if (isCurriedIdentityCall(callee, env)) return evalFirstArgument(node, env);
  if (callee.type !== "Identifier") return undefined;
  if (IDENTITY_HELPERS.has(callee.name)) return evalFirstArgument(node, env);
  if (callee.name !== "composeCatalogs") return undefined;
  const merged = new Map<string, ParsedValueNode>();
  for (const arg of node.arguments) {
    if (arg.type !== "SpreadElement") mergeObjectInto(merged, evalAstExpression(arg, env));
  }
  return { kind: "object", value: merged, ...loc };
}

function evalAstExpression(expr: Expression, env: EvalEnv): ParsedValueNode | undefined {
  const node = unwrapExpression(expr);
  const loc = offsetToLineCol(env.starts, node.start);
  if (node.type === "Literal" || node.type === "TemplateLiteral") return evalLiteral(node, loc);
  if (node.type === "Identifier") {
    const bound = env.vars.get(node.name);
    return bound ? evalAstExpression(bound, env) : undefined;
  }
  if (node.type === "ArrayExpression") return evalArray(node, env, loc);
  if (node.type === "ObjectExpression") return evalObject(node, env, loc);
  if (node.type === "CallExpression") return evalCall(node, env, loc);
  return undefined;
}

function isExpressionDeclaration(decl: unknown): decl is Expression {
  if (!isObj(decl) || typeof decl["type"] !== "string") return false;
  return (
    decl["type"] !== "FunctionDeclaration" &&
    decl["type"] !== "ClassDeclaration" &&
    decl["type"] !== "TSInterfaceDeclaration" &&
    decl["type"] !== "TSDeclareFunction"
  );
}

function collectDeclarations(
  declarations: readonly VariableDeclarator[],
  vars: Map<string, Expression>,
): Expression | undefined {
  let first: Expression | undefined;
  for (const decl of declarations) {
    if (decl.id.type === "Identifier" && decl.init) {
      vars.set(decl.id.name, decl.init);
      first ??= decl.init;
    }
  }
  return first;
}

/** A catalog file that could not be parsed; its messages are skipped. */
export interface CatalogLoadError {
  /** Catalog file, relative to the project root. */
  readonly file: string;
  /** Parser message. */
  readonly message: string;
  /** 1-based line, when known. */
  readonly line?: number | undefined;
  /** 1-based column, when known. */
  readonly column?: number | undefined;
}

class ModuleParseError extends SyntaxError {
  readonly line: number | undefined;
  readonly column: number | undefined;

  constructor(message: string, loc: { line: number; column: number } | undefined) {
    super(message);
    this.line = loc?.line;
    this.column = loc?.column;
  }
}

function parseModuleCatalog(filePath: string, source: string): ParsedValueNode {
  const starts = buildLineStarts(source);
  const parsed = parseSync(filePath, source);
  const [firstError] = parsed.errors;
  if (firstError !== undefined) {
    const offset = firstError.labels[0]?.start;
    throw new ModuleParseError(
      firstError.message,
      offset === undefined ? undefined : offsetToLineCol(starts, offset),
    );
  }
  const program: Program = parsed.program;
  const vars = new Map<string, Expression>();
  let defaultExpr: Expression | undefined;
  let firstExportedObj: Expression | undefined;

  for (const stmt of program.body) {
    if (stmt.type === "VariableDeclaration") {
      collectDeclarations(stmt.declarations, vars);
    } else if (stmt.type === "ExportDefaultDeclaration") {
      if (isExpressionDeclaration(stmt.declaration)) defaultExpr = stmt.declaration;
    } else if (
      stmt.type === "ExportNamedDeclaration" &&
      stmt.declaration?.type === "VariableDeclaration"
    ) {
      firstExportedObj ??= collectDeclarations(stmt.declaration.declarations, vars);
    }
  }

  const target = defaultExpr ?? firstExportedObj;
  const empty: ParsedValueNode = { kind: "object", value: new Map(), line: 1, column: 1 };
  return target ? (evalAstExpression(target, { vars, starts }) ?? empty) : empty;
}

function staticGlobPrefix(patterns: readonly string[]): string {
  const first = patterns[0];
  if (first === undefined || first.length === 0) return "";
  const norm = first.replaceAll("\\", "/").replace(LEADING_DOT_SLASH_RE, "");
  const wildcardIdx = norm.search(GLOB_META_RE);
  if (wildcardIdx === -1) {
    const lastSlash = norm.lastIndexOf("/");
    return lastSlash >= 0 ? norm.slice(0, lastSlash + 1) : "";
  }
  const before = norm.slice(0, wildcardIdx);
  const lastSlash = before.lastIndexOf("/");
  return lastSlash >= 0 ? before.slice(0, lastSlash + 1) : "";
}

function stripExtension(name: string): string {
  return name.replace(MODULE_EXT_RE, "");
}

/** Infer `{ locale, namespace }` from a catalog file path and glob patterns. */
export function inferLocaleAndNamespace(
  filePath: string,
  patterns: readonly string[],
  configuredLocales?: readonly string[],
): { locale: string; namespace: string } {
  const norm = filePath.replaceAll("\\", "/").replace(LEADING_DOT_SLASH_RE, "");
  const prefix = staticGlobPrefix(patterns);
  const rel = prefix.length > 0 && norm.startsWith(prefix) ? norm.slice(prefix.length) : norm;
  const parts = rel.split("/").filter(Boolean);

  if (parts.length === 0) {
    return { locale: "en", namespace: "" };
  }

  if (configuredLocales && configuredLocales.length > 0) {
    for (const [i, part] of parts.entries()) {
      const seg = i === parts.length - 1 ? stripExtension(part) : part;
      if (configuredLocales.includes(seg)) {
        const rest = parts
          .slice(i + 1)
          .map((segment, idx, arr) => (idx === arr.length - 1 ? stripExtension(segment) : segment));
        const nsParts = rest.filter((segment) => segment !== "index");
        return { locale: seg, namespace: nsParts.join(".") };
      }
    }
  }

  if (parts.length === 1) {
    return { locale: stripExtension(parts[0] ?? "en"), namespace: "" };
  }

  const locale = parts[0] ?? "en";
  const rest = parts
    .slice(1)
    .map((segment, idx, arr) => (idx === arr.length - 1 ? stripExtension(segment) : segment));
  const nsParts = rest.filter((segment) => segment !== "index");
  return { locale, namespace: nsParts.join(".") };
}

/** Result of {@link loadCatalogs}. */
export interface LoadedCatalogs {
  /** Flattened catalogs by locale. */
  readonly catalogs: ReadonlyMap<string, LocaleCatalog>;
  /** Every catalog file read, so source scans can skip them. */
  readonly catalogFiles: ReadonlySet<string>;
  /** Catalog files that failed to parse (reported as `invalid-catalog`, not thrown). */
  readonly errors: readonly CatalogLoadError[];
}

function toLoadError(file: string, error: unknown): CatalogLoadError {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof JsonLocationError || error instanceof ModuleParseError) {
    return { file, message, line: error.line, column: error.column };
  }
  return { file, message };
}

/** Load and flatten all translation catalogs discovered by `SourceProvider`. */
export async function loadCatalogs(
  sources: SourceProvider,
  config: CliConfig,
): Promise<LoadedCatalogs> {
  const map = new Map<string, MutableLocaleCatalog>();
  const catalogFiles = new Set<string>();
  const errors: CatalogLoadError[] = [];

  const ensureLocale = (locale: string): MutableLocaleCatalog => {
    let entry = map.get(locale);
    if (!entry) {
      entry = {
        locale,
        files: [],
        leaves: new Map(),
        containers: new Set(),
        listPaths: new Set(),
        arrayMapPaths: new Set(),
        mapPaths: new Set(),
      };
      map.set(locale, entry);
    }
    return entry;
  };

  const loadFileInto = async (file: string, locale: string, namespace: string): Promise<void> => {
    catalogFiles.add(file);
    const content = await sources.readFile(file);
    let root: ParsedValueNode;
    try {
      root = file.endsWith(".json")
        ? parseJsonWithLocations(content)
        : parseModuleCatalog(file, content);
    } catch (error) {
      errors.push(toLoadError(file, error));
      return;
    }
    const target = ensureLocale(locale);
    target.files.push(file);
    flattenCatalogNode(root, namespace, { file, target });
  };

  if (Array.isArray(config.catalogs)) {
    const patterns = config.catalogs;
    const files = await sources.listFiles(patterns, config.exclude);
    await Promise.all(
      files.map((file) => {
        const { locale, namespace } = inferLocaleAndNamespace(file, patterns, config.locales);
        return loadFileInto(file, locale, namespace);
      }),
    );
  } else {
    await Promise.all(
      Object.entries(config.catalogs).map(async ([locale, patternOrList]) => {
        const patterns = Array.isArray(patternOrList) ? patternOrList : [patternOrList];
        const files = await sources.listFiles(patterns, config.exclude);
        await Promise.all(
          files.map((file) => {
            const { namespace } = inferLocaleAndNamespace(file, patterns, [locale]);
            const catalogNamespace = files.length === 1 && namespace === locale ? "" : namespace;
            return loadFileInto(file, locale, catalogNamespace);
          }),
        );
      }),
    );
  }

  if (config.locales) {
    for (const loc of config.locales) {
      ensureLocale(loc);
    }
  }

  return {
    catalogs: map,
    catalogFiles,
    errors: errors.toSorted((left, right) => left.file.localeCompare(right.file)),
  };
}
