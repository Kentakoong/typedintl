import { isObj, isSafeKey } from "@typedintl/shared";
import type { Expression, Program } from "oxc-parser";
import { parseModule } from "../catalog/parse-module.js";
import { RESERVED_WORDS } from "../reserved-words.js";

const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u;

/**
 * Whether a top-level JSON key can be a named export of the JSON module (`export const home`):
 * an identifier that is not a reserved word.
 *
 * @param key - Top-level key of the JSON value.
 * @returns `true` when `export const <key>` is valid.
 */
export function isExportName(key: string): boolean {
  return IDENTIFIER_RE.test(key) && !RESERVED_WORDS.has(key);
}

/**
 * Whether a bundler's JavaScript for a JSON file default-exports exactly the file's value, built
 * only from `JSON.parse("…")` calls, literals and top-level `const`s. Vite emits
 * `export const home = JSON.parse("…"); export default { home };` for JSON over 10 kB
 * (`json.stringify: "auto"`), where no string literal holds a template: refs into the default
 * export by the JSON's own paths then replace the templates the registration would repeat.
 */

type Statement = Program["body"][number];

const MAX_DEPTH = 64;
/** What an evaluation returns when the value is not static (a symbol: never a JSON value). */
const FAIL: unique symbol = Symbol("not static");
/** A JSON value, or {@link FAIL}. */
type Value = unknown;

interface Scope {
  readonly consts: ReadonlyMap<string, Expression>;
  readonly evaluated: Map<string, Value>;
}

/** `JSON.parse("…")` with the global `JSON` (no binding of that name in the module). */
function jsonParseArgument(node: Expression, scope: Scope): string | undefined {
  if (node.type !== "CallExpression" || node.optional || node.arguments.length !== 1) {
    return undefined;
  }
  const { callee } = node;
  const [arg] = node.arguments;
  const isJsonParse =
    callee.type === "MemberExpression" &&
    !callee.computed &&
    !callee.optional &&
    callee.object.type === "Identifier" &&
    callee.object.name === "JSON" &&
    !scope.consts.has("JSON") &&
    callee.property.name === "parse";
  return isJsonParse && arg?.type === "Literal" && typeof arg.value === "string"
    ? arg.value
    : undefined;
}

function evalObject(
  node: Extract<Expression, { type: "ObjectExpression" }>,
  scope: Scope,
  depth: number,
) {
  const out: Record<string, Value> = {};
  for (const prop of node.properties) {
    if (prop.type !== "Property" || prop.kind !== "init" || prop.method || prop.computed) {
      return FAIL;
    }
    const { key } = prop;
    let name: string;
    if (key.type === "Identifier") name = key.name;
    else if (key.type === "Literal" && typeof key.value === "string") name = key.value;
    else return FAIL;
    // An object literal's `__proto__:` sets the prototype; JSON.parse makes it a property.
    if (name === "__proto__") return FAIL;
    const value = evaluate(prop.value, scope, depth + 1);
    if (value === FAIL) return FAIL;
    out[name] = value;
  }
  return out;
}

function evalIdentifier(name: string, scope: Scope, depth: number): Value {
  if (scope.evaluated.has(name)) return scope.evaluated.get(name);
  const init = scope.consts.get(name);
  if (init === undefined) return FAIL;
  scope.evaluated.set(name, FAIL); // a cycle is not static
  const value = evaluate(init, scope, depth + 1);
  scope.evaluated.set(name, value);
  return value;
}

function evalArray(
  node: Extract<Expression, { type: "ArrayExpression" }>,
  scope: Scope,
  depth: number,
): Value {
  const out: Value[] = [];
  for (const element of node.elements) {
    if (element === null || element.type === "SpreadElement") return FAIL;
    const value = evaluate(element, scope, depth + 1);
    if (value === FAIL) return FAIL;
    out.push(value);
  }
  return out;
}

/** `JSON.parse("…")` of the global `JSON`, evaluated. */
function evalJsonParse(node: Expression, scope: Scope): Value {
  const text = jsonParseArgument(node, scope);
  if (text === undefined) return FAIL;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return FAIL;
  }
}

