import { isObj } from "@typedintl/shared";
import { parseSync, type Expression, type ObjectProperty, type Program } from "oxc-parser";
import type { CliConfig } from "./config.js";
import type { SourceProvider } from "./types.js";

export interface CatalogLeaf {
  readonly value: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly isArrayItem?: boolean | undefined;
}

export interface LocaleCatalog {
  readonly locale: string;
  readonly files: readonly string[];
  readonly leaves: ReadonlyMap<string, CatalogLeaf>;
  readonly containers: ReadonlySet<string>;
  readonly listPaths: ReadonlySet<string>;
  readonly arrayMapPaths: ReadonlySet<string>;
  readonly mapPaths: ReadonlySet<string>;
}

interface MutableLocaleCatalog {
  readonly locale: string;
  readonly files: string[];
  readonly leaves: Map<string, CatalogLeaf>;
  readonly containers: Set<string>;
  readonly listPaths: Set<string>;
  readonly arrayMapPaths: Set<string>;
  readonly mapPaths: Set<string>;
}

type ParsedValueNode =
  | {
      readonly kind: "string";
      readonly value: string;
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly kind: "array";
      readonly value: readonly ParsedValueNode[];
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly kind: "object";
      readonly value: ReadonlyMap<string, ParsedValueNode>;
      readonly line: number;
      readonly column: number;
    };

