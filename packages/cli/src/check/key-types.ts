/**
 * Keys built from variables, resolved by their TypeScript types. The scanner leaves each key
 * argument that is not static as a {@link TypedKeyRequest}; here the project's own TypeScript says
 * which strings its expressions can be. A finite set gives one reference per key; what stays
 * unknown falls back to the key's static lead (a dynamic prefix), its pattern, or `dynamic-key`.
 *
 * TypeScript is loaded from the project: the compiler API of TypeScript 5 and 6 (`createProgram`),
 * or the native compiler's API of TypeScript 7 (`typescript/unstable/async`). A check starts it
 * early ({@link prepareKeyTypes}), so the compiler opens the projects while the files are scanned,
 * and waits for it only to resolve the keys.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { joinPrefix } from "./scanner.js";
import type {
  DynamicKeyFinding,
  ExtractedKeyRef,
  FileScanResult,
  TypedKeyRequest,
} from "./scanner.js";

/** Stands for text a type does not bound (`string`, `number`), inside a key shape. */
const WILD = "\uE000";
/** Marks `undefined`, `null`, `true` and `false`: text in a template, no key on their own. */
const NON_KEY = "\uE001";
/** Most keys one argument may resolve to; a larger type is every key, which says nothing. */
const MAX_KEYS = 1000;
const MAX_DEPTH = 8;

type Range = readonly [start: number, end: number];

/** An expression whose type is read: `whole` when it is the entire key argument (or a branch). */
interface TypeQuery {
  readonly range: Range;
  readonly whole: boolean;
}

/** Reads the strings expressions can be: per query, key shapes, or `undefined` when unbounded. */
interface KeyTypeReader {
  /**
   * The shapes of each file's queries. `catalogs` are the project's catalog files, as the
   * compilers name them: the keys of their words are every key, never a list.
   */
  shapes(
    files: ReadonlyMap<string, readonly TypeQuery[]>,
    catalogs: ReadonlySet<string>,
  ): Promise<Map<string, (readonly string[] | undefined)[]>>;
}

/** What a reader reads: each file's queries, and the project's catalog files. */
interface ReadRequest {
  readonly files: ReadonlyMap<string, readonly TypeQuery[]>;
  readonly catalogs: ReadonlySet<string>;
}

/** A value, or a promise of it: the native compiler answers asynchronously. */
type Awaitable<TValue> = TValue | Promise<TValue>;

/** How a compiler API describes a type, as far as keys need. */
interface TypeAdapter<TType> {
  /** Members of a union. */
  members(type: TType): Awaitable<readonly TType[] | undefined>;
  /** The text of a string or number literal type. */
  literal(type: TType): string | undefined;
  /** `"undefined"`, `"null"`, `"true"` or `"false"` for those types. */
  nonKey(type: TType): string | undefined;
  /** `string`, `number`, `bigint` and string mappings: text with no bound. */
  wide(type: TType): boolean;
  /** The texts and types of a template literal type. */
  template(
    type: TType,
  ): Awaitable<{ texts: readonly string[]; types: readonly TType[] } | undefined>;
  /** The constraint of a type parameter, indexed access or other deferred type. */
  constraint(type: TType): Awaitable<TType | undefined>;
  /** `any` and `unknown`: a parameter of one says nothing about keys. */
  open(type: TType): boolean;
}

/** How {@link coversParameter} reads the key argument beyond its type. */
interface ArgumentCheck<TType> {
  readonly assignable: (source: TType, target: TType) => Awaitable<boolean>;
  /** The type its variable is declared with, before narrowing; `undefined` for no variable. */
  readonly declared: () => Awaitable<TType | undefined>;
  /** Whether the code lists its keys (see {@link listsKeys}). */
  readonly listed: () => Promise<boolean>;
}

/**
 * Whether a variable of `declared` type was narrowed to `type` by a check (`t.has(key)`): its
 * declared type is a finite set of strings that holds some `type` does not.
 */
async function narrowedFrom<TType>(
  adapter: TypeAdapter<TType>,
  declared: TType,
  type: TType,
): Promise<boolean> {
  const [before, after] = await Promise.all([shapesOf(adapter, declared), shapesOf(adapter, type)]);
  if (before === undefined || after === undefined) return false;
  // `""` is not a key: a truthiness check (`if (key)`) drops it without naming the keys.
  const keys = before.filter((shape) => shape !== "" && !shape.startsWith(NON_KEY));
  if (keys.some((shape) => shape.includes(WILD))) return false;
  const kept = new Set(after);
  return keys.some((shape) => !kept.has(shape));
}

/**
 * Whether an argument of `type` stands for every key its parameter (`parameter`) takes: a helper
 * that passes its own `key: MessageKey` on reads no key in particular, so it stays a dynamic key.
 * A union the code lists (a const array's items, literals), or a finite one a check narrowed to
 * the keys that exist (`t.has(key)`), names each key: it is read even when it holds them all.
 */
async function coversParameter<TType>(
  adapter: TypeAdapter<TType>,
  parameter: TType,
  type: TType,
  check: ArgumentCheck<TType>,
): Promise<boolean> {
  const bound = (await adapter.constraint(parameter)) ?? parameter;
  if (adapter.wide(bound) || adapter.open(bound)) return false;
  // `<K extends MessageKey>(key: K) => t(key)`: what `K` can be is its constraint.
  if (!(await check.assignable(bound, (await adapter.constraint(type)) ?? type))) return false;
  // A declaration the compiler cannot give leaves the argument as it was: no key in particular.
  const declared = await Promise.resolve()
    .then(() => check.declared())
    .catch(() => undefined);
  if (declared !== undefined && (await narrowedFrom(adapter, declared, type))) return false;
  return !(await check.listed().catch(() => false));
}

/** Every string of `texts` and `holes` interleaved; `undefined` past {@link MAX_KEYS}. */
function product(
  texts: readonly string[],
  holes: readonly (readonly string[])[],
): string[] | undefined {
  let out = [texts[0] ?? ""];
  for (const [index, shapes] of holes.entries()) {
    if (out.length * shapes.length > MAX_KEYS) return undefined;
    const text = texts[index + 1] ?? "";
    out = out.flatMap((lead) => shapes.map((shape) => lead + shape + text));
  }
  return out;
}

/** The key shapes of a union's `members`; `undefined` past {@link MAX_KEYS}. */
async function unionShapes<TType>(
  adapter: TypeAdapter<TType>,
  members: readonly TType[],
  depth: number,
): Promise<string[] | undefined> {
  // Each member gives one shape at least.
  if (members.length > MAX_KEYS) return undefined;
  const out: string[] = [];
  // The members are read at once: the native compiler answers them together.
  for (const shapes of await Promise.all(
    members.map((member) => shapesOf(adapter, member, depth + 1)),
  )) {
    if (shapes === undefined || out.length + shapes.length > MAX_KEYS) return undefined;
    out.push(...shapes);
  }
  return out;
}

/** The key shapes of `type`; `undefined` when it is no string type or too large a one. */
async function shapesOf<TType>(
  adapter: TypeAdapter<TType>,
  type: TType,
  depth = 0,
): Promise<string[] | undefined> {
  if (depth > MAX_DEPTH) return undefined;
  const members = await adapter.members(type);
  if (members !== undefined) return unionShapes(adapter, members, depth);
  const literal = adapter.literal(type);
  if (literal !== undefined) return [literal];
  const nonKey = adapter.nonKey(type);
  if (nonKey !== undefined) return [NON_KEY + nonKey];
  if (adapter.wide(type)) return [WILD];
  const template = await adapter.template(type);
  if (template !== undefined) {
    const holes: string[][] = [];
    for (const shapes of await Promise.all(
      template.types.map((inner) => shapesOf(adapter, inner, depth + 1)),
    )) {
      if (shapes === undefined) return undefined;
      holes.push(shapes.map((shape) => shape.replaceAll(NON_KEY, "")));
    }
    return product(template.texts, holes);
  }
  const constraint = await adapter.constraint(type);
  return constraint === undefined || constraint === type
    ? undefined
    : shapesOf(adapter, constraint, depth + 1);
}

/** The parts of a compiler's syntax tree read here; both APIs have them. */
interface AstNode {
  readonly pos: number;
  readonly end: number;
  readonly parent?: AstNode | undefined;
  getStart(sourceFile?: AstNode): number;
  forEachChild(visit: (node: AstNode) => void): void;
}