/** Wrappers that do not change a value: parentheses and TypeScript's `as`, `satisfies`, `!`, `<T>`. */
function unwrap(expr: Expression): Expression {
  let node = expr;
  while (
    node.type === "ParenthesizedExpression" ||
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "TSTypeAssertion"
  ) {
    node = node.expression;
  }
  return node;
}

function evaluate(expr: Expression, scope: Scope, depth: number): Value {
  if (depth > MAX_DEPTH) return FAIL;
  const node = unwrap(expr);
  if (node.type === "Literal") return evalLiteral(node.value);
  if (node.type === "TemplateLiteral") {
    const parts = node.quasis.map((quasi) => quasi.value.cooked);
    return node.expressions.length === 0 && parts.every((part) => typeof part === "string")
      ? parts.join("")
      : FAIL;
  }
  if (node.type === "UnaryExpression") {
    const value = node.operator === "-" ? evaluate(node.argument, scope, depth + 1) : FAIL;
    return typeof value === "number" ? -value : FAIL;
  }
  if (node.type === "Identifier") return evalIdentifier(node.name, scope, depth);
  if (node.type === "ArrayExpression") return evalArray(node, scope, depth);
  if (node.type === "ObjectExpression") return evalObject(node, scope, depth);
  return evalJsonParse(node, scope);
}

/** A literal's value when JSON has it (no RegExp, BigInt). */
const evalLiteral = (value: unknown): Value =>
  value === null || ["string", "number", "boolean"].includes(typeof value) ? value : FAIL;

/** Statements that only declare types (TypeScript modules), so they cannot change a value. */
function isTypeOnly(stmt: Statement): boolean {
  if (stmt.type === "TSTypeAliasDeclaration" || stmt.type === "TSInterfaceDeclaration") return true;
  if (stmt.type === "ImportDeclaration") {
    return (
      stmt.importKind === "type" ||
      (stmt.specifiers.length > 0 &&
        stmt.specifiers.every(
          (spec) => spec.type === "ImportSpecifier" && spec.importKind === "type",
        ))
    );
  }
  if (stmt.type !== "ExportNamedDeclaration") return false;
  if (stmt.exportKind === "type") return true;
  const { declaration } = stmt;
  return (
    declaration?.type === "TSTypeAliasDeclaration" || declaration?.type === "TSInterfaceDeclaration"
  );
}

/** `export { a, b as c }` of the module's own bindings (no `from`): changes no value. */
const isLocalExportList = (stmt: Statement): boolean =>
  stmt.type === "ExportNamedDeclaration" && stmt.source === null && stmt.declaration === null;

const TYPEDINTL_SPECIFIER_RE = /^@typedintl\/core(?:\/[\w/-]+)?$/u;

/**
 * Whether `stmt` imports only `defineMessages` from typedintl (adding its local names to
 * `wrappers`): the import of a default-locale catalog module, whose call returns a handle holding
 * the very object it was given.
 */
function definesMessages(stmt: Statement, wrappers: Set<string>): boolean {
  if (stmt.type !== "ImportDeclaration" || stmt.importKind === "type") return false;
  if (!TYPEDINTL_SPECIFIER_RE.test(stmt.source.value) || stmt.specifiers.length === 0) return false;
  const names: string[] = [];
  for (const spec of stmt.specifiers) {
    if (spec.type !== "ImportSpecifier") return false;
    if (spec.importKind === "type") continue;
    const imported = spec.imported.type === "Identifier" ? spec.imported.name : spec.imported.value;
    if (imported !== "defineMessages") return false;
    names.push(spec.local.name);
  }
  for (const name of names) wrappers.add(name);
  return true;
}