const PRIM_DELIM_RE = /[\s,\]}]/u;
const LEADING_DOT_SLASH_RE = /^\.\//u;
const GLOB_META_RE = /[*?{]/u;
const MODULE_EXT_RE = /\.(json|ts|mts|cts|js|mjs|cjs)$/iu;
const JSON_PRIMITIVE_RE = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/u;

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.codePointAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLineCol(
  starts: readonly number[],
  offset: number,
): { line: number; column: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const midStart = starts[mid] ?? 0;
    if (midStart <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIdx = Math.max(0, hi);
  return { line: lineIdx + 1, column: offset - (starts[lineIdx] ?? 0) + 1 };
}

function parseJsonWithLocations(source: string): ParsedValueNode {
  const starts = buildLineStarts(source);
  const len = source.length;
  let pos = 0;

  const skipWs = (): void => {
    while (pos < len) {
      const code = source.codePointAt(pos);
      if (code === 32 || code === 9 || code === 10 || code === 13) pos++;
      else break;
    }
  };

  const parseStr = (): { str: string; offset: number } => {
    const start = pos;
    pos++; // skip '"'
    let out = "";
    while (pos < len) {
      const ch = source[pos] ?? "";
      if (ch === '"') {
        pos++;
        return { str: out, offset: start };
      }
      if (ch === "\\") {
        pos++;
        const esc = source[pos] ?? "";
        if (esc === "n") out += "\n";
        else if (esc === "r") out += "\r";
        else if (esc === "t") out += "\t";
        else if (esc === "b") out += "\b";
        else if (esc === "f") out += "\f";
        else if (esc === "u") {
          const hex = source.slice(pos + 1, pos + 5);
          out += String.fromCodePoint(Number.parseInt(hex, 16));
          pos += 4;
        } else {
          out += esc;
        }
      } else {
        out += ch;
      }
      pos++;
    }
    throw new SyntaxError("Unterminated JSON string");
  };

  const parseVal = (): ParsedValueNode => {
    skipWs();
    const start = pos;
    const loc = offsetToLineCol(starts, start);
    const ch = source[pos];
    if (ch === '"') {
      const { str } = parseStr();
      return { kind: "string", value: str, line: loc.line, column: loc.column };
    }
    if (ch === "{") {
      pos++;
      const map = new Map<string, ParsedValueNode>();
      skipWs();
      if (source[pos] === "}") {
        pos++;
        return { kind: "object", value: map, line: loc.line, column: loc.column };
      }
      while (pos < len) {
        skipWs();
        if (source[pos] !== '"') throw new SyntaxError("Expected JSON object key");
        const { str: key } = parseStr();
        skipWs();
        if (source[pos] !== ":") throw new SyntaxError("Expected ':' after JSON key");
        pos++;
        map.set(key, parseVal());
        skipWs();
        if (source[pos] === ",") {
          pos++;
          continue;
        }
        if (source[pos] === "}") {
          pos++;
          return { kind: "object", value: map, line: loc.line, column: loc.column };
        }
        throw new SyntaxError("Expected ',' or '}' in JSON object");
      }
      throw new SyntaxError("Unterminated JSON object");
    }
    if (ch === "[") {
      pos++;
      const arr: ParsedValueNode[] = [];
      skipWs();
      if (source[pos] === "]") {
        pos++;
        return { kind: "array", value: arr, line: loc.line, column: loc.column };
      }
      while (pos < len) {
        arr.push(parseVal());
        skipWs();
        if (source[pos] === ",") {
          pos++;
          continue;
        }
        if (source[pos] === "]") {
          pos++;
          return { kind: "array", value: arr, line: loc.line, column: loc.column };
        }
        throw new SyntaxError("Expected ',' or ']' in JSON array");
      }
      throw new SyntaxError("Unterminated JSON array");
    }
    // Primitive number/boolean/null: validate token before returning
    const primStart = pos;
    while (pos < len) {
      const nextChar = source[pos];
      if (nextChar === undefined || PRIM_DELIM_RE.test(nextChar)) break;
      pos++;
    }
    const raw = source.slice(primStart, pos);
    if (!JSON_PRIMITIVE_RE.test(raw)) {
      throw new SyntaxError(`Unexpected JSON token "${raw}"`);
    }
    return {
      kind: "string",
      value: raw === "null" ? "" : raw,
      line: loc.line,
      column: loc.column,
    };
  };

  const root = parseVal();
  skipWs();
  if (pos < len) {
    // Validate trailing garbage using native JSON.parse
    JSON.parse(source);
  }
  return root;
}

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

function evalAstExpression(
  expr: Expression,
  vars: ReadonlyMap<string, Expression>,
  starts: readonly number[],
): ParsedValueNode | undefined {
  const node = unwrapExpression(expr);
  const loc = offsetToLineCol(starts, node.start);

  if (node.type === "Literal") {
    if (typeof node.value === "string") {
      return { kind: "string", value: node.value, line: loc.line, column: loc.column };
    }
    if (typeof node.value === "number" || typeof node.value === "boolean") {
      return { kind: "string", value: String(node.value), line: loc.line, column: loc.column };
    }
    return undefined;
  }
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    const str = node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("");
    return { kind: "string", value: str, line: loc.line, column: loc.column };
  }
  if (node.type === "Identifier") {
    const bound = vars.get(node.name);
    return bound ? evalAstExpression(bound, vars, starts) : undefined;
  }
  if (node.type === "ArrayExpression") {
    const items: ParsedValueNode[] = [];
    for (const el of node.elements) {
      if (!el || el.type === "SpreadElement") continue;
      const evaluated = evalAstExpression(el, vars, starts);
      if (evaluated) items.push(evaluated);
    }
    return { kind: "array", value: items, line: loc.line, column: loc.column };
  }
  if (node.type === "ObjectExpression") {
    const map = new Map<string, ParsedValueNode>();
    for (const prop of node.properties) {
      if (prop.type === "SpreadElement") {
        const spreadVal = evalAstExpression(prop.argument, vars, starts);
        if (spreadVal?.kind === "object") {
          for (const [k, v] of spreadVal.value) {
            map.set(k, v);
          }
        }
        continue;
      }
      if (prop.kind !== "init") continue;
      const key = getPropertyKeyName(prop);
      if (key === undefined) continue;
      const val = evalAstExpression(prop.value, vars, starts);
      if (val) map.set(key, val);
    }
    return { kind: "object", value: map, line: loc.line, column: loc.column };
  }
  if (node.type === "CallExpression") {
    const callee = unwrapExpression(node.callee);
    if (callee.type === "Identifier" && callee.name === "variableList") {
      const arg0 = node.arguments[0];
      if (arg0 && arg0.type !== "SpreadElement") {
        return evalAstExpression(arg0, vars, starts);
      }
    }
    if (callee.type === "Identifier" && callee.name === "composeCatalogs") {
      const merged = new Map<string, ParsedValueNode>();
      for (const arg of node.arguments) {
        if (arg.type === "SpreadElement") continue;
        const val = evalAstExpression(arg, vars, starts);
        if (val?.kind === "object") {
          for (const [k, v] of val.value) {
            merged.set(k, v);
          }
        }
      }
      return { kind: "object", value: merged, line: loc.line, column: loc.column };
    }
  }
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

function parseModuleCatalog(filePath: string, source: string): ParsedValueNode {
  const starts = buildLineStarts(source);
  const parsed = parseSync(filePath, source);
  const program: Program = parsed.program;
  const vars = new Map<string, Expression>();
  let defaultExpr: Expression | undefined;
  let firstExportedObj: Expression | undefined;

  for (const stmt of program.body) {
    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations) {
        if (decl.id.type === "Identifier" && decl.init) {
          vars.set(decl.id.name, decl.init);
        }
      }
    } else if (stmt.type === "ExportDefaultDeclaration") {
      if (isExpressionDeclaration(stmt.declaration)) {
        defaultExpr = stmt.declaration;
      }
    } else if (
      stmt.type === "ExportNamedDeclaration" &&
      stmt.declaration?.type === "VariableDeclaration"
    ) {
      for (const decl of stmt.declaration.declarations) {
        if (decl.id.type === "Identifier" && decl.init) {
          vars.set(decl.id.name, decl.init);
          firstExportedObj ??= decl.init;
        }
      }
    }
  }

  const target = defaultExpr ?? firstExportedObj;
  if (!target) {
    return { kind: "object", value: new Map(), line: 1, column: 1 };
  }
  return (
    evalAstExpression(target, vars, starts) ?? {
      kind: "object",
      value: new Map(),
      line: 1,
      column: 1,
    }
  );
}

