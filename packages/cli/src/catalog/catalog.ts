import { isObj, isSafeKey, MAX_TREE_DEPTH } from "@typedintl/shared";
import type {
  BindingPattern,
  BindingRestElement,
  Expression,
  ObjectMethodProperty,
  ObjectProperty,
  Program,
  VariableDeclarator,
} from "oxc-parser";
import { moduleRefs } from "../precompile/refs.js";
import { type CliConfig, DEFAULT_CATALOGS_GLOB } from "../project/config.js";
import type { SourceProvider } from "../types.js";
import {
  flattenCatalogNode,
  type CatalogDuplicateKey,
  type MutableLocaleCatalog,
} from "./flatten.js";
import { isNamespaceSource } from "./namespace-module.js";

/** Re-exported for the checker, which reads duplicates and positions with the loaded catalogs. */
export type { CatalogDuplicateKey, CatalogPosition } from "./flatten.js";
export { placeholdersOf } from "./message-shape.js";
import { parseModule } from "./parse-module.js";
import {
  type CompiledCatalogPattern,
  compareMergeOrder,
  matchCatalogEntry,
  matchCatalogFile,
} from "./patterns.js";
import {
  type DuplicateObjectKey,
  offsetToLineCol,
  buildLineStarts,
  MAX_SOURCE_NESTING,
  nestsTooDeep,
  type ParsedValueNode,
} from "./value-tree.js";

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
const MODULE_EXT_RE = /\.(ts|mts|cts|js|mjs|cjs)$/iu;
const JSON_EXT_RE = /\.json$/iu;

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

function getPropertyKeyName(prop: ObjectProperty | ObjectMethodProperty): string | undefined {
  if (prop.computed) return undefined;
  if (prop.key.type === "Identifier") return prop.key.name;
  if (prop.key.type === "Literal") {
    if (typeof prop.key.value === "string") return prop.key.value;
    if (typeof prop.key.value === "number") return String(prop.key.value);
  }
  return undefined;
}

/**
 * The name of an object literal key whose name is known statically, including computed string
 * keys (`["__proto__"]`, `` [`constructor`] ``) and accessors, so unsafe names are found whatever
 * the form.
 */
function staticKeyName(prop: ObjectProperty | ObjectMethodProperty): string | undefined {
  if (!prop.computed) {
    if (prop.key.type === "Identifier") return prop.key.name;
    return prop.key.type === "Literal" && typeof prop.key.value === "string"
      ? prop.key.value
      : undefined;
  }
  const key = prop.key.type === "PrivateIdentifier" ? undefined : unwrapExpression(prop.key);
  if (key?.type === "Literal") return typeof key.value === "string" ? key.value : undefined;
  if (key?.type === "TemplateLiteral" && key.expressions.length === 0) {
    return key.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join("");
  }
  return undefined;
}

/**
 * A catalog key named `__proto__`, `constructor` or `prototype`, or (`tooDeep`) the key of an
 * object nested deeper than {@link MAX_CATALOG_DEPTH}: the runtime drops both from loaded catalogs,
 * and the bundler plugins refuse them at build time.
 */
export interface UnsafeCatalogKey {
  /** The key. */
  readonly key: string;
  /** `true` when the key holds an object nested deeper than {@link MAX_CATALOG_DEPTH}. */
  readonly tooDeep?: true | undefined;
  /** 1-based line of the key. */
  readonly line: number;
  /** 1-based column. */
  readonly column: number;
}

/**
 * A value that is not words, which reading a catalog otherwise skips or turns into a string: code
 * (`a function`, `a class`), a literal that is not a string (`a number`, `a boolean`, `null`), or a
 * constant that refers to itself.
 */
export interface NotWords {
  readonly kind: "code" | "literal" | "cycle";
  /** What it is: `a function`, `a number`, or the constant's name. */
  readonly what: string;
  readonly line: number;
  readonly column: number;
}

/** What a catalog reader collects beyond the words (see {@link programCatalog}). */
export interface CatalogCollectors {
  readonly unresolved?: UnresolvedCatalogValue[] | undefined;
  readonly unsafeKeys?: UnsafeCatalogKey[] | undefined;
  readonly notWords?: NotWords[] | undefined;
  /** Evaluate every top-level constant, not only those the words use, to collect what they hold. */
  readonly everyConstant?: boolean | undefined;
}

/** A catalog value the static extractor could not evaluate (see {@link extractModuleCatalog}). */
export interface UnresolvedCatalogValue {
  /** Why the value was skipped. */
  readonly reason: string;
  /** 1-based line. */
  readonly line: number;
  /** 1-based column. */
  readonly column: number;
  /** The name, when the value is an identifier that is not a top-level constant of the module. */
  readonly identifier?: string | undefined;
}

interface EvalEnv {
  readonly vars: ReadonlyMap<string, Expression>;
  readonly starts: readonly number[];
  /** Receives skipped values; `loadCatalogs` leaves it unset and ignores them. */
  readonly unresolved?: UnresolvedCatalogValue[] | undefined;
  /** Receives unsafe keys of the evaluated object literals; `loadCatalogs` leaves it unset. */
  readonly unsafeKeys?: UnsafeCatalogKey[] | undefined;
  /** Receives values that are not words (see {@link NotWords}); `loadCatalogs` leaves it unset. */
  readonly notWords?: NotWords[] | undefined;
  /** Top-level function declarations: references to them hold no message, so they are skipped. */
  readonly functions?: ReadonlySet<string> | undefined;
  /** Each constant's value, evaluated once (`IN_PROGRESS` while it is: a cycle). */
  readonly memo: Map<string, ParsedValueNode | undefined | typeof IN_PROGRESS>;
  /** Values the expanded catalog may still hold; see {@link nodeBudget}. */
  readonly budget: { remaining: number };
}

const IN_PROGRESS: unique symbol = Symbol("evaluating");
/** Values a catalog module may expand to regardless of its size. */
const BASE_NODE_BUDGET = 100_000;
/** Further values per source byte: written-out catalogs hold far fewer than one per byte. */
const NODES_PER_BYTE = 64;

/**
 * How many values (strings, objects, arrays) a module of `source` may expand to. Constants that
 * reference each other (`const a1 = [a0, a0]`, `const a2 = [a1, a1]`, …) expand exponentially:
 * 477 bytes would otherwise yield a million keys.
 */
const nodeBudget = (source: string): { remaining: number } => ({
  remaining: BASE_NODE_BUDGET + NODES_PER_BYTE * source.length,
});

/** Expanded size of each value built by the evaluator (constants are shared, not copied). */
const nodeSizes = new WeakMap<ParsedValueNode, number>();
const sizeOf = (node: ParsedValueNode | undefined): number =>
  node === undefined ? 0 : (nodeSizes.get(node) ?? 1);

/** A catalog module whose constants expand beyond {@link nodeBudget}. */
class CatalogExpansionError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(loc: { line: number; column: number }) {
    super(
      "The catalog's constants expand to too many values (constants that repeat each other grow exponentially). Write the messages out, or split the catalog.",
    );
    this.line = loc.line;
    this.column = loc.column;
  }
}