/** The node spanning each range exactly (the outermost one). */
function nodesAt(sourceFile: AstNode, ranges: readonly Range[]): (AstNode | undefined)[] {
  const found = Array.from<AstNode | undefined>({ length: ranges.length });
  const byEnd = new Map<number, number[]>();
  let first = Infinity;
  let last = 0;
  for (const [index, [start, end]] of ranges.entries()) {
    byEnd.set(end, [...(byEnd.get(end) ?? []), index]);
    first = Math.min(first, start);
    last = Math.max(last, end);
  }
  const visit = (node: AstNode): void => {
    if (node.end < first || node.pos > last) return;
    const indexes = byEnd.get(node.end);
    if (indexes !== undefined) {
      const start = node.getStart(sourceFile);
      for (const index of indexes) {
        if (found[index] === undefined && ranges[index]?.[0] === start) found[index] = node;
      }
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return found;
}

type Loose = Record<string, unknown>;
const field = (node: unknown, name: string): unknown =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- any object, read by field name
  typeof node === "object" && node !== null ? (node as Loose)[name] : undefined;

const WRAPPING_FIELDS = ["expression", "whenTrue", "whenFalse", "left", "right"];
const wraps = (parent: AstNode, child: AstNode): boolean =>
  WRAPPING_FIELDS.some((name) => field(parent, name) === child);

/**
 * The first argument of a call that `node` is, or is in through parentheses, casts, `?:`, `||`
 * and `??`; `undefined` when it is something else.
 */
function firstArgument(node: AstNode): AstNode | undefined {
  let top = node;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    const parent = top.parent;
    if (parent === undefined) return undefined;
    const args = field(parent, "arguments");
    if (Array.isArray(args)) return args[0] === top ? top : undefined;
    if (!wraps(parent, top)) return undefined;
    top = parent;
  }
  return undefined;
}

/** Finds what a name in the code declares, for {@link listsKeys}; both APIs can. */
interface DeclarationReader {
  /** The declaration of what `name` (an identifier, or a property's name) is, through imports. */
  declaration(name: AstNode): Awaitable<AstNode | undefined>;
  /** The declaration of the property `name` of what a binding `pattern` destructures. */
  property(pattern: AstNode, name: string): Awaitable<AstNode | undefined>;
  /** Whether `node`'s type is one literal (`"home"`): a value written in the code. */
  literal(node: AstNode): Awaitable<boolean>;
  /** Whether `node` is written in one of the project's catalog files. */
  inCatalog(node: AstNode): boolean;
}

const isNode = (value: unknown): value is AstNode =>
  typeof value === "object" && value !== null && "pos" in value && "end" in value;
const nodeList = (value: unknown): AstNode[] =>
  typeof value === "object" && value !== null && "length" in value
    ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a node array, of either API
      Array.from(value as ArrayLike<unknown>).filter((item) => isNode(item))
    : [];
const nameText = (node: unknown): string | undefined => {
  const text = field(node, "escapedText") ?? field(node, "text");
  return typeof text === "string" ? text : undefined;
};

async function everyNode(
  items: readonly AstNode[],
  test: (node: AstNode) => Awaitable<boolean>,
): Promise<boolean> {
  if (items.length === 0) return false;
  return (await Promise.all(items.map((node) => Promise.resolve(test(node))))).every(Boolean);
}

/** The file a node is written in, as its compiler names it. */
function fileNameOf(node: AstNode): string | undefined {
  let top: AstNode = node;
  for (let depth = 0; depth < 1000 && top.parent !== undefined; depth++) top = top.parent;
  const name = field(top, "fileName");
  return typeof name === "string" ? name : undefined;
}

/** `node` without parentheses, `!`, casts and `satisfies`. */
function unwrapped(node: unknown): unknown {
  let current = node;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    const inner = field(current, "expression");
    if (!isNode(inner) || field(current, "arguments") !== undefined) return current;
    if (
      field(current, "name") !== undefined ||
      field(current, "argumentExpression") !== undefined
    ) {
      return current;
    }
    current = inner;
  }
  return current;
}

/**
 * Whether a declaration holds a catalog's words: it is written in a catalog file, or it is
 * `defineMessages({ ... })` (a namespace's default export, through its import). The keys of
 * `typeof` such words are every key of the catalog: they list none in particular.
 */
function holdsWords(reader: DeclarationReader, declaration: AstNode): boolean {
  if (reader.inCatalog(declaration)) return true;
  const value = unwrapped(field(declaration, "initializer") ?? field(declaration, "expression"));
  const callee = field(value, "expression");
  if (field(value, "arguments") === undefined || !isNode(callee)) return false;
  return nameText(field(callee, "name") ?? callee) === "defineMessages";
}

/**
 * Whether a type written in the code lists its strings: literals, templates and unions of them,
 * a const's own (`(typeof KEYS)[number]`, `keyof typeof NAV`), or an alias of one. A type a
 * generic computes (`LeafPaths<Catalog>`), a type parameter, `string`, the keys of a catalog's
 * words (`keyof typeof words`) or one not read here lists none.
 */
async function listsType(reader: DeclarationReader, node: unknown, depth = 0): Promise<boolean> {
  if (!isNode(node) || depth > MAX_DEPTH) return false;
  const spans = field(node, "templateSpans");
  if (spans !== undefined) {
    return everyNode(nodeList(spans), (span) => listsType(reader, field(span, "type"), depth + 1));
  }
  const members = field(node, "types");
  if (members !== undefined) {
    return everyNode(nodeList(members), (member) => listsType(reader, member, depth + 1));
  }
  if (field(node, "literal") !== undefined) return true;
  const queried = field(node, "exprName");
  if (isNode(queried)) {
    const right = field(queried, "right");
    const declaration = await reader.declaration(isNode(right) ? right : queried);
    return declaration !== undefined && !holdsWords(reader, declaration);
  }
  const object = field(node, "objectType");
  if (object !== undefined) return listsType(reader, object, depth + 1);
  const typeName = field(node, "typeName");
  if (isNode(typeName)) return listsNamed(reader, node, typeName, depth);
  // Parentheses, `keyof`, `readonly`.
  return listsType(reader, field(node, "type"), depth + 1);
}

/** {@link listsType} of a type reference: an alias the code lists, or `as const`. */
async function listsNamed(
  reader: DeclarationReader,
  node: AstNode,
  typeName: AstNode,
  depth: number,
): Promise<boolean> {
  if (nodeList(field(node, "typeArguments")).length > 0) return false;
  const right = field(typeName, "right");
  const declaration = await reader.declaration(isNode(right) ? right : typeName);
  // `as const` names no declaration.
  if (declaration === undefined) return nameText(typeName) === "const";
  return field(declaration, "members") === undefined
    ? listsType(reader, field(declaration, "type"), depth + 1)
    : false;
}

/** The element types a written type holds: `K[]`, `readonly K[]`, `Array<K>`, `Record<_, K>`, a tuple. */
function elementTypes(node: unknown, depth = 0): unknown[] | undefined {
  if (!isNode(node) || depth > MAX_DEPTH) return undefined;
  const element = field(node, "elementType");
  if (element !== undefined) return [element];
  const elements = field(node, "elements");
  if (elements !== undefined) return nodeList(elements).map((item) => field(item, "type") ?? item);
  const typeName = field(node, "typeName");
  if (isNode(typeName)) {
    const args = nodeList(field(node, "typeArguments"));
    const named = nameText(typeName);
    if ((named === "Array" || named === "ReadonlyArray") && args.length === 1) return args;
    return named === "Record" && args.length === 2 ? args.slice(1) : undefined;
  }
  return elementTypes(field(node, "type"), depth + 1);
}

/** The declaration of an identifier or of a property access's property. */
function declarationOfName(
  reader: DeclarationReader,
  node: AstNode,
): Awaitable<AstNode | undefined> {
  const name = field(node, "name");
  return reader.declaration(isNode(field(node, "expression")) && isNode(name) ? name : node);
}

/** Whether a written type's elements are all types the code lists. */
function listsElements(reader: DeclarationReader, type: unknown): Promise<boolean> {
  const items = (elementTypes(type) ?? []).filter((item) => isNode(item));
  return everyNode(items, (item) => listsType(reader, item));
}

/**
 * Whether the items of `object` (`KEYS[0]`, `MAP[status]`, what `KEYS.map` passes) have a type the
 * code lists: by the element type it is declared or cast with, or the items of the literal it is.
 */
async function listsElement(
  reader: DeclarationReader,
  object: unknown,
  depth: number,
): Promise<boolean> {
  if (!isNode(object) || depth > MAX_DEPTH) return false;
  const inner = field(object, "expression");
  const cast = field(object, "type");
  if (isNode(inner) && isNode(cast)) {
    // `[...] as const` keeps the literal's items; another cast gives its element type.
    return nameText(field(cast, "typeName")) === "const"
      ? listsElement(reader, inner, depth + 1)
      : listsElements(reader, cast);
  }
  const elements = field(object, "elements") ?? field(object, "properties");
  if (elements !== undefined) {
    return everyNode(nodeList(elements), (item) =>
      listsKeys(reader, field(item, "initializer") ?? item, depth + 1),
    );
  }
  if (field(object, "arguments") !== undefined) return false;
  // Parentheses and `!`.
  if (isNode(inner) && !isNode(field(object, "name")))
    return listsElement(reader, inner, depth + 1);
  const declaration = await declarationOfName(reader, object);
  if (declaration === undefined) return false;
  const declared = field(declaration, "type");
  if (isNode(declared)) return listsElements(reader, declared);
  return listsElement(reader, field(declaration, "initializer"), depth + 1);
}