/** The argument of `defineMessages(arg)` (a local wrapper name), else `undefined`. */
function wrappedWords(
  expression: Expression,
  wrappers: ReadonlySet<string>,
): Expression | undefined {
  if (expression.type !== "CallExpression" || expression.arguments.length !== 1) return undefined;
  const { callee } = expression;
  const [argument] = expression.arguments;
  if (callee.type !== "Identifier" || !wrappers.has(callee.name)) return undefined;
  return argument === undefined || argument.type === "SpreadElement" ? undefined : argument;
}

/**
 * Top-level `const` initializers and the default export, or `undefined` when the module runs
 * anything else (a top-level statement, `let`, a function or class declaration, a re-export).
 */
function moduleConsts(
  program: Program,
  typed = false,
): { consts: Map<string, Expression>; root?: Expression | undefined } | undefined {
  const consts = new Map<string, Expression>();
  let root: Expression | undefined;
  const addDeclaration = (stmt: Statement): boolean => {
    if (stmt.type !== "VariableDeclaration" || stmt.kind !== "const") return false;
    for (const declarator of stmt.declarations) {
      if (declarator.id.type !== "Identifier" || declarator.init === null) return false;
      consts.set(declarator.id.name, declarator.init);
    }
    return true;
  };
  const addExported = (stmt: Extract<Statement, { type: "ExportNamedDeclaration" }>): boolean =>
    stmt.source === null && stmt.declaration !== null && addDeclaration(stmt.declaration);
  /** Local names of `defineMessages` imported from typedintl: an identity at runtime. */
  const wrappers = new Set<string>();
  for (const stmt of program.body) {
    if (typed && (isTypeOnly(stmt) || isLocalExportList(stmt))) continue;
    if (typed && definesMessages(stmt, wrappers)) continue;
    if (stmt.type === "ExportNamedDeclaration") {
      if (!addExported(stmt)) return undefined;
    } else if (stmt.type === "ExportDefaultDeclaration") {
      const { declaration } = stmt;
      if (root !== undefined || !isExpression(declaration)) return undefined;
      // `export default defineMessages({ ... })`: the words are the argument.
      root = wrappedWords(declaration, wrappers) ?? declaration;
    } else if (!addDeclaration(stmt)) {
      return undefined;
    }
  }
  return { consts, root };
}

/**
 * The scope of `found`, once every top-level `const` evaluated statically; `undefined` when one did
 * not. An unused `const` still runs when the module loads: its initializer (an IIFE, an
 * `Object.assign`, an `await import()`) could change an exported object after it was verified.
 */
function staticScope(found: { readonly consts: Map<string, Expression> }): Scope | undefined {
  const scope: Scope = { consts: found.consts, evaluated: new Map() };
  for (const name of found.consts.keys()) {
    if (evalIdentifier(name, scope, 0) === FAIL) return undefined;
  }
  return scope;
}

const isExpression = (
  node: Extract<Statement, { type: "ExportDefaultDeclaration" }>["declaration"],
): node is Expression =>
  node.type !== "FunctionDeclaration" &&
  node.type !== "ClassDeclaration" &&
  node.type !== "TSInterfaceDeclaration" &&
  node.type !== "TSDeclareFunction";

function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left)) {
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => deepEqual(item, right[index]))
    );
  }
  if (!isObj(left) || !isObj(right)) return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]))
  );
}

/**
 * Whether `module` (a bundler's JavaScript for the JSON file `file`) default-exports exactly the
 * value of `json`, built statically (see the file comment).
 *
 * @param file - JSON file path (picks the parser dialect).
 * @param module - The bundler's module.
 * @param json - The JSON text.
 * @returns `true` when refs into the default export by the JSON's paths read the JSON's strings.
 */
export function defaultExportIsJson(file: string, module: string, json: string): boolean {
  let program: Program;
  try {
    const parsed = parseModule(`${file}.js`, module);
    if (parsed.errors.length > 0) return false;
    program = parsed.program;
  } catch {
    return false;
  }
  const found = moduleConsts(program);
  if (found?.root === undefined) return false;
  const scope = staticScope(found);
  if (scope === undefined) return false;
  const value = evaluate(found.root, scope, 0);
  if (value === FAIL) return false;
  try {
    const expected: unknown = JSON.parse(json.startsWith("\uFEFF") ? json.slice(1) : json);
    return deepEqual(value, expected);
  } catch {
    return false;
  }
}

