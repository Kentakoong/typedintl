import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseSync } from "oxc-parser";
import { cleanModuleId } from "../precompile/transform.js";
import { fileOfUseModule } from "./namespace-index.js";
import { bindingNames, isNode, nameOf, type Node, nodesOf, referencesOf } from "./route-reads.js";

// The namespaces a route's code reaches through the exports it imports from a helper module, not
// through the whole module: `import { siteHead } from "./head"` reaches what `siteHead` refers to
// (and what that refers to, across modules), not what the module's other exports read. Read from
// each module's source, by name, as the route module itself is (a name a scope shadows still
// counts, so the result holds more, never less): the code the module runs as it is imported
// (statements, initializers that call something) counts for every export of it. A module this
// cannot read (no JavaScript or TypeScript file, `import.meta.glob`, a parse error, an export it
// cannot find) counts whole, as does a namespace import (`import * as m`).

const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const SOURCE_RE = /\.[cm]?[jt]sx?$/u;
/** Statements that declare types only: they run nothing. */
const TYPE_ONLY_RE = /^TS(?:TypeAlias|Interface)Declaration$|^TSDeclareFunction$/u;
/** Expressions whose evaluation runs nothing of the app's. */
const INERT_TYPES = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "Literal",
  "Identifier",
]);
/** Wrappers evaluated as what they wrap (`x as const`, `-1`). */
const WRAPPER_KEYS: Readonly<Record<string, string>> = {
  TSAsExpression: "expression",
  TSSatisfiesExpression: "expression",
  TSNonNullExpression: "expression",
  ParenthesizedExpression: "expression",
  UnaryExpression: "argument",
};

/** An import or re-export: the module, and the export it names (`undefined`: the whole module). */
interface ImportRef {
  readonly source: string;
  readonly name: string | undefined;
}

/** One module's top level, read from its source. */
interface ModuleShape {
  /** Local name → what it imports. */
  readonly imports: Map<string, ImportRef>;
  /** Local name → its definition (a declarator's initializer, a declaration). */
  readonly declared: Map<string, unknown>;
  /** Exported name → local name. */
  readonly exported: Map<string, string>;
  /** `export default <expression or declaration>`, in a list of at most one. */
  readonly defaults: unknown[];
  /** Exported name → what it re-exports. */
  readonly reexports: Map<string, ImportRef>;
  /** `export * from "..."`. */
  readonly stars: string[];
  /** Imported for side effects alone. */
  readonly bare: string[];
  /** The code that runs as the module is imported. */
  readonly evaluated: unknown[];
}

/** Whether evaluating `node` runs no code of the app (a function, a literal, data of those). */
function inert(node: unknown): boolean {
  if (!isNode(node) || INERT_TYPES.has(node.type)) return true;
  const wrapped = WRAPPER_KEYS[node.type];
  if (wrapped !== undefined) return inert(node[wrapped]);
  switch (node.type) {
    case "TemplateLiteral":
      return nodesOf(node["expressions"]).length === 0;
    // Reading a property (`lines.accountLine`) calls nothing of the app's.
    case "MemberExpression":
      return node["computed"] !== true && inert(node["object"]);
    case "ArrayExpression":
      return nodesOf(node["elements"]).every((element) => inert(element));
    case "ObjectExpression":
      return nodesOf(node["properties"]).every(
        (property) =>
          property.type === "Property" && property["computed"] !== true && inert(property["value"]),
      );
    default:
      return false;
  }
}

/** Whether a class runs code as it is defined (a decorator, a static block or field value). */
function classRunsCode(node: Node): boolean {
  const body = node["body"];
  const members = isNode(body) ? nodesOf(body["body"]) : [];
  return (
    nodesOf(node["decorators"]).length > 0 ||
    members.some(
      (member) =>
        member.type === "StaticBlock" ||
        (member["static"] === true &&
          member.type === "PropertyDefinition" &&
          member["value"] != null),
    )
  );
}

/** A `const`/`let`/`var` statement's names; an initializer that calls something runs on import. */
function declareVariables(statement: Node, shape: ModuleShape): string[] {
  const names: string[] = [];
  for (const declarator of nodesOf(statement["declarations"])) {
    const init = declarator["init"];
    for (const name of bindingNames(declarator["id"])) {
      shape.declared.set(name, init);
      names.push(name);
    }
    if (!inert(init)) shape.evaluated.push(init);
  }
  return names;
}