/** The return type a callee is declared with: `(): K`, `pick: () => K`, `get(): K`. */
function returnTypeOf(declaration: AstNode): unknown {
  if (field(declaration, "parameters") !== undefined) return field(declaration, "type");
  const own = field(declaration, "type");
  if (isNode(own)) return field(own, "parameters") === undefined ? undefined : field(own, "type");
  const value = field(declaration, "initializer");
  return field(value, "parameters") === undefined ? undefined : field(value, "type");
}

/**
 * Whether the key expression `node` has a type the code lists (see {@link listsType}): by its
 * cast, the type its variable, parameter or property is declared with, the return type of the
 * function it calls, or the element type of what it indexes. A literal is the code's own. What
 * cannot be read lists nothing: its key stays dynamic.
 */
async function listsKeys(reader: DeclarationReader, node: unknown, depth = 0): Promise<boolean> {
  if (!isNode(node) || depth > MAX_DEPTH) return false;
  const expression = field(node, "expression");
  const cast = field(node, "type");
  if (isNode(expression) && isNode(cast)) return listsType(reader, cast);
  const spans = field(node, "templateSpans");
  if (spans !== undefined) {
    return everyNode(nodeList(spans), (span) =>
      listsKeys(reader, field(span, "expression"), depth + 1),
    );
  }
  const whenTrue = field(node, "whenTrue");
  if (whenTrue !== undefined) {
    const branches = [whenTrue, field(node, "whenFalse")].filter((branch) => isNode(branch));
    return everyNode(branches, (branch) => listsKeys(reader, branch, depth + 1));
  }
  if (isNode(expression)) return listsOperand(reader, node, expression, depth);
  const declaration = await declarationOfName(reader, node);
  if (declaration === undefined) return reader.literal(node);
  return listsDeclared(reader, declaration, depth);
}

/** {@link listsKeys} of a call, an element access, a property access, parentheses or `!`. */
async function listsOperand(
  reader: DeclarationReader,
  node: AstNode,
  expression: AstNode,
  depth: number,
): Promise<boolean> {
  if (field(node, "arguments") !== undefined) {
    const callee = await declarationOfName(reader, expression);
    return callee !== undefined && listsType(reader, returnTypeOf(callee));
  }
  if (field(node, "argumentExpression") !== undefined) {
    return listsElement(reader, expression, depth + 1);
  }
  // Parentheses and `!`.
  if (!isNode(field(node, "name"))) return listsKeys(reader, expression, depth + 1);
  const declaration = await declarationOfName(reader, node);
  return declaration !== undefined && listsDeclared(reader, declaration, depth);
}

/**
 * The array whose items a callback's parameter takes: `KEYS` for the `key` of
 * `KEYS.map((key) => t(key))` (and `forEach`, `filter`, `flatMap`, `some`, `every`, `find`).
 */
const ITEM_CALLBACKS: ReadonlySet<string> = new Set([
  "map",
  "forEach",
  "filter",
  "flatMap",
  "some",
  "every",
  "find",
]);
function itemsPassedTo(parameter: AstNode): AstNode | undefined {
  const callback = parameter.parent;
  if (callback === undefined || nodeList(field(callback, "parameters"))[0] !== parameter) {
    return undefined;
  }
  const call = callback.parent;
  if (call === undefined || nodeList(field(call, "arguments"))[0] !== callback) return undefined;
  const callee = field(call, "expression");
  const items = field(callee, "expression");
  const method = nameText(field(callee, "name"));
  return isNode(items) && method !== undefined && ITEM_CALLBACKS.has(method) ? items : undefined;
}

/** Whether a variable, parameter or property is declared with a type the code lists. */
async function listsDeclared(
  reader: DeclarationReader,
  declaration: AstNode,
  depth: number,
): Promise<boolean> {
  const declared = field(declaration, "type");
  if (isNode(declared)) return listsType(reader, declared);
  const pattern = declaration.parent;
  if (isNode(pattern) && field(pattern, "elements") !== undefined) {
    // `{ labelKey }: Props`: the type of the property it takes.
    const key = nameText(field(declaration, "propertyName") ?? field(declaration, "name"));
    const property = key === undefined ? undefined : await reader.property(pattern, key);
    const type = field(property, "type");
    return isNode(type) && listsType(reader, type);
  }
  const items = itemsPassedTo(declaration);
  if (items !== undefined) return listsElement(reader, items, depth + 1);
  return listsKeys(reader, field(declaration, "initializer"), depth + 1);
}

// ── TypeScript 5 and 6: the compiler API ────────────────────────────────────

interface ClassicType {
  readonly flags: number;
  readonly value?: unknown;
  readonly intrinsicName?: string;
  readonly types?: readonly ClassicType[];
  readonly texts?: readonly string[];
}

interface ClassicSignature {
  /** The signature this one instantiates: the generic one, before a call's inference. */
  readonly target?: ClassicSignature;
  getParameters(): readonly unknown[];
}

interface ClassicSymbol {
  readonly flags: number;
  readonly valueDeclaration?: AstNode;
  readonly declarations?: readonly AstNode[];
}

interface ClassicChecker {
  getTypeAtLocation(node: AstNode): ClassicType;
  getSymbolAtLocation(node: AstNode): ClassicSymbol | undefined;
  getAliasedSymbol(symbol: ClassicSymbol): ClassicSymbol;
  getPropertyOfType(type: ClassicType, name: string): ClassicSymbol | undefined;
  getBaseConstraintOfType(type: ClassicType): ClassicType | undefined;
  getResolvedSignature(node: AstNode): ClassicSignature | undefined;
  getTypeOfSymbolAtLocation(symbol: unknown, node: AstNode): ClassicType;
  isTypeAssignableTo?(source: ClassicType, target: ClassicType): boolean;
}

interface ClassicConfig {
  readonly options: Loose;
  readonly fileNames: readonly string[];
  readonly projectReferences?: readonly { readonly path: string }[] | undefined;
}

interface ClassicTs {
  readonly sys: Loose;
  readonly TypeFlags: Record<string, number>;
  readonly SymbolFlags: Record<string, number>;
  getParsedCommandLineOfConfigFile(
    file: string,
    options: Loose,
    host: Loose,
  ): ClassicConfig | undefined;
  resolveProjectReferencePath(reference: { readonly path: string }): string;
  createCompilerHost(options: Loose): ClassicHost;
  createProgram(options: {
    rootNames: readonly string[];
    options: Loose;
    host: ClassicHost;
    oldProgram: ClassicProgram | undefined;
    projectReferences: readonly { readonly path: string }[] | undefined;
  }): ClassicProgram;
}

interface ClassicProgram {
  getTypeChecker(): ClassicChecker;
  getSourceFile(file: string): AstNode | undefined;
}

interface ClassicHost {
  getSourceFile(file: string, languageVersionOrOptions: unknown, ...rest: unknown[]): unknown;
  readFile(file: string): string | undefined;
}

/**
 * What the programs of one run share: parsed files (the lib and `@types` declarations, and the
 * files the packages of a workspace have in common, are parsed once) and the last program, which
 * the next one reuses what it can of.
 */
interface ClassicShared {
  readonly sourceFiles: Map<string, unknown>;
  program?: ClassicProgram | undefined;
}

/** The options a parsed file depends on: programs that agree on them share it. */
const PARSE_OPTIONS = ["target", "module", "moduleDetection", "jsx", "moduleResolution"];

/** A compiler host that parses each file once per run, for programs with the same parse options. */
function sharedHost(ts: ClassicTs, options: Loose, shared: ClassicShared): ClassicHost {
  const host = ts.createCompilerHost(options);
  const parse = host.getSourceFile.bind(host);
  const variant = JSON.stringify(PARSE_OPTIONS.map((name) => options[name]));
  host.getSourceFile = (file, languageVersionOrOptions, ...rest) => {
    const key = `${file}\n${variant}\n${JSON.stringify(languageVersionOrOptions)}`;
    let sourceFile = shared.sourceFiles.get(key);
    if (sourceFile === undefined) {
      sourceFile = parse(file, languageVersionOrOptions, ...rest);
      if (sourceFile !== undefined) shared.sourceFiles.set(key, sourceFile);
    }
    return sourceFile;
  };
  return host;
}

/** A file that adds to other modules or to the global scope, whoever imports it. */
const AMBIENT_RE = /\bdeclare\s+(?:module|global)\b/u;

function classicAdapter(ts: ClassicTs, checker: ClassicChecker): TypeAdapter<ClassicType> {
  const flag = (name: string): number => ts.TypeFlags[name] ?? 0;
  const literal = flag("StringLiteral") | flag("NumberLiteral");
  const wide = flag("String") | flag("Number") | flag("BigInt") | flag("StringMapping");
  const nothing = flag("Undefined") | flag("Void");
  const deferred =
    flag("TypeParameter") |
    flag("IndexedAccess") |
    flag("Index") |
    flag("Conditional") |
    flag("Substitution");
  return {
    members: (type) => ((type.flags & flag("Union")) === 0 ? undefined : type.types),
    literal: (type) => ((type.flags & literal) === 0 ? undefined : String(type.value)),
    nonKey(type) {
      if ((type.flags & nothing) !== 0) return "undefined";
      if ((type.flags & flag("Null")) !== 0) return "null";
      return (type.flags & flag("BooleanLiteral")) === 0 ? undefined : type.intrinsicName;
    },
    wide: (type) => (type.flags & wide) !== 0,
    template: (type) =>
      (type.flags & flag("TemplateLiteral")) === 0 ||
      type.texts === undefined ||
      type.types === undefined
        ? undefined
        : { texts: type.texts, types: type.types },
    constraint: (type) =>
      (type.flags & deferred) === 0 ? undefined : checker.getBaseConstraintOfType(type),
    open: (type) => (type.flags & (flag("Any") | flag("Unknown"))) !== 0,
  };
}