/** Count `size` values against the budget; throws past it. */
function charge(env: EvalEnv, size: number, start: number): void {
  env.budget.remaining -= size;
  if (env.budget.remaining < 0) throw new CatalogExpansionError(offsetToLineCol(env.starts, start));
}

/** Record the expanded size of a new object or array (its children are already counted). */
function sized(node: ParsedValueNode, children: Iterable<ParsedValueNode>): ParsedValueNode {
  let size = 1;
  for (const child of children) size += sizeOf(child);
  nodeSizes.set(node, size);
  return node;
}

function recordUnresolved(env: EvalEnv, start: number, reason: string, identifier?: string): void {
  env.unresolved?.push({ reason, ...offsetToLineCol(env.starts, start), identifier });
}

/** Values that never hold a message template, so skipping them loses nothing: code. */
const NON_MESSAGE_NODES: ReadonlyMap<string, string> = new Map([
  ["ArrowFunctionExpression", "a function"],
  ["FunctionExpression", "a function"],
  ["ClassExpression", "a class"],
]);

function recordNotWords(env: EvalEnv, kind: NotWords["kind"], what: string, start: number): void {
  env.notWords?.push({ kind, what, ...offsetToLineCol(env.starts, start) });
}

/** What a literal that is not a string is (`a number`), or `undefined` for a string. */
function literalKind(node: Expression): string | undefined {
  if (node.type !== "Literal" || typeof node.value === "string") return undefined;
  if ("regex" in node && node.regex !== undefined && node.regex !== null) return "a regex";
  if (node.value === null) return "null";
  return typeof node.value === "bigint" ? "a bigint" : `a ${typeof node.value}`;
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
    if (!element) continue;
    if (element.type === "SpreadElement") {
      recordUnresolved(env, element.start, "array spread");
      continue;
    }
    const evaluated = evalAstExpression(element, env);
    if (evaluated) items.push(evaluated);
  }
  return sized({ kind: "array", value: items, ...loc }, items);
}

function mergeObjectInto(
  map: Map<string, ParsedValueNode>,
  value: ParsedValueNode | undefined,
): boolean {
  if (value?.kind !== "object") return false;
  for (const [key, child] of value.value) map.set(key, child);
  return true;
}

/**
 * The key of a property that holds a value, recording an unsafe key; `undefined` (recorded) for a
 * computed key, an accessor or a method.
 */
function propertyKey(
  prop: ObjectProperty | ObjectMethodProperty,
  env: EvalEnv,
): string | undefined {
  const name = env.unsafeKeys === undefined ? undefined : staticKeyName(prop);
  if (name !== undefined && !isSafeKey(name)) {
    env.unsafeKeys?.push({ key: name, ...offsetToLineCol(env.starts, prop.key.start) });
  }
  const key = prop.kind === "init" ? getPropertyKeyName(prop) : undefined;
  if (key === undefined) {
    recordUnresolved(env, prop.start, "computed key or accessor");
    return undefined;
  }
  if (prop.method) {
    // `hero() {}`: a function, placed at its name.
    recordNotWords(env, "code", "a function", prop.start);
    return undefined;
  }
  return key;
}

function evalObject(
  node: Extract<Expression, { type: "ObjectExpression" }>,
  env: EvalEnv,
  loc: { line: number; column: number },
): ParsedValueNode {
  const map = new Map<string, ParsedValueNode>();
  // Keys written in this literal: one written twice loses a message (a spread may be overridden).
  const written = new Map<string, { line: number; column: number }>();
  let duplicates: DuplicateObjectKey[] | undefined;
  for (const prop of node.properties) {
    if (prop.type === "SpreadElement") {
      const spread = evalAstExpression(prop.argument, env);
      if (spread !== undefined && !mergeObjectInto(map, spread)) {
        recordUnresolved(env, prop.start, "spread of a non-object value");
      }
      continue;
    }
    const key = propertyKey(prop, env);
    if (key === undefined) continue;
    const val = evalAstExpression(prop.value, env);
    const position = offsetToLineCol(env.starts, unwrapExpression(prop.value).start);
    const previous = written.get(key);
    if (previous !== undefined) {
      duplicates ??= [];
      duplicates.push({
        key,
        previousLine: previous.line,
        previousColumn: previous.column,
        ...position,
      });
    }
    written.set(key, position);
    if (val) map.set(key, val);
  }
  const object: ParsedValueNode = {
    kind: "object",
    value: map,
    ...loc,
    ...(duplicates === undefined ? {} : { duplicates }),
  };
  return sized(object, map.values());
}

/** Library helpers that return their (curried) argument unchanged: `errorMessages(registry)({...})`. */
const CURRIED_IDENTITY_HELPERS: ReadonlySet<string> = new Set(["errorMessages"]);
/** Library helpers that return their first argument unchanged. */
const IDENTITY_HELPERS: ReadonlySet<string> = new Set(["variableList", "defineMessages"]);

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

/** `Object.freeze(value)` returns `value`. */
function isObjectFreeze(callee: Expression): boolean {
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Object" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "freeze"
  );
}

function evalCall(
  node: Extract<Expression, { type: "CallExpression" }>,
  env: EvalEnv,
  loc: { line: number; column: number },
): ParsedValueNode | undefined {
  const callee = unwrapExpression(node.callee);
  if (isCurriedIdentityCall(callee, env) || isObjectFreeze(callee)) {
    return evalFirstArgument(node, env);
  }
  if (callee.type === "Identifier" && IDENTITY_HELPERS.has(callee.name)) {
    return evalFirstArgument(node, env);
  }
  if (callee.type !== "Identifier" || callee.name !== "composeCatalogs") {
    recordUnresolved(
      env,
      node.start,
      "call that is not composeCatalogs/errorMessages/variableList",
    );
    return undefined;
  }
  const merged = new Map<string, ParsedValueNode>();
  for (const arg of node.arguments) {
    if (arg.type === "SpreadElement") recordUnresolved(env, arg.start, "argument spread");
    else mergeObjectInto(merged, evalAstExpression(arg, env));
  }
  return sized({ kind: "object", value: merged, ...loc }, merged.values());
}

/**
 * A top-level constant's value, evaluated once: later references share it (and count its whole
 * expanded size against the budget). A constant that refers back to itself has no value.
 */
function evalConstant(
  name: string,
  bound: Expression,
  env: EvalEnv,
  start: number,
): ParsedValueNode | undefined {
  const known = env.memo.get(name);
  if (known === IN_PROGRESS) {
    recordNotWords(env, "cycle", name, start);
    return undefined;
  }
  if (known !== undefined || env.memo.has(name)) {
    charge(env, sizeOf(known), start);
    return known;
  }
  env.memo.set(name, IN_PROGRESS);
  const value = evalAstExpression(bound, env);
  env.memo.set(name, value);
  return value;
}