/** A declaration's names and definitions, and the code it runs as the module is imported. */
function declare(statement: Node, shape: ModuleShape): string[] {
  if (statement.type === "VariableDeclaration") return declareVariables(statement, shape);
  if (TYPE_ONLY_RE.test(statement.type) || statement["declare"] === true) return [];
  const name = nameOf(statement["id"]);
  if (name !== undefined) shape.declared.set(name, statement);
  // A function runs nothing until called; an enum or a namespace runs as the module is imported.
  const runs =
    statement.type === "ClassDeclaration"
      ? classRunsCode(statement)
      : statement.type !== "FunctionDeclaration";
  if (runs) shape.evaluated.push(statement);
  return name === undefined ? [] : [name];
}

const isTypeOnly = (node: Node): boolean =>
  node["importKind"] === "type" || node["exportKind"] === "type";

function importOf(statement: Node, shape: ModuleShape): void {
  const source = nameOf(statement["source"]) ?? "";
  const specifiers = nodesOf(statement["specifiers"]);
  if (specifiers.length === 0) shape.bare.push(source);
  for (const specifier of specifiers) {
    if (isTypeOnly(specifier)) continue;
    const local = nameOf(specifier["local"]) ?? "";
    let name: string | undefined;
    if (specifier.type === "ImportDefaultSpecifier") name = "default";
    else if (specifier.type === "ImportSpecifier") name = nameOf(specifier["imported"]) ?? local;
    shape.imports.set(local, { source, name });
  }
}

function exportOf(statement: Node, shape: ModuleShape): void {
  const declaration = statement["declaration"];
  if (isNode(declaration)) {
    for (const name of declare(declaration, shape)) shape.exported.set(name, name);
    return;
  }
  const source = nameOf(statement["source"]);
  for (const specifier of nodesOf(statement["specifiers"])) {
    const exported = nameOf(specifier["exported"]);
    const local = nameOf(specifier["local"]);
    if (isTypeOnly(specifier) || exported === undefined || local === undefined) continue;
    if (source === undefined) shape.exported.set(exported, local);
    else shape.reexports.set(exported, { source, name: local });
  }
}

function exportAllOf(statement: Node, shape: ModuleShape): void {
  const source = nameOf(statement["source"]) ?? "";
  const exported = nameOf(statement["exported"]);
  if (exported === undefined) shape.stars.push(source);
  else shape.reexports.set(exported, { source, name: undefined });
}

function exportDefaultOf(statement: Node, shape: ModuleShape): void {
  const declaration = statement["declaration"];
  if (isNode(declaration) && nameOf(declaration["id"]) !== undefined) declare(declaration, shape);
  else if (!inert(declaration)) shape.evaluated.push(declaration);
  shape.defaults.push(declaration);
}

/** Reads one top-level statement into `shape`; `false` for one that is not read by name. */
function addStatement(statement: Node, shape: ModuleShape): boolean {
  if (isTypeOnly(statement) || TYPE_ONLY_RE.test(statement.type)) return true;
  switch (statement.type) {
    case "ImportDeclaration":
      importOf(statement, shape);
      return true;
    case "ExportNamedDeclaration":
      exportOf(statement, shape);
      return true;
    case "ExportAllDeclaration":
      exportAllOf(statement, shape);
      return true;
    case "ExportDefaultDeclaration":
      exportDefaultOf(statement, shape);
      return true;
    // CommonJS-style TypeScript (`export =`, `import x = require()`).
    case "TSExportAssignment":
    case "TSImportEqualsDeclaration":
      return false;
    default:
      if (statement.type.endsWith("Declaration")) declare(statement, shape);
      else shape.evaluated.push(statement);
      return true;
  }
}

/** The shape of a module's source, or `undefined` when it cannot be read by name. */
function shapeOf(file: string, code: string): ModuleShape | undefined {
  // `import.meta.glob` becomes imports only in the code Vite serves.
  if (code.includes("import.meta.glob")) return undefined;
  let body: readonly unknown[];
  try {
    const parsed = parseSync(file, code);
    if (parsed.errors.length > 0) return undefined;
    ({ body } = parsed.program);
  } catch {
    return undefined;
  }
  const shape: ModuleShape = {
    imports: new Map(),
    declared: new Map(),
    exported: new Map(),
    defaults: [],
    reexports: new Map(),
    stars: [],
    bare: [],
    evaluated: [],
  };
  return nodesOf(body).every((statement) => addStatement(statement, shape)) ? shape : undefined;
}

/** The imports that `roots` reach through the module's own declarations. */
function importsReached(shape: ModuleShape, roots: readonly unknown[]): ImportRef[] {
  const out: ImportRef[] = [];
  const seen = new Set<string>();
  const ignored = new Set<string>();
  let queue = new Set<string>();
  for (const root of roots) referencesOf(root, queue, ignored);
  while (queue.size > 0) {
    const next = new Set<string>();
    for (const name of queue) {
      if (seen.has(name)) continue;
      seen.add(name);
      const imported = shape.imports.get(name);
      if (imported !== undefined) out.push(imported);
      else if (shape.declared.has(name)) referencesOf(shape.declared.get(name), next, ignored);
    }
    queue = next;
  }
  return out;
}

