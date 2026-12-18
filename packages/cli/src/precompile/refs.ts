import { isObj } from "@typedintl/shared";
import type {
  ExportNamedDeclaration,
  Expression,
  ObjectMethodProperty,
  ObjectProperty,
  Program,
  VariableDeclaration,
} from "oxc-parser";
import type { CatalogString } from "../catalog/catalog.js";
import { buildLineStarts } from "../catalog/json-source-map.js";

/**
 * Accessor expressions for a catalog module's string literals, valid at the end of the module,
 * where the build plugins append the registration: `packCompiled` then emits `home.title` instead
 * of repeating the template.
 *
 * A ref is only produced when it provably evaluates to the literal there:
 * - the module runs no code that could reassign or mutate a binding before its end (only imports,
 *   `const` declarations with side-effect-free initializers, functions, types and exports);
 * - the root is a top-level `const` of this module, and every step is a property of a plain
 *   object or array literal that nothing defined later in that literal can override. Calls that
 *   reshape values (`composeCatalogs`, `errorMessages`) are never looked through; `Object.freeze`,
 *   `as const`, `satisfies`, `!` and parentheses are;
 * - the root is certainly kept by a bundler that tree-shakes the module's unused exports (see
 *   {@link moduleRefs}), so a ref never pins an object that the literal alone would let go.
 */

type Statement = Program["body"][number];
type Node = Expression;

/** Bindings a module's top level declares, for the purity checks. */
interface ModuleScope {
  /** Top-level `const name = init`. */
  readonly consts: Map<string, Expression>;
  /** Value imports: local name to specifier. */
  readonly imports: Map<string, string>;
  /** Every top-level binding name (to tell whether `Object` is shadowed). */
  readonly names: Set<string>;
}

/** Statements that run no code. */
const INERT: ReadonlySet<string> = new Set([
  "EmptyStatement",
  "FunctionDeclaration",
  "TSDeclareFunction",
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSNamespaceExportDeclaration",
  "ExportAllDeclaration",
]);
const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u;
const INDEX_RE = /^(?:0|[1-9]\d{0,8})$/u;
/** Keys `JSON.stringify` leaves line terminators in: not valid in a `["key"]` ref. */
const UNSAFE_KEY_RE = /[\u2028\u2029]/u;
const LIBRARY_RE = /^@typedintl\/core(?:\/|$)/u;
/**
 * typedintl helpers that never mutate their arguments: `composeCatalogs` returns a fresh deep copy,
 * `variableList` its argument unchanged.
 */
const DATA_HELPERS: ReadonlySet<string> = new Set(["composeCatalogs", "variableList"]);
const MAX_DEPTH = 64;
const REF_ROOT_RE = /^[\w$]+/u;
/** Reach of gzip (deflate) back-references. */
const GZIP_WINDOW = 32_768;

function unwrap(expr: Node): Node {
  let node = expr;
  while (
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSTypeAssertion" ||
    node.type === "TSNonNullExpression" ||
    node.type === "ParenthesizedExpression"
  ) {
    node = node.expression;
  }
  return node;
}

const isLibraryImport = (scope: ModuleScope, name: string): boolean =>
  LIBRARY_RE.test(scope.imports.get(name) ?? "");

/** `Object.freeze(x)` with the global `Object`: returns `x`. */
function frozenValue(node: Node, scope: ModuleScope): Node | undefined {
  if (node.type !== "CallExpression" || node.optional || node.arguments.length !== 1) {
    return undefined;
  }
  const callee = unwrap(node.callee);
  const [arg] = node.arguments;
  const isFreeze =
    callee.type === "MemberExpression" &&
    !callee.computed &&
    !callee.optional &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Object" &&
    !scope.names.has("Object") &&
    callee.property.type === "Identifier" &&
    callee.property.name === "freeze";
  return isFreeze && arg !== undefined && arg.type !== "SpreadElement" ? arg : undefined;
}

/** `errorMessages(...)` imported from typedintl: returns the identity function. */
function isCurriedHelper(node: Node, scope: ModuleScope, depth: number): boolean {
  if (node.type !== "CallExpression" || node.optional) return false;
  const callee = unwrap(node.callee);
  return (
    callee.type === "Identifier" &&
    callee.name === "errorMessages" &&
    isLibraryImport(scope, callee.name) &&
    pureArguments(node.arguments, scope, depth)
  );
}