const DECLARATION_FILE_RE = /\.d\.[cm]?ts$/u;

/** The shapes of the queries of each of `names`, read in `program`. */
async function readProgram(
  ts: ClassicTs,
  program: ClassicProgram,
  names: readonly string[],
  { files, catalogs }: ReadRequest,
): Promise<[string, (readonly string[] | undefined)[]][]> {
  const checker = program.getTypeChecker();
  const adapter = classicAdapter(ts, checker);
  const alias = ts.SymbolFlags["Alias"] ?? 0;
  const declarationOf = (symbol: ClassicSymbol | undefined): AstNode | undefined => {
    const target =
      symbol !== undefined && (symbol.flags & alias) !== 0
        ? checker.getAliasedSymbol(symbol)
        : symbol;
    return target?.valueDeclaration ?? target?.declarations?.[0];
  };
  const reader: DeclarationReader = {
    declaration: (name) => declarationOf(checker.getSymbolAtLocation(name)),
    property: (pattern, name) =>
      declarationOf(checker.getPropertyOfType(checker.getTypeAtLocation(pattern), name)),
    literal: (node) => adapter.literal(checker.getTypeAtLocation(node)) !== undefined,
    inCatalog: (node) => catalogs.has(fileNameOf(node) ?? ""),
  };
  const takesAll = (node: AstNode, type: ClassicType): Promise<boolean> => {
    const argument = firstArgument(node);
    const call = argument?.parent;
    if (call === undefined || checker.isTypeAssignableTo === undefined) {
      return Promise.resolve(false);
    }
    // The parameter before the call's inference: `<TPath extends Keys>(key: TPath)` infers
    // `TPath` as the argument's own type, which says nothing about the keys `t` takes.
    const resolved = checker.getResolvedSignature(call);
    const parameter = (resolved?.target ?? resolved)?.getParameters()[0];
    if (parameter === undefined) return Promise.resolve(false);
    const declared = checker.getTypeOfSymbolAtLocation(parameter, call);
    return coversParameter(adapter, declared, type, {
      assignable: (bound, target) => checker.isTypeAssignableTo?.(bound, target) === true,
      declared() {
        const name = field(declarationOf(checker.getSymbolAtLocation(node)), "name");
        return isNode(name) ? checker.getTypeAtLocation(name) : undefined;
      },
      listed: () => listsKeys(reader, node),
    });
  };
  const nodeShapes = async (node: AstNode, whole: boolean): Promise<string[] | undefined> => {
    const type = checker.getTypeAtLocation(node);
    const found = await shapesOf(adapter, type);
    if (found === undefined || !whole) return found;
    return (await takesAll(node, type)) ? undefined : found;
  };
  const out: [string, (readonly string[] | undefined)[]][] = [];
  for (const name of names) {
    const queries = files.get(name) ?? [];
    const sourceFile = program.getSourceFile(name);
    if (sourceFile === undefined) continue;
    const nodes = nodesAt(
      sourceFile,
      queries.map((query) => query.range),
    );
    const shapes: (readonly string[] | undefined)[] = [];
    for (const [index, node] of nodes.entries()) {
      const whole = queries[index]?.whole === true;
      // oxlint-disable-next-line eslint/no-await-in-loop -- in process: each answer is at hand
      shapes.push(node === undefined ? undefined : await nodeShapes(node, whole));
    }
    out.push([name, shapes]);
  }
  return out;
}

/** A reader on the compiler API: one program per tsconfig, of the files asked for. */
function classicReader(ts: ClassicTs, configFile: string, shared: ClassicShared): KeyTypeReader {
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined };
  const parse = (file: string): ClassicConfig | undefined => {
    try {
      return ts.getParsedCommandLineOfConfigFile(file, {}, host);
    } catch {
      return undefined;
    }
  };
  const root = parse(configFile);
  // A solution tsconfig lists its projects in `references`: a file belongs to the one with it.
  let referenced: ClassicConfig[] | undefined;
  const configOf = (file: string): ClassicConfig | undefined => {
    if (root === undefined || root.fileNames.includes(file)) return root;
    referenced ??= (root.projectReferences ?? []).flatMap((reference) => {
      const config = parse(ts.resolveProjectReferencePath(reference));
      return config === undefined ? [] : [config];
    });
    return referenced.find((config) => config.fileNames.includes(file)) ?? root;
  };
  // Declaration files, and files that declare modules or globals: they type what imports nothing.
  const ambient = new Map<ClassicConfig, string[]>();
  const ambientOf = (
    config: ClassicConfig,
    read: (file: string) => string | undefined,
  ): string[] => {
    let files = ambient.get(config);
    if (files === undefined) {
      files = config.fileNames.filter(
        (name) => DECLARATION_FILE_RE.test(name) || AMBIENT_RE.test(read(name) ?? ""),
      );
      ambient.set(config, files);
    }
    return files;
  };
  return {
    async shapes(files, catalogs) {
      if (root === undefined) throw new Error(`${configFile} could not be read as a tsconfig`);
      const out = new Map<string, (readonly string[] | undefined)[]>();
      const groups = new Map<ClassicConfig, string[]>();
      for (const file of files.keys()) {
        const config = configOf(file);
        if (config !== undefined) groups.set(config, [...(groups.get(config) ?? []), file]);
      }
      for (const [config, names] of groups) {
        const options = { ...config.options, noEmit: true, allowJs: true, skipLibCheck: true };
        const programHost = sharedHost(ts, options, shared);
        const read = (file: string): string | undefined => programHost.readFile(file);
        // Only the files with such keys (and what they import), plus the ambient declarations.
        const program = ts.createProgram({
          rootNames: [...new Set([...names, ...ambientOf(config, read)])],
          options,
          host: programHost,
          oldProgram: shared.program,
          projectReferences: config.projectReferences,
        });
        shared.program = program;
        // oxlint-disable-next-line eslint/no-await-in-loop -- one program at a time, each reusing the last
        for (const [name, shapes] of await readProgram(ts, program, names, { files, catalogs })) {
          out.set(name, shapes);
        }
      }
      return out;
    },
  };
}

// ── TypeScript 7: the native compiler's API ─────────────────────────────────

interface NativeType {
  readonly flags: number;
  readonly value?: unknown;
  readonly texts?: readonly string[];
  getTypes(): Promise<readonly NativeType[] | undefined>;
}

interface NativeSignature {
  getTarget(): Promise<NativeSignature | undefined>;
  getParameters(): Promise<readonly unknown[]>;
}

interface NativeSymbol {
  readonly flags: number;
  readonly valueDeclaration: NativeNodeHandle | undefined;
  readonly declarations: readonly NativeNodeHandle[];
}

interface NativeNodeHandle {
  resolve(): Promise<AstNode | undefined>;
}

interface NativeChecker {
  getTypeAtLocation(nodes: readonly AstNode[]): Promise<(NativeType | undefined)[]>;
  getSymbolAtLocation(node: AstNode): Promise<NativeSymbol | undefined>;
  getAliasedSymbol(symbol: NativeSymbol): Promise<NativeSymbol>;
  getPropertyOfType(type: NativeType, name: string): Promise<NativeSymbol | undefined>;
  getBaseConstraintOfType(type: NativeType): Promise<NativeType | undefined>;
  getResolvedSignature(node: AstNode): Promise<NativeSignature | undefined>;
  getTypeOfSymbol(symbol: unknown): Promise<NativeType | undefined>;
  isTypeAssignableTo(source: NativeType, target: NativeType): Promise<boolean>;
}

interface NativeProject {
  readonly checker: NativeChecker;
  readonly program: { getSourceFile(file: string): Promise<AstNode | undefined> };
}

interface NativeSnapshot {
  getProject(configFile: string): NativeProject | undefined;
}

interface NativeApi {
  updateSnapshot(params: { openProjects: string[] }): Promise<NativeSnapshot>;
  close(): Promise<void>;
}

interface NativeModule {
  readonly API: new (options: { cwd: string }) => NativeApi;
  readonly TypeFlags: Record<string, number>;
  readonly SymbolFlags: Record<string, number>;
}

/** The native compiler of one run: a process, which opens the projects asked for. */
interface NativeCompiler {
  readonly mod: NativeModule;
  readonly api: NativeApi;
  /** The last snapshot asked for: the next one is asked for once it is open. */
  last: Promise<unknown>;
  /** Snapshots asked for and not yet open. */
  opening: number;
  /** The run is done: nothing is asked for any more. */
  closed: boolean;
  /** Reads under way: the compiler is stopped once they are done. */
  readonly reads: Set<Promise<unknown>>;
  /** Rejects once the compiler's process has exited, stopped by the run or not. */
  readonly died: Promise<never>;
  /** Make every later write to the process a no-op. */
  readonly mute: () => void;
}