/** A module and the export reached in it; `star`: through `export *`, which may not have it. */
interface Step {
  readonly id: string;
  readonly name: string | undefined;
  readonly star: boolean;
}

/**
 * The "export" of a step for the code a module runs as it is imported, and none of its exports:
 * each module a module imports runs as it does.
 */
const EVALUATED = "\0evaluated";

/** The modules a module imports by name, re-exports, or exports all of (not its bare imports). */
function importedSources(shape: ModuleShape): Set<string> {
  const sources = new Set(shape.stars);
  for (const ref of shape.imports.values()) sources.add(ref.source);
  for (const ref of shape.reexports.values()) sources.add(ref.source);
  return sources;
}

/**
 * The code a module runs as it is imported: its statements and initializers that run code, its
 * bare imports (whole), and the code each module it imports runs in turn.
 */
function evaluatedPart(shape: ModuleShape): {
  readonly roots: readonly unknown[];
  readonly refs: readonly (ImportRef & { readonly star: boolean })[];
} {
  const refs: (ImportRef & { readonly star: boolean })[] = shape.bare.map((source) => ({
    source,
    name: undefined,
    star: false,
  }));
  for (const source of importedSources(shape)) refs.push({ source, name: EVALUATED, star: false });
  return { roots: shape.evaluated, refs };
}

/** What the walk does with a step: the imports to follow, or the whole module. */
type StepPlan =
  | { readonly kind: "whole" }
  | { readonly kind: "skip" }
  | {
      readonly kind: "follow";
      /** Imports, with whether each is one of the `export *` modules. */
      readonly refs: readonly (ImportRef & { readonly star: boolean })[];
    };

/** The plan for the code a module runs as it is imported (once per module). */
function planEvaluated(shape: ModuleShape, withEvaluated: boolean): StepPlan {
  if (!withEvaluated) return { kind: "skip" };
  const part = evaluatedPart(shape);
  const refs = [...part.refs];
  for (const ref of importsReached(shape, part.roots)) refs.push({ ...ref, star: false });
  return { kind: "follow", refs };
}

/**
 * The plan for export `name` of a module (`shape`): what that export refers to, plus the code the
 * module runs as it is imported (`withEvaluated`, once per module).
 */
function planStep(shape: ModuleShape | undefined, step: Step, withEvaluated: boolean): StepPlan {
  const { name } = step;
  if (shape === undefined || name === undefined) return { kind: "whole" };
  if (name === EVALUATED) return planEvaluated(shape, withEvaluated);
  const local = shape.exported.get(name);
  const reexport = shape.reexports.get(name);
  const defaults = name === "default" ? shape.defaults : [];
  if (local === undefined && reexport === undefined && defaults.length === 0) {
    // An `export *` module that does not have the name: another one of them does.
    if (shape.stars.length === 0) return { kind: step.star ? "skip" : "whole" };
    return {
      kind: "follow",
      refs: shape.stars.map((source) => ({ source, name, star: true })),
    };
  }
  const part = withEvaluated ? evaluatedPart(shape) : { roots: [], refs: [] };
  const roots: unknown[] = [...defaults, ...part.roots];
  const refs: (ImportRef & { star: boolean })[] = [...part.refs];
  if (local !== undefined) roots.push({ type: "Identifier", start: 0, end: 0, name: local });
  if (reexport !== undefined) refs.push({ ...reexport, star: false });
  for (const ref of importsReached(shape, roots)) refs.push({ ...ref, star: false });
  return { kind: "follow", refs };
}

/** What the export walk needs of a transform. */
export interface ExportReadsHost {
  readonly resolve: (
    source: string,
    importer: string,
  ) => Promise<{ id: string; external: unknown } | null>;
  /** The namespace files a module reaches whole (every static import, transitively). */
  readonly whole: (id: string) => Promise<readonly string[]>;
  /**
   * The ids a module's code imports as the build loads it or the server serves it (after every
   * transform), resolved: an import a plugin adds is in that code, not in the source.
   */
  readonly importsOf: (id: string) => Promise<readonly string[]>;
}

/**
 * The namespace files of the imports a module's loaded or served code has and its source does not
 * (a plugin added them): which export uses them is unknown, so they count for every export, as the
 * code the module runs does.
 */