function pureArguments(
  args: Extract<Node, { type: "CallExpression" }>["arguments"],
  scope: ModuleScope,
  depth: number,
): boolean {
  return args.every((arg) => arg.type !== "SpreadElement" && isPure(arg, scope, depth + 1));
}

/**
 * Arguments a data helper may read deeply (`composeCatalogs` clones them): only this module's
 * literals. An imported object's getter could otherwise mutate one of this module's constants
 * through a circular import, so a ref would read a different text than the literal it replaces.
 */
function localArguments(
  args: Extract<Node, { type: "CallExpression" }>["arguments"],
  scope: ModuleScope,
  depth: number,
): boolean {
  return args.every((arg) => arg.type !== "SpreadElement" && isLocalTree(arg, scope, depth + 1));
}

/** Children of an object or array literal: property values, elements and spread arguments. */
function literalChildren(node: Node): Node[] {
  if (node.type === "ObjectExpression") {
    return node.properties.map((prop) =>
      prop.type === "SpreadElement" ? prop.argument : prop.value,
    );
  }
  if (node.type !== "ArrayExpression") return [];
  return node.elements.flatMap((element) => {
    if (element === null) return [];
    return [element.type === "SpreadElement" ? element.argument : element];
  });
}

/** {@link isLocalData} at every depth: reading `expr` deeply reaches no other module's value. */
function isLocalTree(expr: Node, scope: ModuleScope, depth: number): boolean {
  const node = unwrap(expr);
  if (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") return true;
  if (depth > MAX_DEPTH || !isLocalData(node, scope, depth)) return false;
  if (node.type === "Identifier") {
    const bound = scope.consts.get(node.name);
    return bound !== undefined && isLocalTree(bound, scope, depth + 1);
  }
  const frozen = frozenValue(node, scope);
  if (frozen !== undefined) return isLocalTree(frozen, scope, depth + 1);
  return literalChildren(node).every((child) => isLocalTree(child, scope, depth + 1));
}

function isPureCall(
  node: Extract<Node, { type: "CallExpression" }>,
  scope: ModuleScope,
  depth: number,
): boolean {
  if (node.optional || !pureArguments(node.arguments, scope, depth)) return false;
  if (frozenValue(node, scope) !== undefined) return true;
  const callee = unwrap(node.callee);
  if (callee.type === "Identifier") {
    if (DATA_HELPERS.has(callee.name)) {
      return isLibraryImport(scope, callee.name) && localArguments(node.arguments, scope, depth);
    }
    const bound = scope.consts.get(callee.name);
    return bound !== undefined && isCurriedHelper(unwrap(bound), scope, depth + 1);
  }
  return isCurriedHelper(callee, scope, depth + 1);
}

/** Literals that evaluate without running code. */
const LITERALS: ReadonlySet<string> = new Set(["Literal", "ObjectExpression", "ArrayExpression"]);
const isPlainTemplate = (node: Node): boolean =>
  node.type === "TemplateLiteral" && node.expressions.length === 0;

/** A value spreading which runs no code: a literal, or a local constant bound to one. */
function isLocalData(expr: Node, scope: ModuleScope, depth: number): boolean {
  const node = unwrap(expr);
  if (depth > MAX_DEPTH) return false;
  if (LITERALS.has(node.type) || isPlainTemplate(node)) return true;
  if (node.type === "Identifier") {
    const bound = scope.consts.get(node.name);
    return bound !== undefined && isLocalData(bound, scope, depth + 1);
  }
  if (node.type !== "CallExpression") return false;
  const frozen = frozenValue(node, scope);
  if (frozen !== undefined) return isLocalData(frozen, scope, depth + 1);
  return isPureCall(node, scope, depth);
}

function isPureProperty(
  prop: ObjectProperty | ObjectMethodProperty,
  scope: ModuleScope,
  depth: number,
): boolean {
  if (prop.kind !== "init") return false;
  if (prop.computed && prop.key.type !== "Literal") return false;
  return isPure(prop.value, scope, depth + 1);
}

const isPureSpread = (argument: Node, scope: ModuleScope, depth: number): boolean =>
  isLocalData(argument, scope, depth + 1) && isPure(argument, scope, depth + 1);

/** Values whose evaluation runs no code. */
const PURE_LEAVES: ReadonlySet<string> = new Set([
  "Literal",
  "Identifier",
  "ArrowFunctionExpression",
  "FunctionExpression",
]);

/** Whether evaluating `expr` cannot run user code (getters, calls, assignments). */
function isPure(expr: Node, scope: ModuleScope, depth = 0): boolean {
  const node = unwrap(expr);
  if (depth > MAX_DEPTH) return false;
  if (PURE_LEAVES.has(node.type) || isPlainTemplate(node)) return true;
  if (node.type === "ObjectExpression") {
    return node.properties.every((prop) =>
      prop.type === "SpreadElement"
        ? isPureSpread(prop.argument, scope, depth)
        : isPureProperty(prop, scope, depth),
    );
  }
  if (node.type === "ArrayExpression") {
    return node.elements.every((element) => {
      if (element === null) return true;
      if (element.type === "SpreadElement") return isPureSpread(element.argument, scope, depth);
      return isPure(element, scope, depth + 1);
    });
  }
  return node.type === "CallExpression" && isPureCall(node, scope, depth);
}

/** Declarations `export default` can hold besides an expression. */
const DEFAULT_DECLARATIONS: ReadonlySet<string> = new Set([
  "FunctionDeclaration",
  "ClassDeclaration",
  "TSInterfaceDeclaration",
  "TSDeclareFunction",
]);

function isExpressionNode(decl: unknown): decl is Expression {
  return isObj(decl) && typeof decl["type"] === "string" && !DEFAULT_DECLARATIONS.has(decl["type"]);
}

/**
 * The messages of `export default <expression>`: the expression, or the argument of
 * `defineMessages(<expression>)` (a namespace's default-locale catalog), which the transform binds
 * in its place (the handle wraps the very object the refs read).
 */
function defaultExpression(stmt: Statement): Expression | undefined {
  if (stmt.type !== "ExportDefaultDeclaration") return undefined;
  const decl: unknown = stmt.declaration;
  if (!isExpressionNode(decl)) return undefined;
  return definedMessages(decl) ?? decl;
}

/** The argument of `defineMessages(<argument>)`, or `undefined` for any other expression. */
export function definedMessages(expr: Expression): Expression | undefined {
  const node = unwrap(expr);
  if (node.type !== "CallExpression" || node.optional || node.arguments.length !== 1) {
    return undefined;
  }
  const callee = unwrap(node.callee);
  const [arg] = node.arguments;
  return callee.type === "Identifier" &&
    callee.name === "defineMessages" &&
    arg !== undefined &&
    arg.type !== "SpreadElement"
    ? arg
    : undefined;
}

function addImports(
  stmt: Extract<Statement, { type: "ImportDeclaration" }>,
  scope: ModuleScope,
): void {
  if (stmt.importKind === "type") return;
  for (const spec of stmt.specifiers) {
    scope.names.add(spec.local.name);
    if (spec.type !== "ImportSpecifier" || spec.importKind !== "type") {
      scope.imports.set(spec.local.name, stmt.source.value);
    }
  }
}

/** The name a declaration binds (`function f`, `class C`, `enum E`), if any. */
function declaredName(decl: { readonly type: string } | null): string | undefined {
  if (decl === null || !("id" in decl) || !isObj(decl.id)) return undefined;
  const { name } = decl.id;
  return typeof name === "string" ? name : undefined;
}

function addNames(stmt: Statement, scope: ModuleScope): void {
  if (stmt.type === "ImportDeclaration") {
    addImports(stmt, scope);
    return;
  }
  const exported =
    stmt.type === "ExportNamedDeclaration" || stmt.type === "ExportDefaultDeclaration";
  const decl = exported ? stmt.declaration : stmt;
  const name = declaredName(decl);
  if (name !== undefined) scope.names.add(name);
  if (decl?.type === "VariableDeclaration") addVariables(decl, scope);
}

function addVariables(decl: VariableDeclaration, scope: ModuleScope): void {
  for (const declarator of decl.declarations) {
    if (declarator.id.type !== "Identifier") continue;
    scope.names.add(declarator.id.name);
    if (decl.kind === "const" && declarator.init)
      scope.consts.set(declarator.id.name, declarator.init);
  }
}

function pureVariables(decl: VariableDeclaration, scope: ModuleScope): boolean {
  if (decl.declare === true) return true;
  return (
    decl.kind === "const" &&
    decl.declarations.every(
      (declarator) =>
        declarator.id.type === "Identifier" &&
        (declarator.init === null || isPure(declarator.init, scope)),
    )
  );
}

function isInertExport(
  stmt: Extract<Statement, { type: "ExportNamedDeclaration" }>,
  scope: ModuleScope,
): boolean {
  const decl = stmt.declaration;
  if (decl === null || stmt.exportKind === "type") return true;
  if (decl.type === "VariableDeclaration") return pureVariables(decl, scope);
  return INERT.has(decl.type) || ("declare" in decl && decl.declare);
}

/** Whether a top-level statement leaves every binding as its initializer evaluates. */
function isInertStatement(stmt: Statement, scope: ModuleScope): boolean {
  if (INERT.has(stmt.type) || stmt.type === "ImportDeclaration") return true;
  if (stmt.type === "VariableDeclaration") return pureVariables(stmt, scope);
  if (stmt.type === "ExportNamedDeclaration") return isInertExport(stmt, scope);
  if (stmt.type === "ExportDefaultDeclaration") {
    if (stmt.declaration.type === "ClassDeclaration") return false;
    const expr = defaultExpression(stmt);
    return expr === undefined || isPure(expr, scope);
  }
  if (stmt.type === "ExpressionStatement") return typeof stmt.directive === "string";
  return (stmt.type === "TSEnumDeclaration" || stmt.type === "TSModuleDeclaration") && stmt.declare;
}

/**
 * The accessor for property `key` (`.key`, `[0]`, `["key"]`), or `undefined` when none is safe.
 *
 * @param key - Property name.
 * @returns The accessor, appended to an expression.
 */
export function refAccessor(key: string): string | undefined {
  if (key === "__proto__") return undefined;
  if (IDENTIFIER_RE.test(key)) return `.${key}`;
  if (INDEX_RE.test(key)) return `[${key}]`;
  return UNSAFE_KEY_RE.test(key) ? undefined : `[${JSON.stringify(key)}]`;
}

function propertyKey(prop: ObjectProperty | ObjectMethodProperty): string | undefined {
  const { key } = prop;
  if (!prop.computed && key.type === "Identifier") return key.name;
  if (key.type !== "Literal") return undefined;
  return typeof key.value === "string" || typeof key.value === "number"
    ? String(key.value)
    : undefined;
}

interface RefWalk {
  readonly scope: ModuleScope;
  /** Literal start offset to its shortest ref. */
  readonly out: Map<number, string>;
}

function record(walk: RefWalk, start: number, ref: string): void {
  const known = walk.out.get(start);
  if (known === undefined || ref.length < known.length) walk.out.set(start, ref);
}

function walkObject(
  walk: RefWalk,
  node: Extract<Node, { type: "ObjectExpression" }>,
  path: string,
  depth: number,
): void {
  // From the end: a property is final when no later property or spread can override it.
  const later = new Set<string>();
  for (let idx = node.properties.length - 1; idx >= 0; idx -= 1) {
    const prop = node.properties[idx];
    if (prop === undefined || prop.type === "SpreadElement") return;
    const key = propertyKey(prop);
    if (key === undefined) return;
    const step =
      later.has(key) || prop.kind !== "init" || prop.method ? undefined : refAccessor(key);
    later.add(key);
    if (step !== undefined) walkValue(walk, prop.value, `${path}${step}`, depth + 1);
  }
}

function walkValue(walk: RefWalk, expr: Node, path: string, depth: number): void {
  let node = unwrap(expr);
  if (depth > MAX_DEPTH) return;
  const frozen = frozenValue(node, walk.scope);
  if (frozen !== undefined) node = unwrap(frozen);
  if (
    (node.type === "Literal" && typeof node.value === "string") ||
    (node.type === "TemplateLiteral" && node.expressions.length === 0)
  ) {
    record(walk, node.start, path);
  } else if (node.type === "ObjectExpression") {
    walkObject(walk, node, path, depth);
  } else if (node.type === "ArrayExpression") {
    for (const [idx, element] of node.elements.entries()) {
      if (element?.type === "SpreadElement") return;
      if (element !== null) walkValue(walk, element, `${path}[${idx}]`, depth + 1);
    }
  }
}

/** The binding name `transformCatalogModule` gives an `export default <expression>` it rewrites. */
export const DEFAULT_BINDING = "__typedintl_default";

/** Declarations that bind no value. */
const TYPE_DECLARATIONS: ReadonlySet<string> = new Set([
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSDeclareFunction",
]);

/** Exported local names of `export ...` (`undefined` for a re-export, whose binding is not here). */
function exportedLocals(stmt: ExportNamedDeclaration): (string | undefined)[] {
  const decl = stmt.declaration;
  if (decl?.type === "VariableDeclaration") {
    return decl.declarations.map((item) =>
      item.id.type === "Identifier" ? item.id.name : undefined,
    );
  }
  if (decl !== null) return TYPE_DECLARATIONS.has(decl.type) ? [] : [declaredName(decl)];
  return stmt.specifiers
    .filter((spec) => spec.exportKind !== "type")
    .map((spec) =>
      stmt.source === null && spec.local.type === "Identifier" ? spec.local.name : undefined,
    );
}

/** The module's exports: value bindings it exports by name, and whether it has a default export. */
function moduleExports(program: Program): { named: (string | undefined)[]; defaults: number } {
  const named: (string | undefined)[] = [];
  let defaults = 0;
  for (const stmt of program.body) {
    if (stmt.type === "ExportDefaultDeclaration") defaults += 1;
    else if (stmt.type === "ExportAllDeclaration" && stmt.exportKind !== "type")
      named.push(undefined);
    else if (stmt.type === "ExportNamedDeclaration" && stmt.exportKind !== "type") {
      named.push(...exportedLocals(stmt));
    }
  }
  return { named, defaults };
}

/** Add `expr`'s bindings, and the bindings their `const` initializers reference, to `out`. */
function addReferences(expr: Node, scope: ModuleScope, out: Set<string>, depth: number): void {
  const node = unwrap(expr);
  if (depth > MAX_DEPTH) return;
  if (node.type === "Identifier") {
    if (out.has(node.name)) return;
    out.add(node.name);
    const bound = scope.consts.get(node.name);
    if (bound !== undefined) addReferences(bound, scope, out, depth + 1);
    return;
  }
  const children =
    node.type === "CallExpression"
      ? node.arguments.map((arg) => (arg.type === "SpreadElement" ? arg.argument : arg))
      : literalChildren(node);
  for (const child of children) addReferences(child, scope, out, depth + 1);
}

/**
 * Bindings a bundler keeps whenever it keeps the module: the default export and what it
 * references (directly, or through `composeCatalogs` and other calls), or the single exported
 * binding of a module with one export and what that references. Another export (`export const fr`
 * next to `export default en`) can be tree-shaken, and a ref would keep it alive.
 */
function retainedRoots(program: Program, scope: ModuleScope): Set<string> {
  const out = new Set<string>([DEFAULT_BINDING]);
  const { named, defaults } = moduleExports(program);
  for (const stmt of program.body) {
    const expr = defaultExpression(stmt);
    if (expr !== undefined) addReferences(expr, scope, out, 0);
  }
  const [single] = named;
  if (defaults === 0 && named.length === 1 && single !== undefined) {
    out.add(single);
    const bound = scope.consts.get(single);
    if (bound !== undefined) addReferences(bound, scope, out, 0);
  }
  return out;
}

/**
 * Refs for the string literals of a module (see the file comment): literal start offset to an
 * accessor expression. Empty when the module runs code that could change a binding. A literal
 * under `export default <expression>` gets a ref rooted at {@link DEFAULT_BINDING}, valid once the
 * caller rewrites the statement to `const __typedintl_default = <expression>`. Only roots a
 * bundler certainly keeps get refs (the default export, what it references, or a module's single
 * export); literals elsewhere stay literals.
 *
 * @param program - The parsed module.
 * @returns Literal offsets to refs.
 */
export function moduleRefs(program: Program): Map<number, string> {
  const scope: ModuleScope = { consts: new Map(), imports: new Map(), names: new Set() };
  for (const stmt of program.body) addNames(stmt, scope);
  const walk: RefWalk = { scope, out: new Map() };
  if (!program.body.every((stmt) => isInertStatement(stmt, scope))) return walk.out;
  const retained = retainedRoots(program, scope);
  for (const [name, init] of scope.consts) {
    if (IDENTIFIER_RE.test(name) && retained.has(name)) walkValue(walk, init, name, 0);
  }
  if (scope.names.has(DEFAULT_BINDING)) return walk.out;
  for (const stmt of program.body) {
    const expr = defaultExpression(stmt);
    if (expr !== undefined) walkValue(walk, expr, DEFAULT_BINDING, 0);
  }
  return walk.out;
}

/**
 * The binding a ref reads (`home` in `home.title`).
 *
 * @param ref - A ref.
 * @returns Its root identifier.
 */
export const refRoot = (ref: string): string => REF_ROOT_RE.exec(ref)?.[0] ?? ref;

/** Length of `ref` after a typical minifier, which mangles bindings to 1-2 characters. */
function minifiedLength(ref: string): number {
  const root = refRoot(ref);
  return Math.min(root.length, 2) + ref.length - root.length;
}

/** A ref candidate for a template, and how far its nearest literal is from the module's end. */
export interface RefCandidate {
  readonly ref: string;
  readonly distance: number;
}

/**
 * Per template, the shortest ref among the strings that hold it, and the distance from its
 * nearest literal with a ref to the end of `code` (the text the strings' locations point into,
 * which the registration is appended to). Only strings with a ref count: they are in bindings the
 * bundler keeps (see {@link moduleRefs}), so their literal is certainly in the output.
 *
 * @param strings - Extracted strings, with refs.
 * @param code - The text their locations point into.
 * @returns Template to candidate.
 */
export function refCandidates(
  strings: readonly CatalogString[],
  code: string,
): Map<string, RefCandidate> {
  const starts = buildLineStarts(code);
  const nearest = new Map<string, number>();
  const shortest = new Map<string, string>();
  for (const { value, ref, line, column } of strings) {
    // A string without a ref may sit in an export the bundler drops: no copy gzip can reuse.
    if (ref === undefined) continue;
    const distance = code.length - (starts[line - 1] ?? 0) - column + 1;
    nearest.set(value, Math.min(distance, nearest.get(value) ?? distance));
    const known = shortest.get(value);
    if (known === undefined || ref.length < known.length) {
      shortest.set(value, ref);
    }
  }
  const out = new Map<string, RefCandidate>();
  for (const [template, ref] of shortest) {
    out.set(template, { ref, distance: nearest.get(template) ?? 0 });
  }
  return out;
}

/**
 * Pick ref or literal per template, in registration order, for the smaller gzipped module. Only
 * templates held by a binding the bundler keeps have a candidate, so a ref never keeps a
 * tree-shaken export alive, and the distance is to a copy that stays in the output. A literal
 * within gzip's window of an earlier copy compresses to a back-reference of a few bytes,
 * which only a bare binding beats; farther away it costs its full compressed size, so the ref
 * wins when it is shorter once minified. The distance counts the payload emitted before the
 * entry (its literal or ref, plus roughly the template's length in tokens).
 *
 * @param templates - Templates in registration order.
 * @param candidates - From {@link refCandidates}.
 * @returns The ref to emit per template, or `undefined` for the literal.
 */
export function chooseRefs(
  templates: readonly string[],
  candidates: ReadonlyMap<string, RefCandidate>,
): (string | undefined)[] {
  let emitted = 0;
  return templates.map((template) => {
    const literal = JSON.stringify(template).length;
    const found = candidates.get(template);
    const cost = found === undefined ? literal : minifiedLength(found.ref);
    const far = found !== undefined && found.distance + emitted >= GZIP_WINDOW;
    const ref = cost < literal && (far || cost <= 2) ? found?.ref : undefined;
    emitted += (ref === undefined ? literal : cost) + template.length;
    return ref;
  });
}