/** `pending`, or the reason the compiler's process exited first: its answers would never come. */
const unlessDied = <TValue>(compiler: NativeCompiler, pending: Promise<TValue>): Promise<TValue> =>
  Promise.race([pending, compiler.died]);

function nativeAdapter(mod: NativeModule, checker: NativeChecker): TypeAdapter<NativeType> {
  const flag = (name: string): number => mod.TypeFlags[name] ?? 0;
  const literal = flag("StringLiteral") | flag("NumberLiteral");
  const wide = flag("String") | flag("Number") | flag("BigInt") | flag("StringMapping");
  const nothing = flag("Undefined") | flag("Void");
  const deferred =
    flag("TypeParameter") |
    flag("IndexedAccess") |
    flag("Index") |
    flag("Conditional") |
    flag("Substitution");
  return {
    members: (type) => ((type.flags & flag("Union")) === 0 ? undefined : type.getTypes()),
    literal: (type) => ((type.flags & literal) === 0 ? undefined : String(type.value)),
    nonKey(type) {
      if ((type.flags & nothing) !== 0) return "undefined";
      if ((type.flags & flag("Null")) !== 0) return "null";
      return (type.flags & flag("BooleanLiteral")) === 0 ? undefined : String(type.value);
    },
    wide: (type) => (type.flags & wide) !== 0,
    async template(type) {
      if ((type.flags & flag("TemplateLiteral")) === 0 || type.texts === undefined)
        return undefined;
      const types = await type.getTypes();
      return types === undefined ? undefined : { texts: type.texts, types };
    },
    constraint: (type) =>
      (type.flags & deferred) === 0 ? undefined : checker.getBaseConstraintOfType(type),
    open: (type) => (type.flags & (flag("Any") | flag("Unknown"))) !== 0,
  };
}

const TRAILING_COMMA_RE = /,(?=\s*[\]}])/gu;
/** A JSON string, or a comment: strings are matched first, so `//` and `/*` inside one stay. */
const STRING_OR_COMMENT_RE = /"(?:[^"\\]|\\.)*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu;

/** The tsconfig files `configFile` lists in `references` (a solution tsconfig). */
function referencedConfigs(configFile: string): string[] {
  try {
    const text = readFileSync(configFile, "utf8")
      .replaceAll(STRING_OR_COMMENT_RE, (match) => (match.startsWith('"') ? match : ""))
      .replaceAll(TRAILING_COMMA_RE, "");
    const references = field(JSON.parse(text), "references");
    if (!Array.isArray(references)) return [];
    return references.flatMap((reference) => {
      const target = field(reference, "path");
      if (typeof target !== "string") return [];
      const full = path.resolve(path.dirname(configFile), target);
      return [full.endsWith(".json") ? full : path.join(full, "tsconfig.json")];
    });
  } catch {
    return [];
  }
}

/** The shapes of the queries of `name`, read in `project`; `undefined` when it lacks the file. */
async function readNativeFile(
  mod: NativeModule,
  project: NativeProject,
  name: string,
  { files, catalogs }: ReadRequest,
): Promise<(readonly string[] | undefined)[] | undefined> {
  const queries = files.get(name) ?? [];
  const sourceFile = await project.program.getSourceFile(name);
  if (sourceFile === undefined) return undefined;
  const { checker } = project;
  const adapter = nativeAdapter(mod, checker);
  const alias = mod.SymbolFlags["Alias"] ?? 0;
  const declarationOf = async (symbol: NativeSymbol | undefined): Promise<AstNode | undefined> => {
    const target =
      symbol !== undefined && (symbol.flags & alias) !== 0
        ? await checker.getAliasedSymbol(symbol)
        : symbol;
    return (target?.valueDeclaration ?? target?.declarations[0])?.resolve();
  };
  const reader: DeclarationReader = {
    declaration: async (named) => declarationOf(await checker.getSymbolAtLocation(named)),
    async property(pattern, key) {
      const [type] = await checker.getTypeAtLocation([pattern]);
      return declarationOf(
        type === undefined ? undefined : await checker.getPropertyOfType(type, key),
      );
    },
    async literal(node) {
      const [type] = await checker.getTypeAtLocation([node]);
      return type !== undefined && adapter.literal(type) !== undefined;
    },
    inCatalog: (node) => catalogs.has(fileNameOf(node) ?? ""),
  };
  const nodes = nodesAt(
    sourceFile,
    queries.map((query) => query.range),
  );
  const present = nodes.flatMap((node) => node ?? []);
  const types = present.length === 0 ? [] : await checker.getTypeAtLocation(present);
  const typeOf = new Map(present.map((node, index) => [node, types[index]]));
  const takesAll = async (node: AstNode, type: NativeType): Promise<boolean> => {
    const call = firstArgument(node)?.parent;
    if (call === undefined) return false;
    // The parameter before the call's inference, as in the compiler API's reader.
    const resolved = await checker.getResolvedSignature(call);
    const generic = (await resolved?.getTarget()) ?? resolved;
    const parameter = (await generic?.getParameters())?.[0];
    const declared = parameter === undefined ? undefined : await checker.getTypeOfSymbol(parameter);
    if (declared === undefined) return false;
    return coversParameter(adapter, declared, type, {
      assignable: (bound, target) => checker.isTypeAssignableTo(bound, target),
      async declared() {
        const declaredName = field(await reader.declaration(node), "name");
        return isNode(declaredName)
          ? (await checker.getTypeAtLocation([declaredName]))[0]
          : undefined;
      },
      listed: () => listsKeys(reader, node),
    });
  };
  return Promise.all(
    nodes.map(async (node, index) => {
      const type = node === undefined ? undefined : typeOf.get(node);
      if (node === undefined || type === undefined) return undefined;
      const shapes = await shapesOf(adapter, type);
      if (shapes === undefined || queries[index]?.whole !== true) return shapes;
      return (await takesAll(node, type)) ? undefined : shapes;
    }),
  );
}

/**
 * Open `configFiles`, and the projects they reference, in one snapshot: the compiler opens them
 * side by side, while the check goes on.
 */
function openNative(
  compiler: NativeCompiler,
  configFiles: readonly string[],
): Promise<NativeSnapshot> {
  const openProjects = [
    ...new Set(configFiles.flatMap((file) => [file, ...referencedConfigs(file)])),
  ];
  compiler.opening++;
  const snapshot = compiler.last
    .then(() => {
      // A request sent after the run stopped the compiler would write to a process that is gone.
      if (compiler.closed) throw new Error("The run is done.");
      return unlessDied(compiler, compiler.api.updateSnapshot({ openProjects }));
    })
    .finally(() => {
      compiler.opening--;
    });
  compiler.last = snapshot.catch(() => undefined);
  return snapshot;
}

/** A reader on the native compiler: the project, and the projects it references, in `snapshot`. */
function nativeReader(
  compiler: NativeCompiler,
  snapshot: Promise<NativeSnapshot>,
  configFile: string,
): KeyTypeReader {
  return {
    async shapes(files, catalogs) {
      const opened = await unlessDied(compiler, snapshot);
      if (compiler.closed) throw new Error("The run is done.");
      const projects = [configFile, ...referencedConfigs(configFile)].flatMap(
        (config) => opened.getProject(config) ?? [],
      );
      const out = new Map<string, (readonly string[] | undefined)[]>();
      // The files are read at once: the compiler answers them together.
      const reads = [...files.keys()].map(async (name) => {
        for (const project of projects) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- the first project with the file
          const shapes = await readNativeFile(compiler.mod, project, name, { files, catalogs });
          if (shapes === undefined) continue;
          out.set(name, shapes);
          return;
        }
      });
      // Every read counts until it is done, also after another has failed.
      const reading: Promise<unknown> = Promise.allSettled(reads).then(() =>
        compiler.reads.delete(reading),
      );
      compiler.reads.add(reading);
      await unlessDied(compiler, Promise.all(reads));
      return out;
    },
  };
}

// ── Loading the project's TypeScript ────────────────────────────────────────

/** The `typescript` package the project resolves, else the one next to this CLI. */
function locateTypeScript(root: string): { require: NodeJS.Require; major: number } | undefined {
  for (const from of [path.join(root, "package.json"), import.meta.url]) {
    try {
      const require = createRequire(from);
      const manifest: unknown = JSON.parse(
        readFileSync(require.resolve("typescript/package.json"), "utf8"),
      );
      const version = field(manifest, "version");
      if (typeof version === "string") return { require, major: Number(version.split(".")[0]) };
    } catch {
      // Not installed there.
    }
  }
  return undefined;
}

/**
 * `tsconfig.json`, else `jsconfig.json`, in `root` or the nearest directory above it, up to the
 * repository's root.
 */