/** A literal or template, recording one that is not words or not static. */
function evalLeaf(
  node: Extract<Expression, { type: "Literal" | "TemplateLiteral" }>,
  env: EvalEnv,
  loc: { line: number; column: number },
): ParsedValueNode | undefined {
  const kind = env.notWords === undefined ? undefined : literalKind(node);
  if (kind !== undefined) recordNotWords(env, "literal", kind, node.start);
  const literal = evalLiteral(node, loc);
  if (literal === undefined && node.type === "TemplateLiteral") {
    recordUnresolved(env, node.start, "template literal with expressions");
  }
  if (literal !== undefined) charge(env, 1, node.start);
  return literal;
}

function evalAstExpression(expr: Expression, env: EvalEnv): ParsedValueNode | undefined {
  const node = unwrapExpression(expr);
  const loc = offsetToLineCol(env.starts, node.start);
  if (node.type === "Literal" || node.type === "TemplateLiteral") return evalLeaf(node, env, loc);
  if (node.type === "Identifier") {
    const bound = env.vars.get(node.name);
    if (bound) return evalConstant(node.name, bound, env, node.start);
    if (env.functions?.has(node.name) === true) return undefined;
    recordUnresolved(env, node.start, `"${node.name}" is not a top-level constant`, node.name);
    return undefined;
  }
  if (node.type === "ArrayExpression" || node.type === "ObjectExpression") {
    charge(env, 1, node.start);
    return node.type === "ArrayExpression" ? evalArray(node, env, loc) : evalObject(node, env, loc);
  }
  if (node.type === "CallExpression") return evalCall(node, env, loc);
  const code = NON_MESSAGE_NODES.get(node.type);
  if (code === undefined) recordUnresolved(env, node.start, node.type);
  else recordNotWords(env, "code", code, node.start);
  return undefined;
}