async function addedFiles(
  host: ExportReadsHost,
  id: string,
  shape: ModuleShape,
): Promise<string[]> {
  const sources = [...importedSources(shape), ...shape.bare];
  const [loaded, resolved] = await Promise.all([
    host.importsOf(id),
    Promise.all(sources.map((source) => host.resolve(source, id))),
  ]);
  const own = new Set(resolved.map((entry) => entry?.id));
  const added = loaded.filter((imported) => !own.has(imported));
  const files = await Promise.all(
    added.map(
      async (imported) =>
        settled({ id: imported, name: undefined, star: false }) ?? (await host.whole(imported)),
    ),
  );
  return files.flat();
}

/** The modules (by file) a module's loaded or served code imports, after every transform. */
async function liveImports(host: ExportReadsHost, id: string): Promise<ReadonlySet<string>> {
  return new Set((await host.importsOf(id)).map((imported) => cleanModuleId(imported)));
}

/** Reads and parses a module's source, once per id: only the plain module of a source file. */
function shapeCache(): (id: string) => Promise<ModuleShape | undefined> {
  const shapes = new Map<string, Promise<ModuleShape | undefined>>();
  return (id) => {
    let found = shapes.get(id);
    if (found === undefined) {
      const file = cleanModuleId(id);
      const readable = file === id && path.isAbsolute(file) && SOURCE_RE.test(file);
      found = readable
        ? readFile(file, "utf8").then(
            (code) => shapeOf(file, code),
            () => undefined,
          )
        : Promise.resolve(undefined);
      shapes.set(id, found);
    }
    return found;
  };
}

/** The namespace files a step adds by itself, or `undefined` when its module is read. */
function settled(step: Step): string[] | undefined {
  const used = fileOfUseModule(step.id);
  // Importing a namespace reads none of its words: the code that uses it does.
  if (used !== undefined) return step.name === EVALUATED ? [] : [used];
  // A dependency's imports are never namespaces (as the whole walk).
  return NODE_MODULES_RE.test(step.id) ? [] : undefined;
}

/**
 * The export walk of one build (or one dev server, until a file changes): each module's source is
 * read and parsed once.
 */
export function createExportReads(): {
  readonly filesOf: (
    host: ExportReadsHost,
    id: string,
    names: readonly string[],
  ) => Promise<string[]>;
} {
  const shapeOfId = shapeCache();
  const added = new Map<string, Promise<readonly string[]>>();
  const addedOf = (host: ExportReadsHost, id: string, shape: ModuleShape) => {
    let files = added.get(id);
    if (files === undefined) added.set(id, (files = addedFiles(host, id, shape)));
    return files;
  };
  const filesOf = async (
    host: ExportReadsHost,
    root: string,
    names: readonly string[],
  ): Promise<string[]> => {
    const found = new Set<string>();
    const visited = new Set<string>();
    const evaluated = new Set<string>();
    const follow = async (importer: string, ref: ImportRef & { star: boolean }) => {
      const resolved = await host.resolve(ref.source, importer);
      if (resolved === null || Boolean(resolved.external)) return undefined;
      // The source names the import, the code the importer runs decides: a transform may drop it
      // (a framework strips a server function's body, and the server-only modules it imports),
      // and a module the browser's code never imports is not loaded for its words.
      if (!(await liveImports(host, importer)).has(cleanModuleId(resolved.id))) return undefined;
      return { id: resolved.id, name: ref.name, star: ref.star };
    };
    const run = async (step: Step): Promise<readonly (Step | undefined)[]> => {
      const files = settled(step);
      if (files !== undefined) {
        for (const file of files) found.add(file);
        return [];
      }
      const shape = await shapeOfId(step.id);
      const first = !evaluated.has(step.id);
      const plan = planStep(shape, step, first);
      if (plan.kind === "whole") {
        for (const file of await host.whole(step.id)) found.add(file);
        return [];
      }
      if (plan.kind === "skip" || shape === undefined) return [];
      evaluated.add(step.id);
      if (first) for (const file of await addedOf(host, step.id, shape)) found.add(file);
      return Promise.all(plan.refs.map((ref) => follow(step.id, ref)));
    };
    let queue: Step[] = names.map((name) => ({ id: root, name, star: false }));
    while (queue.length > 0) {
      const fresh = queue.filter((step) => {
        const key = `${step.id}\0${step.name ?? "*"}`;
        if (visited.has(key)) return false;
        visited.add(key);
        return true;
      });
      // oxlint-disable-next-line no-await-in-loop -- One level of the graph at a time.
      const next = await Promise.all(fresh.map((step) => run(step)));
      queue = next.flat().filter((step) => step !== undefined);
    }
    return [...found].toSorted();
  };
  return { filesOf };
}