function findConfigFile(root: string): string | undefined {
  let dir = root;
  for (;;) {
    for (const name of ["tsconfig.json", "jsconfig.json"]) {
      const file = path.join(dir, name);
      if (existsSync(file)) return file;
    }
    // A tsconfig above the repository is another project's.
    if (existsSync(path.join(dir, ".git"))) return undefined;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** A project's reader, or why there is none: the reason the user is told when it is needed. */
interface OpenedReader {
  readonly reader?: KeyTypeReader | undefined;
  readonly failure?: string | undefined;
}

/**
 * The TypeScript programs of one run, kept so the projects of a workspace that share a tsconfig
 * or a compiler load them once. `close()` it when the run is done: the native compiler is a
 * process.
 */
export interface KeyTypeSession {
  /** @internal The reader of each tsconfig, opened or opening. */
  readonly readers: Map<string, Promise<OpenedReader>>;
  /** @internal The native compiler of each `typescript` package, started or starting. */
  readonly natives: Map<string, Promise<NativeCompiler>>;
  /** @internal What the programs of one compiler module share. */
  readonly classic: Map<unknown, ClassicShared>;
  /** @internal Starts the in-process loading of each tsconfig's reader not yet loading. */
  readonly loads: Map<string, () => void>;
  /** @internal Notices already given. */
  readonly noticed: Set<string>;
  /** Stops the compilers the session started. */
  close(): Promise<void>;
}

/** The compiler's process: the API keeps it in a private field. */
const processOf = (api: NativeApi): unknown => field(field(api, "client"), "process");

const hasExited = (child: unknown): boolean =>
  field(child, "exitCode") !== null || field(child, "signalCode") !== null;

/** Rejects once `child` has exited, saying how; never, for no process. */
function died(child: unknown): Promise<never> {
  const once = field(child, "once");
  const reason = (): Error =>
    new Error(
      `the TypeScript compiler exited (${String(field(child, "signalCode") ?? field(child, "exitCode"))})`,
    );
  if (typeof once !== "function") {
    return new Promise(() => {
      // No process to watch.
    });
  }
  return new Promise((_resolve, reject) => {
    if (hasExited(child)) reject(reason());
    else {
      once.call(child, "exit", () => {
        reject(reason());
      });
    }
  });
}

/**
 * Guard the writes to a compiler's `stdin`. The API writes a request in steps, and fails a write
 * to a process that has gone where nothing can handle it (an unhandled rejection): here a failed
 * write succeeds, so its request waits for an answer, and the process's exit ({@link
 * NativeCompiler.died}) fails it instead. After `mute()`, or once the stream is closed, a write is
 * a no-op.
 */
function guardWrites(stdin: unknown): () => void {
  const write = field(stdin, "write");
  if (typeof stdin !== "object" || stdin === null || typeof write !== "function") {
    return () => undefined;
  }
  let muted = false;
  Reflect.set(stdin, "write", (...args: unknown[]): unknown => {
    const at = args.findLastIndex((arg) => typeof arg === "function");
    const callback = args[at];
    const done = (): void => {
      if (typeof callback === "function") Reflect.apply(callback, undefined, []);
    };
    if (muted || field(stdin, "destroyed") === true || field(stdin, "writableEnded") === true) {
      queueMicrotask(done);
      return true;
    }
    const written: unknown = Reflect.apply(write, stdin, [
      ...args.slice(0, at === -1 ? undefined : at),
      done,
    ]);
    return written;
  });
  // The failed write's error event, too.
  const on = field(stdin, "on");
  if (typeof on === "function") on.call(stdin, "error", () => undefined);
  return () => {
    muted = true;
  };
}

/** Resolves once what was written to `stdin` before now is out, or the stream failed. */
function flushed(stdin: unknown): Promise<void> {
  const end = field(stdin, "end");
  if (typeof end !== "function") return Promise.resolve();
  return new Promise((resolve) => {
    end.call(stdin, () => {
      resolve();
    });
  });
}

/** Stop a native compiler; one still opening a project is stopped at once, not waited for. */
async function stopNative(started: Promise<NativeCompiler>): Promise<void> {
  const compiler = await started.catch(() => undefined);
  if (compiler === undefined) return;
  compiler.closed = true;
  const gone = compiler.died.catch(() => undefined);
  // A read under way is not cut off: it asks a few more questions, each answered at once.
  await Promise.race([Promise.allSettled(compiler.reads), gone]);
  const child = processOf(compiler.api);
  // A process that exited on its own has nothing to stop, and would answer nothing.
  if (hasExited(child)) {
    compiler.mute();
    return;
  }
  // The API stops its process when the process is between requests; a project it is still
  // opening (one no check needed) would hold the run up until it is open.
  const kill = field(child, "kill");
  if (compiler.opening > 0 && typeof kill === "function") {
    compiler.mute();
    await flushed(field(child, "stdin"));
    kill.call(child, "SIGKILL");
    await gone;
    return;
  }
  try {
    await unlessDied(compiler, compiler.api.close());
  } catch {
    // Already gone.
  }
  compiler.mute();
}

/**
 * Start a session for {@link resolveTypedKeys}.
 *
 * @returns A session; nothing is loaded until a project needs a type, or is prepared.
 */
export function createKeyTypeSession(): KeyTypeSession {
  const natives = new Map<string, Promise<NativeCompiler>>();
  const readers = new Map<string, Promise<OpenedReader>>();
  const classic = new Map<unknown, ClassicShared>();
  const loads = new Map<string, () => void>();
  return {
    readers,
    natives,
    classic,
    loads,
    noticed: new Set(),
    async close() {
      const stopping = [...natives.values()].map((compiler) => stopNative(compiler));
      natives.clear();
      readers.clear();
      classic.clear();
      loads.clear();
      await Promise.all(stopping);
    },
  };
}

type Debug = ((message: string) => void) | undefined;

interface Sinks {
  readonly onDebug?: Debug;
  /** A line for the user whatever the verbosity: types that should have been read were not. */
  readonly onNotice?: Debug;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The native compiler of `entry` in `session`, started on first need. */
function nativeCompiler(
  session: KeyTypeSession,
  entry: string,
  cwd: string,
): Promise<NativeCompiler> {
  let compiler = session.natives.get(entry);
  if (compiler === undefined) {
    compiler = (async () => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the native compiler's API, as far as it is read here
      const mod = (await import(pathToFileURL(entry).href)) as NativeModule;
      const api = new mod.API({ cwd });
      // Start the process first, so its exit is seen from the start: a compiler that dies
      // answers nothing, and the run would wait for it forever.
      const client = field(api, "client");
      const connect = field(client, "connect");
      if (typeof connect === "function") await connect.call(client);
      const child = processOf(api);
      const mute = guardWrites(field(child, "stdin"));
      const exit = died(child);
      exit.catch(() => undefined);
      // The compiler is ready once its process answers: a run stopped before then would stop
      // nothing, and leave the process the next request starts running.
      const initialize = field(api, "ensureInitialized");
      await Promise.race([
        typeof initialize === "function"
          ? initialize.call(api)
          : api.updateSnapshot({ openProjects: [] }),
        exit,
      ]);
      return {
        mod,
        api,
        last: Promise.resolve(),
        opening: 0,
        closed: false,
        reads: new Set<Promise<unknown>>(),
        died: exit,
        mute,
      };
    })();
    // A compiler no check needs may fail to start unseen: `openReaders` reports it to the one that does.
    compiler.catch(() => undefined);
    session.natives.set(entry, compiler);
  }
  return compiler;
}

/**
 * The reader of `configFile` on the compiler API. It loads on the main thread, and only once a
 * key built from variables needs it: a project whose keys are all written out never loads
 * TypeScript.
 */
function classicOpen(
  session: KeyTypeSession,
  require: NodeJS.Require,
  configFile: string,
): Promise<OpenedReader> {
  return new Promise((resolve) => {
    let started = false;
    session.loads.set(configFile, () => {
      if (started) return;
      started = true;
      session.loads.delete(configFile);
      try {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the compiler API, as far as it is read here
        const ts = require("typescript") as ClassicTs;
        let shared = session.classic.get(ts);
        if (shared === undefined) {
          shared = { sourceFiles: new Map() };
          session.classic.set(ts, shared);
        }
        resolve({ reader: classicReader(ts, configFile, shared) });
      } catch (error) {
        resolve({ failure: `TypeScript did not load: ${messageOf(error)}` });
      }
    });
  });
}

/**
 * Start the readers of `configFiles` on the native compiler of `entry`. The first opens in a
 * snapshot of its own, so the first project checked waits the least; the others open together
 * in the next, which the compiler does faster than one at a time.
 */
function openNatives(session: KeyTypeSession, entry: string, configFiles: readonly string[]): void {
  const [first, ...rest] = configFiles;
  if (first === undefined) return;
  const compiler = nativeCompiler(session, entry, path.dirname(first));
  for (const group of rest.length === 0 ? [[first]] : [[first], rest]) {
    const snapshot = compiler.then((started) => openNative(started, group));
    // A snapshot no check reads would otherwise reject unhandled.
    snapshot.catch(() => undefined);
    for (const configFile of group) {
      session.readers.set(
        configFile,
        compiler.then(
          (started) => ({ reader: nativeReader(started, snapshot, configFile) }),
          (error: unknown) => ({ failure: `TypeScript did not load: ${messageOf(error)}` }),
        ),
      );
    }
  }
}

/**
 * Start the readers of `projects` that the session has not, each on the compiler its project
 * resolves.
 */
function openReaders(
  session: KeyTypeSession,
  projects: readonly { readonly root: string; readonly configFile: string }[],
  onDebug: Debug,
): void {
  const natives = new Map<string, Set<string>>();
  for (const { root, configFile } of projects) {
    if (session.readers.has(configFile)) continue;
    const found = locateTypeScript(root);
    if (found === undefined) {
      session.readers.set(configFile, Promise.resolve({ failure: "typescript is not installed" }));
      continue;
    }
    if (found.major < 7) {
      onDebug?.(`Key types: reading ${configFile} (TypeScript ${found.major}).`);
      session.readers.set(configFile, classicOpen(session, found.require, configFile));
      continue;
    }
    try {
      const entry = found.require.resolve("typescript/unstable/async");
      const files = natives.get(entry) ?? new Set();
      if (!files.has(configFile))
        onDebug?.(`Key types: reading ${configFile} (TypeScript ${found.major}).`);
      natives.set(entry, files.add(configFile));
    } catch (error) {
      session.readers.set(
        configFile,
        Promise.resolve({ failure: `TypeScript did not load: ${messageOf(error)}` }),
      );
    }
  }
  for (const [entry, configFiles] of natives) openNatives(session, entry, [...configFiles]);
}

/** Says once per run why keys built from variables are resolved by their syntax alone. */
function notice(session: KeyTypeSession, onNotice: Debug, reason: string): void {
  if (session.noticed.has(reason)) return;
  session.noticed.add(reason);
  onNotice?.(
    `TypeScript types were not read (${reason}): keys built from variables are resolved by their syntax alone. Set "keyTypes": false to check without types.`,
  );
}

/**
 * The tsconfig of a project: the one its config names (a directory: its `tsconfig.json`, as `tsc
 * -p` reads it), else the nearest.
 */
export function configFileOf(root: string, tsconfig: string | undefined): string | undefined {
  if (tsconfig === undefined) return findConfigFile(root);
  const file = path.resolve(root, tsconfig);
  return statSync(file, { throwIfNoEntry: false })?.isDirectory() === true
    ? path.join(file, "tsconfig.json")
    : file;
}

/** A project whose keys built from variables may need its TypeScript types. */
export interface KeyTypeProject {
  /** The project's directory; without it (an in-memory project) no type is read. */
  readonly root?: string | undefined;
  /** Read types at all (config `keyTypes`). */
  readonly enabled: boolean;
  /** The tsconfig to read, relative to `root` (config `tsconfig`). Default: the nearest one. */
  readonly tsconfig?: string | undefined;
}

/**
 * Start opening the TypeScript projects of `projects` in `session`, before their files are
 * scanned: TypeScript 7's compiler opens them in its own process while the check goes on (the
 * first project alone, so its check waits the least, then the others together); TypeScript 5
 * and 6 load in process, and only once a scan finds a key built from variables. Nothing is
 * reported here: a project that has no key built from variables never waits for its types, and
 * one that does hears why they could not be read when {@link resolveTypedKeys} needs them.
 *
 * @param session - The run's compilers.
 * @param projects - The projects of the run.
 * @param onDebug - Receives a line per tsconfig opened.
 */
export function prepareKeyTypes(
  session: KeyTypeSession,
  projects: readonly KeyTypeProject[],
  onDebug?: Debug,
): void {
  const found = projects.flatMap(({ root, enabled, tsconfig }) => {
    if (!enabled || root === undefined) return [];
    const configFile = configFileOf(root, tsconfig);
    return configFile === undefined || !existsSync(configFile) ? [] : [{ root, configFile }];
  });
  openReaders(session, found, onDebug);
}

/** A project's reader, or why its types cannot be read; neither for a project with no tsconfig. */
interface OpenedReader {
  readonly reader?: KeyTypeReader | undefined;
  readonly failure?: string | undefined;
}

async function openReader(
  session: KeyTypeSession,
  root: string,
  tsconfig: string | undefined,
  sinks: Sinks,
): Promise<OpenedReader> {
  const configFile = configFileOf(root, tsconfig);
  if (configFile === undefined || !existsSync(configFile)) {
    // A project with no tsconfig is not a TypeScript project; a named one that is missing is a mistake.
    if (tsconfig === undefined) {
      sinks.onDebug?.(`Key types: no tsconfig.json for ${root}.`);
      return {};
    }
    const failure = `"tsconfig" names ${tsconfig}, which does not exist`;
    notice(session, sinks.onNotice, failure);
    return { failure };
  }
  openReaders(session, [{ root, configFile }], sinks.onDebug);
  session.loads.get(configFile)?.();
  const opened = await session.readers.get(configFile);
  if (opened?.failure !== undefined) notice(session, sinks.onNotice, opened.failure);
  return { reader: opened?.reader, failure: opened?.failure };
}

// ── Resolving the requests ──────────────────────────────────────────────────

const rangeKey = (range: Range): string => `${range[0]}:${range[1]}`;
const WILD_RUN_RE = /\uE000+/gu;

interface Resolved {
  readonly references: ExtractedKeyRef[];
  readonly dynamicPrefixes: Set<string>;
  readonly dynamicPatterns: Set<string>;
  readonly dynamicKeys: Map<string, DynamicKeyFinding>;
  /** Lines whose `typedintl-ignore-next-line` silenced a key that stayed unresolved. */
  readonly silencedLines: Set<number>;
  /** What the requests give with no type read, where the types give less. */
  readonly narrowedPrefixes: Set<string>;
  readonly narrowedPatterns: Set<string>;
}

type ShapeKind = "key" | "pattern" | "prefix" | "unresolved";

/** What a key shape is to the check, and the key, pattern or prefix it gives. */
function classify(request: TypedKeyRequest, raw: string): { kind: ShapeKind; text: string } {
  const shape = raw.replaceAll(WILD_RUN_RE, WILD);
  const wildAt = shape.indexOf(WILD);
  if (wildAt === -1) return { kind: "key", text: shape };
  if (request.patterns && shape !== WILD) {
    return { kind: "pattern", text: joinPrefix(request.prefix, shape.replaceAll(WILD, "*")) };
  }
  if (!request.patterns && wildAt > 0) {
    return { kind: "prefix", text: joinPrefix(request.prefix, shape.slice(0, wildAt)) };
  }
  return { kind: "unresolved", text: "" };
}

/** The static texts of `request` and, between them, the shapes of its expressions. */
function requestShapes(
  request: TypedKeyRequest,
  shapesAt: (range: Range) => readonly string[] | undefined,
): { texts: string[]; shapes: readonly string[] } {
  const whole = request.parts.length === 1;
  const texts: string[] = [""];
  const holes: (readonly string[])[] = [];
  for (const part of request.parts) {
    if (typeof part === "string") {
      texts[texts.length - 1] += part;
      continue;
    }
    const shapes = shapesAt(part) ?? [WILD];
    // `t(key)` with `key: Key | undefined`: only its strings are keys.
    const usable = whole
      ? shapes.filter((shape) => !shape.startsWith(NON_KEY))
      : shapes.map((shape) => shape.replaceAll(NON_KEY, ""));
    holes.push(usable.length > 0 ? usable : [WILD]);
    texts.push("");
  }
  const unknown = holes.map(() => [WILD]);
  return { texts, shapes: product(texts, holes) ?? product(texts, unknown) ?? [] };
}

/**
 * The reference of a key the types give. On a `typedintl-ignore-next-line` line the comment
 * silences it if it is undefined, as it does a key that stays dynamic.
 */
function typedReference(request: TypedKeyRequest, text: string): ExtractedKeyRef {
  const { finding } = request;
  const key = joinPrefix(request.prefix, text);
  return finding?.suppressed === undefined
    ? { ...request.ref, key, typed: true }
    : { ...request.ref, key, typed: true, silenced: finding.suppressed };
}

/** Add what `request` resolves to, given the shapes of its expressions (none: all unknown). */
function resolveRequest(
  request: TypedKeyRequest,
  shapesAt: (range: Range) => readonly string[] | undefined,
  out: Resolved,
): void {
  const { texts, shapes } = requestShapes(request, shapesAt);
  let unresolved = false;
  const prefixes = new Set<string>();
  const patterns = new Set<string>();
  for (const raw of new Set(shapes)) {
    const { kind, text } = classify(request, raw);
    if (kind === "key") {
      if (text.length > 0) out.references.push(typedReference(request, text));
    } else if (kind === "pattern") patterns.add(text);
    else if (kind === "prefix") prefixes.add(text);
    else unresolved = true;
  }
  for (const prefix of prefixes) out.dynamicPrefixes.add(prefix);
  for (const pattern of patterns) out.dynamicPatterns.add(pattern);
  // A scan alone takes every key under the template's static text for used; the types say less.
  const untyped = classify(request, texts.join(WILD));
  if (untyped.kind === "prefix" && !prefixes.has(untyped.text)) {
    out.narrowedPrefixes.add(untyped.text);
  } else if (untyped.kind === "pattern" && !patterns.has(untyped.text)) {
    out.narrowedPatterns.add(untyped.text);
  }
  const { finding } = request;
  if (!unresolved || finding === undefined) return;
  if (finding.suppressed === undefined) {
    out.dynamicKeys.set(`${finding.line}:${finding.column}`, finding);
  } else out.silencedLines.add(finding.suppressed);
}

const byPosition = (left: DynamicKeyFinding, right: DynamicKeyFinding): number =>
  left.line - right.line || left.column - right.column;

/** Options of {@link resolveTypedKeys}. */
export interface KeyTypeOptions extends KeyTypeProject {
  /**
   * The project's catalog files, absolute: the keys of their words (`keyof typeof words`) are
   * every key of the catalog, so a variable of that type reads no key in particular.
   */
  readonly catalogFiles?: ReadonlySet<string> | undefined;
  /** The run's compilers (see {@link prepareKeyTypes}); without one the call loads and stops its own. */
  readonly session?: KeyTypeSession | undefined;
  readonly onDebug?: Debug;
  /** Told, once per session, when types that should have been read could not be. */
  readonly onNotice?: Debug;
}

/** What {@link resolveTypedKeys} gives. */
export interface TypedKeyResult {
  /** The scans, with nothing left in `typedKeys`. */
  readonly scans: readonly FileScanResult[];
  /** Types were read: a key that stays dynamic is one no type bounds. */
  readonly read: boolean;
  /**
   * Why the types were not read, when keys built from variables needed them and the config asks
   * for them (a missing named tsconfig, a compiler that failed or exited), and the first such key
   * of each file: `check` reports it in each of those files.
   */
  readonly unread?: UnreadKeyTypes | undefined;
}

/** See {@link TypedKeyResult.unread}. */
export interface UnreadKeyTypes {
  readonly reason: string;
  /** The first key built from variables of each file that has one. */
  readonly at: readonly { readonly file: string; readonly line: number; readonly column: number }[];
}

type Shapes = Map<string, (readonly string[] | undefined)[]>;

/** The expressions of one scan to read the types of, each once. */
function queriesOf(requests: readonly TypedKeyRequest[]): TypeQuery[] {
  const seen = new Map<string, TypeQuery>();
  for (const request of requests) {
    const whole = request.parts.length === 1;
    for (const part of request.parts) {
      if (typeof part === "string") continue;
      const known = seen.get(rangeKey(part));
      if (known === undefined || (whole && !known.whole)) {
        seen.set(rangeKey(part), { range: part, whole });
      }
    }
  }
  return [...seen.values()];
}

/** The shapes of `queries`, read with the project's compiler, or why none can be. */
async function readShapes(
  queries: ReadonlyMap<string, readonly TypeQuery[]>,
  root: string,
  options: KeyTypeOptions,
): Promise<{ readonly shapes?: Shapes | undefined; readonly failure?: string | undefined }> {
  const session = options.session ?? createKeyTypeSession();
  try {
    const { reader, failure } = await openReader(session, root, options.tsconfig, options);
    if (reader === undefined) return { failure };
    const started = performance.now();
    const shapes = await reader.shapes(queries, options.catalogFiles ?? new Set());
    options.onDebug?.(
      `Key types: read ${queries.size} file(s) in ${Math.round(performance.now() - started)} ms.`,
    );
    noticeOutside(
      session,
      options,
      root,
      [...queries.keys()].filter((file) => !shapes.has(file)),
    );
    return { shapes };
  } catch (error) {
    const failure = `reading them failed: ${messageOf(error)}`;
    notice(session, options.onNotice, failure);
    return { failure };
  } finally {
    if (options.session === undefined) await session.close();
  }
}

/**
 * Tell, once, of the files with keys built from variables that no project of the tsconfig has
 * (its `include` leaves them out): TypeScript 7 reads only a project's files, so their keys were
 * resolved by their syntax alone. A notice, not a finding: such a file fails no run.
 */
function noticeOutside(
  session: KeyTypeSession,
  options: KeyTypeOptions,
  root: string,
  files: readonly string[],
): void {
  if (files.length === 0) return;
  const configFile = configFileOf(root, options.tsconfig);
  const config = configFile === undefined ? "the tsconfig" : relativeTo(root, configFile);
  const named = files.slice(0, 3).map((file) => relativeTo(root, file));
  const more = files.length > named.length ? ` and ${files.length - named.length} more` : "";
  const verb = files.length === 1 ? "is" : "are";
  notice(
    session,
    options.onNotice,
    `${named.join(", ")}${more} ${verb} not in ${config} or a project it references; add ${files.length === 1 ? "it" : "them"} to its "include"`,
  );
}

const relativeTo = (root: string, file: string): string =>
  path.relative(root, file).replaceAll("\\", "/") || ".";

/** `scan` with its typed keys resolved by `found`, the shapes of `queries` in their order. */
function resolveScan(
  scan: FileScanResult,
  requests: readonly TypedKeyRequest[],
  queries: readonly TypeQuery[],
  found: readonly (readonly string[] | undefined)[] | undefined,
): FileScanResult {
  const index = new Map(queries.map((query, at) => [rangeKey(query.range), at]));
  const shapesAt = (range: Range): readonly string[] | undefined => {
    const at = index.get(rangeKey(range));
    return at === undefined ? undefined : found?.[at];
  };
  const out: Resolved = {
    references: [...scan.references],
    dynamicPrefixes: new Set(scan.dynamicPrefixes),
    dynamicPatterns: new Set(scan.dynamicPatterns),
    dynamicKeys: new Map(),
    silencedLines: new Set(),
    narrowedPrefixes: new Set(),
    narrowedPatterns: new Set(),
  };
  for (const request of requests) resolveRequest(request, shapesAt, out);
  const { typedKeys: _resolved, ...rest } = scan;
  return {
    ...rest,
    references: out.references,
    dynamicPrefixes: [...out.dynamicPrefixes],
    dynamicPatterns: [...out.dynamicPatterns],
    ...(out.narrowedPrefixes.size === 0 ? {} : { narrowedPrefixes: [...out.narrowedPrefixes] }),
    ...(out.narrowedPatterns.size === 0 ? {} : { narrowedPatterns: [...out.narrowedPatterns] }),
    dynamicKeys:
      out.dynamicKeys.size === 0
        ? scan.dynamicKeys
        : [...scan.dynamicKeys, ...out.dynamicKeys.values()].toSorted(byPosition),
    ...(scan.suppressions === undefined
      ? {}
      : {
          suppressions: scan.suppressions.map((comment) =>
            !comment.used && out.silencedLines.has(comment.silences)
              ? { ...comment, used: true }
              : comment,
          ),
        }),
  };
}

/** The first key left to the types in each scan that has one. */
function firstTypedKeys(scans: readonly FileScanResult[]): UnreadKeyTypes["at"] {
  return scans.flatMap((scan) => {
    const first = scan.typedKeys?.[0]?.ref;
    return first === undefined
      ? []
      : [{ file: first.file, line: first.line, column: first.column }];
  });
}

/**
 * Resolve the key arguments the scanner left for the type checker
 * ({@link FileScanResult.typedKeys}): a key whose expressions have finite string types becomes
 * one reference per string, and what stays unknown becomes the dynamic prefix, pattern or
 * dynamic key a scan alone reports. TypeScript is loaded only when a scan has such a key.
 *
 * @param scans - Scans made with `deferKeyTypes`.
 * @param options - Where the project is and whether to read types.
 * @returns The scans, with nothing left in `typedKeys`, and whether types were read.
 */
export async function resolveTypedKeys(
  scans: readonly FileScanResult[],
  options: KeyTypeOptions,
): Promise<TypedKeyResult> {
  // Nothing to resolve: no compiler is loaded, and a hint may still name the types.
  if (!scans.some((scan) => scan.typedKeys !== undefined)) {
    return { scans, read: options.enabled && options.root !== undefined };
  }
  const { root } = options;
  // The compilers name files with forward slashes, on Windows too.
  const fileOf = (scan: FileScanResult): string =>
    root === undefined ? scan.file : path.resolve(root, scan.file).replaceAll("\\", "/");
  const queries = new Map<string, TypeQuery[]>();
  let shapes: Shapes | undefined;
  let unread: string | undefined;
  if (options.enabled && root !== undefined) {
    for (const scan of scans) {
      if (scan.typedKeys !== undefined) queries.set(fileOf(scan), queriesOf(scan.typedKeys));
    }
    ({ shapes, failure: unread } = await readShapes(queries, root, options));
  }
  const resolved = scans.map((scan) =>
    scan.typedKeys === undefined
      ? scan
      : resolveScan(
          scan,
          scan.typedKeys,
          queries.get(fileOf(scan)) ?? [],
          shapes?.get(fileOf(scan)),
        ),
  );
  return {
    scans: resolved,
    read: shapes !== undefined,
    ...(unread === undefined ? {} : { unread: { reason: unread, at: firstTypedKeys(scans) } }),
  };
}