/** The local name `export { x as default }` (no `from`) default-exports, if the statement does. */
function defaultSpecifier(
  stmt: Extract<Statement, { type: "ExportNamedDeclaration" }>,
): string | undefined {
  if (stmt.source !== null) return undefined;
  for (const spec of stmt.specifiers) {
    const exported = spec.exported.type === "Identifier" ? spec.exported.name : spec.exported.value;
    if (exported === "default" && spec.local.type === "Identifier") return spec.local.name;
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

function collectDeclarations(
  declarations: readonly VariableDeclarator[],
  vars: Map<string, Expression>,
  destructured?: Expression[],
): Expression | undefined {
  let first: Expression | undefined;
  for (const decl of declarations) {
    if (decl.id.type === "Identifier" && decl.init) {
      vars.set(decl.id.name, decl.init);
      first ??= decl.init;
    } else if (decl.init) {
      destructured?.push(decl.init);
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

function parseProgram(filePath: string, source: string, starts: readonly number[]): Program {
  if (nestsTooDeep(source)) {
    throw new ModuleParseError(
      `nested deeper than ${MAX_SOURCE_NESTING} brackets, more than a catalog needs and more than is read safely`,
      undefined,
    );
  }
  const parsed = parseModule(filePath, source);
  const [firstError] = parsed.errors;
  if (firstError !== undefined) {
    const offset = firstError.labels[0]?.start;
    throw new ModuleParseError(
      firstError.message,
      offset === undefined ? undefined : offsetToLineCol(starts, offset),
    );
  }
  return parsed.program;
}

/**
 * The catalog object of a module (its default export, else its first exported `const`), read
 * without running it, with the position of every value.
 *
 * @param filePath - Module path (picks the dialect).
 * @param source - Its source.
 * @param unresolved - Receives the values it skips (not static: a call, an import, a template with
 *   expressions).
 * @returns The value tree; an empty object when the module exports none.
 * @throws ModuleParseError when the module does not parse.
 */
export function parseModuleCatalog(
  filePath: string,
  source: string,
  unresolved?: UnresolvedCatalogValue[],
): ParsedValueNode {
  return (
    readModuleCatalog(filePath, source, { unresolved }) ?? {
      kind: "object",
      value: new Map(),
      line: 1,
      column: 1,
    }
  );
}

/**
 * {@link parseModuleCatalog}, with `undefined` for a module that exports no catalog object.
 *
 * @param filePath - Module path (picks the dialect).
 * @param source - Its source.
 * @param collect - Receives what it skips (see {@link CatalogCollectors}).
 * @returns The value tree, or `undefined` when the module exports none.
 * @throws ModuleParseError when the module does not parse.
 */
export function readModuleCatalog(
  filePath: string,
  source: string,
  collect: CatalogCollectors = {},
): ParsedValueNode | undefined {
  const starts = buildLineStarts(source);
  return programCatalog(parseProgram(filePath, source, starts), source, collect, starts);
}

/** A module's top-level variables, and the expression it exports as its catalog. */
function moduleBindings(program: Program): {
  readonly vars: Map<string, Expression>;
  /** What a destructuring declaration (`const { a } = value`) destructures. */
  readonly destructured: readonly Expression[];
  readonly target: Expression | undefined;
} {
  const vars = new Map<string, Expression>();
  const destructured: Expression[] = [];
  let defaultExpr: Expression | undefined;
  let defaultName: string | undefined;
  let firstExportedObj: Expression | undefined;
  for (const stmt of program.body) {
    if (stmt.type === "VariableDeclaration") {
      collectDeclarations(stmt.declarations, vars, destructured);
    } else if (stmt.type === "ExportDefaultDeclaration") {
      if (isExpressionDeclaration(stmt.declaration)) defaultExpr = stmt.declaration;
    } else if (stmt.type === "ExportNamedDeclaration") {
      if (stmt.declaration?.type === "VariableDeclaration") {
        const { declarations } = stmt.declaration;
        // Only the exported declarations up to the first that binds a name are read as constants.
        if (firstExportedObj === undefined) {
          firstExportedObj = collectDeclarations(declarations, vars, destructured);
        } else {
          collectDeclarations(declarations, new Map(), destructured);
        }
      }
      defaultName ??= defaultSpecifier(stmt);
    }
  }
  // `export { words as default }` default-exports `words`, wherever it is declared.
  const named = defaultName === undefined ? undefined : vars.get(defaultName);
  return {
    vars,
    destructured,
    target: defaultExpr ?? (defaultName === undefined ? firstExportedObj : named),
  };
}

/**
 * {@link readModuleCatalog} on a module already parsed.
 *
 * @param program - The parsed module.
 * @param source - Its source.
 * @param collect - Receives the values it skips (`unresolved`) and the keys that reach an
 *   object's prototype (`unsafeKeys`).
 * @param starts - The source's line starts, when the caller has them.
 * @returns The value tree, or `undefined` when the module exports none.
 */
export function programCatalog(
  program: Program,
  source: string,
  collect: CatalogCollectors = {},
  starts: readonly number[] = buildLineStarts(source),
): ParsedValueNode | undefined {
  const { vars, destructured, target } = moduleBindings(program);
  if (target === undefined) return undefined;
  const empty: ParsedValueNode = { kind: "object", value: new Map(), line: 1, column: 1 };
  const env: EvalEnv = {
    vars,
    starts,
    unresolved: collect.unresolved,
    unsafeKeys: collect.unsafeKeys,
    notWords: collect.notWords,
    memo: new Map(),
    budget: nodeBudget(source),
  };
  const value = evalAstExpression(target, env) ?? empty;
  if (collect.everyConstant === true) {
    evaluateTheRest(vars, env);
    for (const init of destructured) evalAstExpression(init, env);
  }
  return value;
}

/**
 * Evaluate the constants the words did not use, for what they hold (`const pwn = run("id")`); the
 * caller evaluates what destructuring declarations destructure. A
 * curried helper bound to a name (`const check = errorMessages(registry)`) is a function the words
 * call, not a value.
 */
function evaluateTheRest(vars: ReadonlyMap<string, Expression>, env: EvalEnv): void {
  for (const [name, bound] of vars) {
    if (env.memo.has(name)) continue;
    const init = unwrapExpression(bound);
    const callee = init.type === "CallExpression" ? unwrapExpression(init.callee) : undefined;
    if (callee?.type === "Identifier" && CURRIED_IDENTITY_HELPERS.has(callee.name)) continue;
    evalConstant(name, bound, env, bound.start);
  }
}

/** A message string found by {@link extractModuleCatalog}. */
export interface CatalogString {
  /** The string value. */
  readonly value: string;
  /** 1-based line of the literal. */
  readonly line: number;
  /** 1-based column of the literal. */
  readonly column: number;
  /**
   * An expression that evaluates to `value` at the end of the module (such as `home.title`), when
   * extracted with `refs: true` and provably correct (see `build/refs.ts`).
   */
  readonly ref?: string | undefined;
}

/** Options for {@link extractModuleCatalog}. */
export interface ExtractModuleOptions {
  /** Attach a `ref` to the strings that have one. @default false */
  readonly refs?: boolean | undefined;
}

/** A module re-exported by a catalog (`export * from "./x"`, `export { a } from "./x"`). */
export interface CatalogReexport {
  /** Import specifier, as written. */
  readonly source: string;
  /** 1-based line. */
  readonly line: number;
  /** 1-based column. */
  readonly column: number;
}

/** Result of {@link extractModuleCatalog}. */
export interface ModuleCatalogExtraction {
  /** Every string reachable from the module's exports, in source order of evaluation. */
  readonly strings: readonly CatalogString[];
  /** Exported values (or parts of them) that could not be evaluated statically. */
  readonly unresolved: readonly UnresolvedCatalogValue[];
  /** Value imports: local binding name to import specifier. */
  readonly imports: ReadonlyMap<string, string>;
  /** Modules re-exported from this one. */
  readonly reexports: readonly CatalogReexport[];
  /** Top-level bindings exported by name (`export const a`, `export { a }`). */
  readonly exportedLocals: readonly string[];
  /** Keys named `__proto__`, `constructor` or `prototype` in the exported values, and objects nested deeper than {@link MAX_CATALOG_DEPTH}. */
  readonly unsafeKeys: readonly UnsafeCatalogKey[];
  /** Offsets of an `export default <expression>`: the statement start and end, and the expression start. */
  readonly defaultExport?:
    | {
        readonly start: number;
        readonly expressionStart: number;
        readonly end: number;
        /** `export default defineMessages(<value>)`: where the value ends, and the call's name. */
        readonly wrapped?: { readonly valueEnd: number; readonly callee: string } | undefined;
      }
    | undefined;
}

/** Refs by `line:column` of the string literal they evaluate to. */
type RefsByLocation = ReadonlyMap<string, string>;

function collectStrings(node: ParsedValueNode, out: CatalogString[], refs?: RefsByLocation): void {
  if (node.kind === "string") {
    const ref = refs?.get(`${node.line}:${node.column}`);
    out.push({ value: node.value, line: node.line, column: node.column, ref });
  } else if (node.kind === "array") {
    for (const item of node.value) collectStrings(item, out, refs);
  } else {
    for (const child of node.value.values()) collectStrings(child, out, refs);
  }
}

function refsByLocation(program: Program, starts: readonly number[]): RefsByLocation {
  const out = new Map<string, string>();
  for (const [offset, ref] of moduleRefs(program)) {
    const { line, column } = offsetToLineCol(starts, offset);
    out.set(`${line}:${column}`, ref);
  }
  return out;
}

function collectImports(
  stmt: Extract<Program["body"][number], { type: "ImportDeclaration" }>,
  imports: Map<string, string>,
): void {
  if (stmt.importKind === "type") return;
  for (const spec of stmt.specifiers) {
    if (spec.type === "ImportSpecifier" && spec.importKind === "type") continue;
    imports.set(spec.local.name, stmt.source.value);
  }
}

/**
 * Statically extract every string a catalog module exports (all named exports and the default
 * export, unlike `loadCatalogs`, which reads one catalog object per file), and report what could
 * not be evaluated. Nothing is executed. Used by the bundler plugins to precompile ICU per module.
 *
 * Only top-level `const` bindings are followed. Anything that could change an exported value when
 * the module runs (`let`/`var`, top-level statements such as assignments or calls, destructured,
 * enum, class or namespace exports) is reported in `unresolved`, so the caller can fall back to
 * parsing at runtime instead of registering stale strings.
 *
 * @param filePath - Path used to pick the parser dialect (`.ts`, `.js`, ...).
 * @param source - Module source.
 * @param options - `refs: true` attaches accessor expressions to the strings that have one.
 * @returns Strings with locations, unresolved values, imports, re-exports and export bindings.
 * @throws SyntaxError (with `line`/`column`) when the module does not parse.
 */
export function extractModuleCatalog(
  filePath: string,
  source: string,
  options?: ExtractModuleOptions,
): ModuleCatalogExtraction {
  const starts = buildLineStarts(source);
  const program = parseProgram(filePath, source, starts);
  const acc: ExtractionAccumulator = {
    starts,
    vars: new Map(),
    functions: new Set(),
    imports: new Map(),
    reexports: [],
    exportedLocals: [],
    roots: [],
    unresolved: [],
    defaultExport: undefined,
  };
  for (const stmt of program.body) visitStatement(stmt, acc);

  const unresolved = acc.unresolved;
  const unsafeKeys: UnsafeCatalogKey[] = [];
  const env: EvalEnv = {
    vars: acc.vars,
    starts,
    unresolved,
    unsafeKeys,
    functions: acc.functions,
    memo: new Map(),
    budget: nodeBudget(source),
  };
  const strings: CatalogString[] = [];
  const refs = options?.refs === true ? refsByLocation(program, starts) : undefined;
  for (const root of acc.roots) {
    const value = evalAstExpression(root, env);
    if (value === undefined) continue;
    collectStrings(value, strings, refs);
    collectTooDeep(value, unsafeKeys);
  }
  const { imports, reexports, exportedLocals, defaultExport } = acc;
  return { strings, unresolved, imports, reexports, exportedLocals, defaultExport, unsafeKeys };
}

/**
 * Deepest object nesting a catalog may have (the root object is level 0): the runtime's limit
 * (`MAX_TREE_DEPTH` of `@typedintl/core`), which drops deeper objects from loaded catalogs and
 * refuses a trusted catalog that nests deeper.
 */
export const MAX_CATALOG_DEPTH = MAX_TREE_DEPTH;

/**
 * Reports the first object of `node` nested deeper than {@link MAX_CATALOG_DEPTH}, as the runtime
 * counts it: plain objects only (arrays are not walked), the root at level 0.
 */
function collectTooDeep(node: ParsedValueNode, out: UnsafeCatalogKey[], depth = 0): boolean {
  if (node.kind !== "object") return false;
  for (const [key, child] of node.value) {
    if (child.kind !== "object") continue;
    if (depth + 1 > MAX_CATALOG_DEPTH) {
      out.push({ key, line: child.line, column: child.column, tooDeep: true });
      return true;
    }
    if (collectTooDeep(child, out, depth + 1)) return true;
  }
  return false;
}

interface ExtractionAccumulator {
  readonly starts: readonly number[];
  readonly vars: Map<string, Expression>;
  readonly functions: Set<string>;
  readonly imports: Map<string, string>;
  readonly reexports: CatalogReexport[];
  readonly exportedLocals: string[];
  readonly roots: Expression[];
  readonly unresolved: UnresolvedCatalogValue[];
  defaultExport: ModuleCatalogExtraction["defaultExport"];
}

type Statement = Program["body"][number];
type Declaration = NonNullable<
  Extract<Statement, { type: "ExportNamedDeclaration" }>["declaration"]
>;

/** Top-level statements that cannot change a binding's value when the module runs. */
const INERT_STATEMENTS: ReadonlySet<string> = new Set([
  "EmptyStatement",
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSDeclareFunction",
  "TSNamespaceExportDeclaration",
  // Not followed: a reference to one is reported where it is used.
  "ClassDeclaration",
  "TSEnumDeclaration",
  "TSModuleDeclaration",
]);

/** `"use strict";` and other directive prologues. */
const isDirective = (stmt: Statement): boolean =>
  stmt.type === "ExpressionStatement" && typeof stmt.directive === "string";

function addUnresolved(acc: ExtractionAccumulator, start: number, reason: string): void {
  acc.unresolved.push({ reason, ...offsetToLineCol(acc.starts, start) });
}

/** Names bound by a declaration pattern (`a`, `{ a, b: [c] }`, `{ ...rest }`). */
function patternNames(pattern: BindingPattern | BindingRestElement, out: string[]): void {
  if (pattern.type === "Identifier") out.push(pattern.name);
  else if (pattern.type === "AssignmentPattern") patternNames(pattern.left, out);
  else if (pattern.type === "RestElement") patternNames(pattern.argument, out);
  else if (pattern.type === "ArrayPattern") {
    for (const element of pattern.elements) if (element !== null) patternNames(element, out);
  } else {
    for (const prop of pattern.properties) {
      patternNames(prop.type === "RestElement" ? prop : prop.value, out);
    }
  }
}

/** `const` declarators become bindings; `let`/`var` ones are reported where they are read. */
function visitVariables(
  decl: Extract<Statement, { type: "VariableDeclaration" }>,
  acc: ExtractionAccumulator,
  exported: boolean,
): void {
  if (decl.declare === true) return;
  if (decl.kind === "const") collectDeclarations(decl.declarations, acc.vars);
  for (const declarator of decl.declarations) {
    const names: string[] = [];
    patternNames(declarator.id, names);
    if (!exported) continue;
    acc.exportedLocals.push(...names);
    if (decl.kind !== "const") {
      addUnresolved(acc, declarator.start, `exported \`${decl.kind}\` (may be reassigned)`);
    } else if (declarator.id.type !== "Identifier") {
      addUnresolved(acc, declarator.start, "destructured export");
    } else if (declarator.init) {
      acc.roots.push(declarator.init);
    }
  }
}

/** `export enum`, `export class`, `export namespace`, `export function`. */
function visitExportedDeclaration(declaration: Declaration, acc: ExtractionAccumulator): void {
  if (declaration.type === "VariableDeclaration") {
    visitVariables(declaration, acc, true);
    return;
  }
  if (declaration.type === "FunctionDeclaration" || declaration.type === "TSDeclareFunction") {
    if (declaration.id !== null) acc.functions.add(declaration.id.name);
    return;
  }
  if (
    declaration.type === "TSTypeAliasDeclaration" ||
    declaration.type === "TSInterfaceDeclaration" ||
    ("declare" in declaration && declaration.declare)
  ) {
    return;
  }
  if (declaration.id?.type === "Identifier") acc.exportedLocals.push(declaration.id.name);
  addUnresolved(acc, declaration.start, `exported ${declaration.type}`);
}

function visitNamedExport(
  stmt: Extract<Statement, { type: "ExportNamedDeclaration" }>,
  acc: ExtractionAccumulator,
): void {
  if (stmt.exportKind === "type") return;
  if (stmt.source !== null) {
    acc.reexports.push({ source: stmt.source.value, ...offsetToLineCol(acc.starts, stmt.start) });
    return;
  }
  if (stmt.declaration !== null) {
    visitExportedDeclaration(stmt.declaration, acc);
    return;
  }
  for (const spec of stmt.specifiers) {
    if (spec.exportKind === "type" || spec.local.type !== "Identifier") continue;
    acc.exportedLocals.push(spec.local.name);
    acc.roots.push(spec.local);
  }
}

function visitDefaultExport(
  stmt: Extract<Statement, { type: "ExportDefaultDeclaration" }>,
  acc: ExtractionAccumulator,
): void {
  const { declaration } = stmt;
  if (declaration.type === "FunctionDeclaration") {
    if (declaration.id !== null) acc.functions.add(declaration.id.name);
    return;
  }
  if (declaration.type === "ClassDeclaration") {
    // A named class stays a declaration (the module may use its name); an anonymous one is rewritten.
    if (declaration.id === null) {
      acc.defaultExport = { start: stmt.start, expressionStart: declaration.start, end: stmt.end };
    } else {
      acc.exportedLocals.push(declaration.id.name);
    }
    addUnresolved(acc, declaration.start, "exported ClassDeclaration");
    return;
  }
  if (!isExpressionDeclaration(declaration)) return;
  // `export default defineMessages({ ... })`: the messages are the argument.
  const call = unwrapExpression(declaration);
  const [arg] = call.type === "CallExpression" ? call.arguments : [];
  const callee = call.type === "CallExpression" ? unwrapExpression(call.callee) : undefined;
  if (
    call.type === "CallExpression" &&
    call.arguments.length <= 2 &&
    callee?.type === "Identifier" &&
    callee.name === "defineMessages" &&
    arg !== undefined &&
    arg.type !== "SpreadElement"
  ) {
    acc.roots.push(arg);
    acc.defaultExport = {
      start: stmt.start,
      expressionStart: arg.start,
      end: stmt.end,
      wrapped: { valueEnd: arg.end, callee: callee.name },
    };
    return;
  }
  acc.roots.push(declaration);
  acc.defaultExport = { start: stmt.start, expressionStart: declaration.start, end: stmt.end };
}

function visitStatement(stmt: Statement, acc: ExtractionAccumulator): void {
  if (stmt.type === "VariableDeclaration") visitVariables(stmt, acc, false);
  else if (stmt.type === "ImportDeclaration") collectImports(stmt, acc.imports);
  else if (stmt.type === "ExportNamedDeclaration") visitNamedExport(stmt, acc);
  else if (stmt.type === "ExportDefaultDeclaration") visitDefaultExport(stmt, acc);
  else if (stmt.type === "ExportAllDeclaration") {
    if (stmt.exportKind !== "type") {
      acc.reexports.push({ source: stmt.source.value, ...offsetToLineCol(acc.starts, stmt.start) });
    }
  } else if (stmt.type === "FunctionDeclaration") {
    if (stmt.id !== null) acc.functions.add(stmt.id.name);
  } else if (!INERT_STATEMENTS.has(stmt.type) && !isDirective(stmt)) {
    addUnresolved(acc, stmt.start, `top-level ${stmt.type} (may change exported values)`);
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
  // JSON too: the JSON catalogs the check reports are named like modules.
  return name.replace(MODULE_EXT_RE, "").replace(JSON_EXT_RE, "");
}

/** Files of the pattern forms of `catalogs`, with the locale and namespace their pattern gives. */
async function listPatternFiles(
  sources: SourceProvider,
  config: CliConfig,
  patterns: readonly CompiledCatalogPattern[],
): Promise<{ file: string; locale: string; namespace: string }[]> {
  const globs = Array.isArray(config.catalogs) ? config.catalogs : [];
  const files = await sources.listFiles(globs, config.exclude);
  const matches = files.flatMap((file) => {
    const match = matchCatalogEntry(file, patterns, undefined);
    return match === undefined ? [] : [{ file, ...match }];
  });
  // Merged in order: a later entry, a child namespace wins.
  return matches
    .toSorted((left, right) =>
      compareMergeOrder({ ...left, path: left.file }, { ...right, path: right.file }),
    )
    .map(({ file, locale, namespace }) => ({ file, locale, namespace }));
}

/** A catalog file of the config, with the locale and namespace it holds. */
export interface ListedCatalogFile {
  readonly file: string;
  readonly locale: string;
  readonly namespace: string;
}

/** {@link compareMergeOrder} of two files of one `catalogs` entry (globs, per-locale maps). */
const inMergeOrder = (left: ListedCatalogFile, right: ListedCatalogFile): number =>
  compareMergeOrder(
    { entry: 0, namespace: left.namespace, path: left.file },
    { entry: 0, namespace: right.namespace, path: right.file },
  );

/**
 * The catalog files of the config, named, in the order they merge (a later entry, a child
 * namespace wins), in the config's declared locales.
 *
 * @param sources - Lists the files (paths relative to its root).
 * @param config - The config whose `catalogs` name them.
 * @returns The files with their locale and dotted namespace.
 */
export async function catalogFilesInMergeOrder(
  sources: SourceProvider,
  config: CliConfig,
): Promise<ListedCatalogFile[]> {
  const files = await everyCatalogFile(sources, config);
  return files.filter((it) => !JSON_EXT_RE.test(it.file));
}

/** A BCP 47-ish language tag (`en`, `pt-BR`, `zh_Hant`). */
const LOCALE_TAG_RE = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/iu;
/**
 * JSON files that are tooling config or test data, never catalogs: `package.json`,
 * `tsconfig.app.json`, `.eslintrc.json`, and anything below a `fixtures`, `mocks` or `tests` folder
 * (`locales/en/fixtures/sample.json`).
 */
const TOOLING_JSON_RE =
  /(?:^|\/)(?:(?:package|tsconfig[^/]*|composer|\.[^/]*)\.json$|(?:__)?(?:fixtures?|mocks?|tests?)(?:__)?\/)/iu;

/**
 * JSON catalogs where the config looks for catalogs: JSON files its `catalogs` globs match, and with
 * the default globs those under `locales/`, that name a locale (one the config declares, else a
 * language tag) and that no catalog module of the same locale and namespace has replaced. typedintl
 * no longer loads JSON catalogs, so the check reports each one with the way to convert it; tooling
 * JSON (`tsconfig.json`, fixtures without a locale) is no catalog and passes.
 *
 * @param sources - Lists the files (paths relative to its root).
 * @param config - The config whose `catalogs` name them.
 * @returns The JSON catalogs, sorted.
 */
export async function jsonCatalogFiles(
  sources: SourceProvider,
  config: CliConfig,
): Promise<string[]> {
  const listed = await everyCatalogFile(sources, config);
  const candidates = listed.filter((it) => JSON_EXT_RE.test(it.file));
  const globs = Array.isArray(config.catalogs) ? config.catalogs : [];
  if (globs.length === 1 && globs[0] === DEFAULT_CATALOGS_GLOB) {
    const seen = new Set(candidates.map((it) => it.file));
    for (const file of await sources.listFiles(["locales/**/*.json"], config.exclude)) {
      if (seen.has(file)) continue;
      candidates.push({ file, ...inferLocaleAndNamespace(file, ["locales/**/*"], config.locales) });
    }
  }
  const declared = config.locales;
  const isLocale = (locale: string): boolean =>
    declared === undefined ? LOCALE_TAG_RE.test(locale) : declared.includes(locale);
  const modules = listed.filter((it) => !JSON_EXT_RE.test(it.file));
  const migrated = new Set(modules.map((it) => `${it.locale}\0${it.namespace}`));
  const hasModules = new Set(modules.map((it) => it.locale));
  const replaced = (it: ListedCatalogFile): boolean =>
    migrated.has(`${it.locale}\0${it.namespace}`) ||
    (it.namespace === "" && hasModules.has(it.locale));
  return candidates
    .filter((it) => !TOOLING_JSON_RE.test(it.file) && isLocale(it.locale) && !replaced(it))
    .map((it) => it.file)
    .toSorted();
}

/** {@link catalogFilesInMergeOrder} with the JSON files the globs match. */
async function everyCatalogFile(
  sources: SourceProvider,
  config: CliConfig,
): Promise<ListedCatalogFile[]> {
  const declared = config.locales === undefined ? undefined : new Set(config.locales);
  const isDeclared = (it: ListedCatalogFile): boolean =>
    declared === undefined || declared.has(it.locale);
  if (config.catalogPatterns !== undefined && Array.isArray(config.catalogs)) {
    const files = await listPatternFiles(sources, config, config.catalogPatterns);
    return files.filter((it) => isDeclared(it));
  }
  if (Array.isArray(config.catalogs)) {
    const patterns = config.catalogs;
    const files = await sources.listFiles(patterns, config.exclude);
    return files
      .map((file) => {
        const { locale, namespace } = inferLocaleAndNamespace(file, patterns, config.locales);
        return { file, locale, namespace };
      })
      .filter((it) => isDeclared(it))
      .toSorted(inMergeOrder);
  }
  const perLocale = await Promise.all(
    Object.entries(config.catalogs).map(async ([locale, patternOrList]) => {
      const patterns = Array.isArray(patternOrList) ? patternOrList : [patternOrList];
      const files = await sources.listFiles(patterns, config.exclude);
      return files
        .map((file) => {
          const { namespace } = inferLocaleAndNamespace(file, patterns, [locale]);
          // A locale's only file, named like the locale, holds the whole locale.
          return {
            file,
            locale,
            namespace: files.length === 1 && namespace === locale ? "" : namespace,
          };
        })
        .toSorted(inMergeOrder);
    }),
  );
  return perLocale.flat();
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
  /** Keys defined twice for a locale, in merge order (reported as `duplicate-key`). */
  readonly duplicates: readonly CatalogDuplicateKey[];
  /** The config's catalog files with their locale and namespace, in merge order. */
  readonly modules: readonly ListedCatalogFile[];
  /** Catalog files whose default export is `defineMessages(…)`: namespace modules. */
  readonly handles: ReadonlySet<string>;
}

function toLoadError(file: string, error: unknown): CatalogLoadError {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof ModuleParseError || error instanceof CatalogExpansionError) {
    return { file, message, line: error.line, column: error.column };
  }
  return { file, message };
}

/** The catalog of `locale` in `map`, created empty on first use. */
function localeEntry(map: Map<string, MutableLocaleCatalog>, locale: string): MutableLocaleCatalog {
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
}

/**
 * Parsed catalog files kept across the projects of one run (`checkWorkspace`): a shared catalog
 * imported by several packages is parsed once. An entry is reused only while the file's content is
 * unchanged, so an edit between two checks is parsed again.
 */
export interface CatalogParseCache {
  /**
   * The entry key of `file` (relative to the root of `sources`), the same for every provider that
   * reaches the file (its absolute path); `undefined` leaves the file uncached.
   */
  readonly keyOf: (sources: SourceProvider, file: string) => string | undefined;
  readonly entries: Map<string, { readonly content: string; readonly root: ParsedValueNode }>;
}

/** {@link parseModuleCatalog}, reusing the parse `cache` holds for the same file and content. */
function parseCatalogFile(
  sources: SourceProvider,
  file: string,
  content: string,
  cache: CatalogParseCache | undefined,
): ParsedValueNode {
  const key = cache?.keyOf(sources, file);
  if (cache === undefined || key === undefined) return parseModuleCatalog(file, content);
  const cached = cache.entries.get(key);
  if (cached?.content === content) return cached.root;
  const root = parseModuleCatalog(file, content);
  cache.entries.set(key, { content, root });
  return root;
}

/**
 * Whether a default-locale catalog module is a namespace (a handle): its default export is
 * `defineMessages({ ... })` imported from `@typedintl/core` (read from its syntax). A catalog
 * without it (an app with a whole catalog) is plain data.
 *
 * @param code - The module's source.
 * @param file - Its file name.
 * @returns `true` for a namespace module.
 */
export const isNamespaceModuleSource = (code: string, file?: string): boolean =>
  isNamespaceSource(code, file);

/** What loading catalog files builds up. */
interface CatalogAccumulator {
  readonly map: Map<string, MutableLocaleCatalog>;
  readonly catalogFiles: Set<string>;
  readonly errors: CatalogLoadError[];
  readonly duplicates: CatalogDuplicateKey[];
  readonly handles: Set<string>;
  /** One string per key across locales: comparing keys then compares references. */
  readonly keys: Map<string, string>;
}

/** Read, parse and flatten `listed` into `acc`, merging in listing order. */
async function mergeCatalogFiles(
  sources: SourceProvider,
  listed: readonly ListedCatalogFile[],
  parseCache: CatalogParseCache | undefined,
  acc: CatalogAccumulator,
): Promise<void> {
  const { keys } = acc;
  const onDuplicate = (duplicate: CatalogDuplicateKey): void => {
    acc.duplicates.push(duplicate);
  };
  // Read and parse in parallel; return the merge step, so merges run in listing order (the
  // output must not depend on which read finishes first).
  const loadFile = async (file: string, locale: string, namespace: string): Promise<() => void> => {
    const content = await sources.readFile(file);
    if (isNamespaceModuleSource(content, file)) acc.handles.add(file);
    let root: ParsedValueNode;
    try {
      root = parseCatalogFile(sources, file, content, parseCache);
    } catch (error) {
      return () => {
        acc.catalogFiles.add(file);
        acc.errors.push(toLoadError(file, error));
      };
    }
    return () => {
      acc.catalogFiles.add(file);
      const target = localeEntry(acc.map, locale);
      target.files.push(file);
      flattenCatalogNode(root, namespace, { file, target, onDuplicate, keys });
    };
  };
  const merges = await Promise.all(listed.map((it) => loadFile(it.file, it.locale, it.namespace)));
  for (const merge of merges) merge();
  reportNamespaceOverlaps(listed, acc);
  // Merge order decides which value wins; a locale's files stay in path order for reports.
  for (const catalog of acc.map.values()) catalog.files.sort();
}

/** Namespaces by the path of each of their ancestors (`checkout` for `checkout.payment`). */
function ancestorsOf(namespaces: Iterable<string>): Map<string, string> {
  const ancestors = new Map<string, string>();
  for (const namespace of namespaces) {
    const segments = namespace.split(".");
    for (let at = 1; at < segments.length; at++) {
      const path = segments.slice(0, at).join(".");
      if (!ancestors.has(path)) ancestors.set(path, namespace);
    }
  }
  return ancestors;
}

/** The namespaces of each locale of `listed`, each with its first file. */
function namespacesByLocale(
  listed: readonly ListedCatalogFile[],
): Map<string, Map<string, string>> {
  const byLocale = new Map<string, Map<string, string>>();
  for (const it of listed) {
    const namespaces = byLocale.get(it.locale) ?? new Map<string, string>();
    if (!namespaces.has(it.namespace)) namespaces.set(it.namespace, it.file);
    byLocale.set(it.locale, namespaces);
  }
  return byLocale;
}

/** Whether some namespace of `namespaces` is below another. */
function hasNested(namespaces: ReadonlyMap<string, string>): boolean {
  if (namespaces.has("")) return namespaces.size > 1;
  return [...namespaces.keys()].some((namespace) =>
    namespace
      .split(".")
      .some((_, at, segments) => at > 0 && namespaces.has(segments.slice(0, at).join("."))),
  );
}

/**
 * The namespace the key `key` of the namespace `own` lies in or leads to (a deeper one of
 * `namespaces`), if any.
 */
function overlappedNamespace(
  key: string,
  own: string,
  namespaces: ReadonlyMap<string, string>,
  ancestors: ReadonlyMap<string, string>,
): string | undefined {
  const segments = key.split(".");
  for (let at = own === "" ? 0 : own.split(".").length; at < segments.length; at++) {
    const path = segments.slice(0, at + 1).join(".");
    if (path !== own && namespaces.has(path)) return path;
  }
  return ancestors.get(key);
}

/** Every proper dotted prefix of the keys of `leaves` (`a` and `a.b` of `a.b.c`). */
function containersOf(leaves: Iterable<string>): Set<string> {
  const containers = new Set<string>();
  for (const key of leaves) {
    for (let at = key.indexOf("."); at !== -1; at = key.indexOf(".", at + 1)) {
      containers.add(key.slice(0, at));
    }
  }
  return containers;
}

/**
 * Whether the leaf `key` collides at runtime, where namespaces merge into one tree: it holds a
 * message where other words are (`containers` has it), or lies below another message.
 */
function collides(
  key: string,
  leaves: ReadonlyMap<string, unknown>,
  containers: ReadonlySet<string>,
): boolean {
  if (containers.has(key)) return true;
  for (let at = key.indexOf("."); at !== -1; at = key.indexOf(".", at + 1)) {
    if (leaves.has(key.slice(0, at))) return true;
  }
  return false;
}

/**
 * Keys of `listed` that lie where a deeper namespace of their locale is, or a message on its way
 * (`payment.title` of `checkout` beside `checkout.payment`), as duplicates with their `namespace`:
 * one per file and namespace, the first key that collides at runtime (`collides`) if one does.
 */
function reportNamespaceOverlaps(
  listed: readonly ListedCatalogFile[],
  acc: CatalogAccumulator,
): void {
  const namespaceOf = new Map(listed.map((it) => [it.file, it.namespace]));
  for (const [locale, namespaces] of namespacesByLocale(listed)) {
    const catalog = acc.map.get(locale);
    // No namespace below another: nothing can overlap.
    if (catalog === undefined || !hasNested(namespaces)) continue;
    const ancestors = ancestorsOf([...namespaces.keys()].filter((namespace) => namespace !== ""));
    const containers = containersOf(catalog.leaves.keys());
    const found = new Map<string, CatalogDuplicateKey>();
    for (const [key, leaf] of catalog.leaves) {
      const own = namespaceOf.get(leaf.file);
      const namespace =
        own === undefined ? undefined : overlappedNamespace(key, own, namespaces, ancestors);
      const file = namespace === undefined ? undefined : namespaces.get(namespace);
      if (namespace === undefined || file === undefined || file === leaf.file) continue;
      const id = `${leaf.file}\0${namespace}`;
      const earlier = found.get(id);
      if (earlier?.collides === true) continue;
      const clash = collides(key, catalog.leaves, containers);
      if (earlier !== undefined && !clash) continue;
      found.set(id, {
        locale,
        key,
        file: leaf.file,
        line: leaf.line,
        column: leaf.column,
        previous: { file, line: 1, column: 1 },
        namespace,
        collides: clash,
      });
    }
    acc.duplicates.push(...found.values());
  }
}

/** The catalogs {@link loadCatalogs} built, by the map it returned: {@link loadMoreCatalogs} extends them. */
const mutableCatalogs = new WeakMap<object, Map<string, MutableLocaleCatalog>>();

/** By file, in UTF-16 code unit order (never the host locale's, as `localeCompare` would). */
const byFile = (left: CatalogLoadError, right: CatalogLoadError): number => {
  if (left.file === right.file) return 0;
  return left.file < right.file ? -1 : 1;
};

/** Load and flatten all translation catalogs discovered by `SourceProvider`. */
export async function loadCatalogs(
  sources: SourceProvider,
  config: CliConfig,
  parseCache?: CatalogParseCache,
): Promise<LoadedCatalogs> {
  const acc: CatalogAccumulator = {
    map: new Map(),
    catalogFiles: new Set(),
    errors: [],
    duplicates: [],
    handles: new Set(),
    keys: new Map(),
  };
  const listed = await catalogFilesInMergeOrder(sources, config);
  await mergeCatalogFiles(sources, listed, parseCache, acc);

  if (config.locales) {
    for (const loc of config.locales) {
      localeEntry(acc.map, loc);
    }
  }
  mutableCatalogs.set(acc.map, acc.map);

  return {
    catalogs: acc.map,
    catalogFiles: acc.catalogFiles,
    errors: acc.errors.toSorted(byFile),
    duplicates: acc.duplicates,
    modules: listed,
    handles: acc.handles,
  };
}

/**
 * `loaded` with more catalog files merged in after its own (the namespaces a project imports from
 * another project of the workspace, each under its own prefix). The locale catalogs of `loaded`
 * are extended in place.
 *
 * @param sources - Reads the files (paths relative to its root).
 * @param loaded - What {@link loadCatalogs} returned.
 * @param listed - The files, with their locale and the prefix their keys get, in merge order.
 * @param parseCache - Parsed files to reuse.
 * @returns `loaded` with the files' messages, errors and duplicates added.
 */
export async function loadMoreCatalogs(
  sources: SourceProvider,
  loaded: LoadedCatalogs,
  listed: readonly ListedCatalogFile[],
  parseCache?: CatalogParseCache,
): Promise<LoadedCatalogs> {
  if (listed.length === 0) return loaded;
  const map = mutableCatalogs.get(loaded.catalogs);
  if (map === undefined) throw new Error("loadMoreCatalogs takes what loadCatalogs returned.");
  const acc: CatalogAccumulator = {
    map,
    catalogFiles: new Set(loaded.catalogFiles),
    errors: [...loaded.errors],
    duplicates: [...loaded.duplicates],
    handles: new Set(loaded.handles),
    keys: new Map(),
  };
  await mergeCatalogFiles(sources, listed, parseCache, acc);
  return {
    ...loaded,
    catalogFiles: acc.catalogFiles,
    errors: acc.errors.toSorted(byFile),
    duplicates: acc.duplicates,
    handles: acc.handles,
  };
}

/**
 * The files {@link loadCatalogs} reads (the same discovery), so a source scan can skip them before
 * they load.
 *
 * @param sources - Source provider.
 * @param config - Loaded config.
 * @returns Catalog file paths.
 */
export async function listCatalogFiles(
  sources: SourceProvider,
  config: CliConfig,
): Promise<ReadonlySet<string>> {
  const { catalogs } = config;
  const groups = Array.isArray(catalogs)
    ? [catalogs]
    : Object.values(catalogs).map((patterns) => (Array.isArray(patterns) ? patterns : [patterns]));
  const lists = await Promise.all(
    groups.map((patterns) => sources.listFiles(patterns, config.exclude)),
  );
  const { catalogPatterns } = config;
  const files = lists.flat().filter((file) => !JSON_EXT_RE.test(file));
  return new Set(
    catalogPatterns === undefined
      ? files
      : files.filter((file) => matchCatalogFile(file, catalogPatterns, undefined) !== undefined),
  );
}