function flattenCatalogNode(
  node: ParsedValueNode,
  prefix: string,
  file: string,
  target: MutableLocaleCatalog,
  inArray = false,
): void {
  if (node.kind === "string") {
    if (prefix.length > 0) {
      target.leaves.set(prefix, {
        value: node.value,
        file,
        line: node.line,
        column: node.column,
        ...(inArray ? { isArrayItem: true } : {}),
      });
    }
    return;
  }

  if (node.kind === "array") {
    const items = node.value;
    if (prefix.length > 0) {
      target.containers.add(prefix);
      const allStrings = items.every((el) => el.kind === "string");
      const allObjects = items.length > 0 && items.every((el) => el.kind === "object");
      if (allStrings) target.listPaths.add(prefix);
      if (allObjects) target.arrayMapPaths.add(prefix);
    }
    for (const [i, item] of items.entries()) {
      const nextKey = prefix.length > 0 ? `${prefix}.${i}` : String(i);
      flattenCatalogNode(item, nextKey, file, target, true);
    }
    return;
  }

  const entries = node.value;
  if (prefix.length > 0) {
    target.containers.add(prefix);
    if (entries.size > 0) {
      let allStrings = true;
      for (const child of entries.values()) {
        if (child.kind !== "string") {
          allStrings = false;
          break;
        }
      }
      if (allStrings) target.mapPaths.add(prefix);
    }
  }

  for (const [k, v] of entries) {
    const nextKey = prefix.length > 0 ? `${prefix}.${k}` : k;
    flattenCatalogNode(v, nextKey, file, target, inArray);
  }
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
          .map((p, idx, arr) => (idx === arr.length - 1 ? stripExtension(p) : p));
        const nsParts = rest.filter((p) => p !== "index");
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
    .map((p, idx, arr) => (idx === arr.length - 1 ? stripExtension(p) : p));
  const nsParts = rest.filter((p) => p !== "index");
  return { locale, namespace: nsParts.join(".") };
}

export interface LoadedCatalogs {
  readonly catalogs: ReadonlyMap<string, LocaleCatalog>;
  readonly catalogFiles: ReadonlySet<string>;
}

/** Load and flatten all translation catalogs discovered by `SourceProvider`. */
export async function loadCatalogs(
  sources: SourceProvider,
  config: CliConfig,
): Promise<LoadedCatalogs> {
  const map = new Map<string, MutableLocaleCatalog>();
  const catalogFiles = new Set<string>();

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
    const root = file.endsWith(".json")
      ? parseJsonWithLocations(content)
      : parseModuleCatalog(file, content);
    const target = ensureLocale(locale);
    target.files.push(file);
    flattenCatalogNode(root, namespace, file, target);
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
            const ns = files.length === 1 && namespace === locale ? "" : namespace;
            return loadFileInto(file, locale, ns);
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

  return { catalogs: map, catalogFiles };
}