/** The statically known exports of a catalog module ({@link staticExports}). */
export interface StaticExports {
  /** The default export's value, when the module has one. */
  readonly default?: { readonly value: unknown } | undefined;
  /** The value of each top-level `const`, by binding name. */
  readonly consts: ReadonlyMap<string, unknown>;
}

/**
 * The values of a catalog module whose top-level `const`s and default export are all built only
 * from literals (strings, numbers, booleans, `null`, no-substitution template literals, arrays and
 * plain object literals without computed keys, methods or `__proto__:`), other such `const`s and
 * `JSON.parse("…")`, and that has no other statement besides type declarations, type-only imports
 * and `export { … }` lists of its own bindings. Every initializer is evaluated, used or not, so
 * the module runs no code that could change a value after it was read: keys verified here are the
 * keys the runtime receives.
 *
 * @param file - Module path (picks the parser dialect: `.ts`, `.tsx`, `.js`, ...).
 * @param module - Module source.
 * @returns The values, or `undefined` when the module is not static that way.
 */
export function staticExports(file: string, module: string): StaticExports | undefined {
  let program: Program;
  try {
    const parsed = parseModule(file, module);
    if (parsed.errors.length > 0) return undefined;
    program = parsed.program;
  } catch {
    return undefined;
  }
  const found = moduleConsts(program, true);
  if (found === undefined) return undefined;
  const scope = staticScope(found);
  if (scope === undefined) return undefined;
  const consts = new Map<string, unknown>(scope.evaluated);
  if (found.root === undefined) return { consts };
  const value = evaluate(found.root, scope, 0);
  return value === FAIL ? undefined : { default: { value }, consts };
}

/** What {@link firstUnsafeKey} returns for a value nested too deep to verify. */
export const NOT_VERIFIED: unique symbol = Symbol("not verified");

/**
 * The first key named `__proto__`, `constructor` or `prototype` in a static value, at any depth
 * (inside arrays too).
 *
 * @param value - A value from {@link staticExports}.
 * @param depth - Current depth.
 * @returns The key; {@link NOT_VERIFIED} when the value nests deeper than 64 levels (`JSON.parse`
 * can build one), so it was not verified; `undefined` when every key is safe.
 */
export function firstUnsafeKey(
  value: unknown,
  depth = 0,
): string | typeof NOT_VERIFIED | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (depth > MAX_DEPTH) return NOT_VERIFIED;
  for (const [key, child] of Object.entries(value)) {
    if (!isSafeKey(key)) return key;
    const found = firstUnsafeKey(child, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Which exports {@link trustedExports} may mark. */
export interface TrustCandidates {
  /** The binding the default export is marked under, or `undefined` without a default export. */
  readonly defaultBinding: string | undefined;
  /** The exported local `const` names. */
  readonly names: readonly string[];
}

/**
 * The bindings to mark trusted: the default export (as `defaultBinding`) and the exported `const`s
 * whose values are objects, when the module is fully static ({@link staticExports}) and those
 * values hold only safe keys, so marking them skips nothing the runtime scan would catch.
 *
 * @param file - Module path (picks the parser dialect).
 * @param module - Module source.
 * @param candidates - The default binding and exported names to consider.
 * @returns The binding names to mark, possibly empty.
 */
export function trustedExports(
  file: string,
  module: string,
  candidates: TrustCandidates,
): string[] {
  const found = staticExports(file, module);
  if (found === undefined) return [];
  const marked: [string, unknown][] = [];
  if (candidates.defaultBinding !== undefined && found.default !== undefined) {
    marked.push([candidates.defaultBinding, found.default.value]);
  }
  for (const name of new Set(candidates.names)) marked.push([name, found.consts.get(name)]);
  return marked
    .filter(([, value]) => isObj(value) && firstUnsafeKey(value) === undefined)
    .map(([binding]) => binding);
}
