import { parseSync } from "oxc-parser";
import { cleanModuleId } from "../precompile/transform.js";

/**
 * Which of a route module's imports its code outside components reaches: TanStack's `beforeLoad`,
 * `loader`, `head` (every option of `export const Route = ...` but its components), React Router's
 * `loader`, `clientLoader`, `action`, `clientAction` and `meta`. That code reads namespaces
 * synchronously, so the plugin loads what those imports reach before it runs (`routeReads` and
 * `withReads` of `@typedintl/core/namespace`). Components need nothing: `useTranslations` waits.
 *
 * Read from the module's code alone, by name: a name that the code shadows locally counts as the
 * module's own (so the result holds more, never less, than the code reads).
 */

/** An AST node as oxc-parser gives it (ESTree). */
interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "type") === "string" &&
  typeof Reflect.get(value, "start") === "number";

/** The nodes of a node's list (`body`, `declarations`, `specifiers`). */
const nodesOf = (value: unknown): Node[] =>
  Array.isArray(value) ? value.filter((item) => isNode(item)) : [];

/** The name an identifier or a string literal (`export { a as "b" }`) gives. */
const nameOf = (value: unknown): string | undefined => {
  if (!isNode(value)) return undefined;
  const name = value["name"] ?? value["value"];
  return typeof name === "string" ? name : undefined;
};

/** React Router's exports that run outside components before `meta`, wrapped to load first. */
export const ROUTE_HANDLERS = ["loader", "clientLoader", "action", "clientAction"] as const;
export type RouteHandler = (typeof ROUTE_HANDLERS)[number];

/** A React Router export the plugin wraps: its declaration loses `export`, a wrapper takes its name. */
export interface WrappedExport {
  readonly name: RouteHandler;
  /** Where its `export ` keyword starts and its declaration starts (the span to remove). */
  readonly exportStart: number;
  readonly declarationStart: number;
}

/** What {@link analyzeRoute} finds in a route module. */
export interface RouteAnalysis {
  readonly kind: "tanstack" | "react-router";
  /**
   * Specifiers of the module's imports (and literal `import()`s) its code outside components
   * reaches; `undefined` when that code could not be told from its components (every import).
   */
  readonly specifiers: readonly string[] | undefined;
  /** TanStack: the local name of the exported `Route`. */
  readonly route?: string | undefined;
  /** React Router: the exports to wrap. */
  readonly wrap?: readonly WrappedExport[] | undefined;
}

/** Imports a TanStack route module has (`@tanstack/react-router`, a dev server's prebundled one). */
const TANSTACK_RE = /@tanstack[/_]/u;
const REACT_ROUTER_RE = /^(?:react-router(?:-dom)?|@react-router\/)/u;
/** Route options that are components: their code runs in React, which waits for its words. */
const isComponentKey = (key: string): boolean => key === "component" || key.endsWith("Component");

/**
 * The parts of `node` whose names its code refers to, noting an identifier's name and a literal
 * `import()`'s specifier; `undefined` when every part counts.
 */
function referencedParts(
  node: Node,
  names: Set<string>,
  dynamic: Set<string>,
): readonly unknown[] | undefined {
  switch (node.type) {
    case "Identifier":
    case "JSXIdentifier": {
      const name = nameOf(node);
      if (name !== undefined) names.add(name);
      return [];
    }
    case "ImportExpression": {
      const source = node["source"];
      if (isNode(source) && source.type === "Literal" && typeof source["value"] === "string") {
        dynamic.add(source["value"]);
      }
      return undefined;
    }
    // `a.b` refers to `a`, not to `b`; `{ b: a }` to `a`.
    case "MemberExpression":
      return node["computed"] === true ? [node["object"], node["property"]] : [node["object"]];
    case "Property":
    case "MethodDefinition":
    case "PropertyDefinition":
      return node["computed"] === true ? [node["key"], node["value"]] : [node["value"]];
    default:
      return undefined;
  }
}

/** The names a node's code refers to (not property keys), and the specifiers of its `import()`s. */
function referencesOf(root: unknown, names: Set<string>, dynamic: Set<string>): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      const items: readonly unknown[] = node;
      stack.push(...items);
    } else if (isNode(node)) {
      const parts =
        referencedParts(node, names, dynamic) ??
        Object.entries(node).flatMap(([key, value]) =>
          key !== "type" && typeof value === "object" && value !== null ? [value] : [],
        );
      stack.push(...parts);
    }
  }
}

/** The names a binding pattern declares. */
function bindingNames(pattern: unknown, out: string[] = []): string[] {
  if (!isNode(pattern)) return out;
  switch (pattern.type) {
    case "Identifier":
      out.push(nameOf(pattern) ?? "");
      break;
    case "ObjectPattern":
      for (const property of nodesOf(pattern["properties"])) {
        bindingNames(property["value"] ?? property["argument"], out);
      }
      break;
    case "ArrayPattern":
      for (const element of nodesOf(pattern["elements"])) bindingNames(element, out);
      break;
    case "RestElement":
      bindingNames(pattern["argument"], out);
      break;
    case "AssignmentPattern":
      bindingNames(pattern["left"], out);
      break;
    default:
      break;
  }
  return out;
}

/** A module's top level: what each name is bound to, and what it imports for side effects. */
interface TopLevel {
  /** Local name → the specifier it is imported from. */
  readonly imports: Map<string, string>;
  /** Local name → the code that defines it (a declarator's initializer, a declaration). */
  readonly declared: Map<string, unknown>;
  /** Specifiers imported for their side effects alone. */
  readonly bare: string[];
  /** Exported name → local name, for exports declared in the module. */
  readonly exported: Map<string, string>;
  /** Local name → its exported declaration statement, with its `export` span. */
  readonly exports: Map<string, { readonly statement: Node; readonly declaration: Node }>;
}

function declare(statement: Node, top: TopLevel): void {
  if (statement.type === "VariableDeclaration") {
    for (const declarator of nodesOf(statement["declarations"])) {
      for (const name of bindingNames(declarator["id"])) top.declared.set(name, declarator["init"]);
    }
  } else if (statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration") {
    const name = nameOf(statement["id"]);
    if (name !== undefined) top.declared.set(name, statement);
  }
}

/** An `import` statement: its names, or its specifier when it imports for side effects alone. */
function importOf(statement: Node, top: TopLevel): void {
  const source = nameOf(statement["source"]) ?? "";
  const specifiers = nodesOf(statement["specifiers"]);
  if (specifiers.length === 0) top.bare.push(source);
  for (const specifier of specifiers) top.imports.set(nameOf(specifier["local"]) ?? "", source);
}

/** An `export` of declarations (`export const a = ...`) or of names (`export { a as b }`). */
function exportOf(statement: Node, top: TopLevel): void {
  const declaration = statement["declaration"];
  if (isNode(declaration)) {
    declare(declaration, top);
    const names =
      declaration.type === "VariableDeclaration"
        ? nodesOf(declaration["declarations"]).flatMap((declarator) =>
            bindingNames(declarator["id"]),
          )
        : bindingNames(declaration["id"]);
    for (const name of names) {
      top.exported.set(name, name);
      top.exports.set(name, { statement, declaration });
    }
    return;
  }
  // `export { a } from "./b"` exports nothing of this module's own.
  if (statement["source"] != null) return;
  for (const specifier of nodesOf(statement["specifiers"])) {
    const exported = nameOf(specifier["exported"]);
    const local = nameOf(specifier["local"]);
    if (exported !== undefined && local !== undefined) top.exported.set(exported, local);
  }
}

function topLevelOf(body: readonly unknown[]): TopLevel {
  const top: TopLevel = {
    imports: new Map(),
    declared: new Map(),
    bare: [],
    exported: new Map(),
    exports: new Map(),
  };
  for (const statement of nodesOf(body)) {
    if (statement.type === "ImportDeclaration") importOf(statement, top);
    else if (statement.type === "ExportNamedDeclaration") exportOf(statement, top);
    else if (statement.type === "ExportDefaultDeclaration") {
      const declaration = statement["declaration"];
      if (isNode(declaration)) declare(declaration, top);
    } else declare(statement, top);
  }
  return top;
}

/**
 * The specifiers `roots` reach: the imports they name, and through each top-level declaration
 * they name, the imports that one names, and so on. `skip` names are never followed (the route's
 * own binding: its components refer to it).
 */
function reachedSpecifiers(top: TopLevel, roots: readonly unknown[], skip: string): string[] {
  const out = new Set<string>(top.bare);
  const seen = new Set<string>([skip]);
  const names = new Set<string>();
  const dynamic = new Set<string>();
  for (const root of roots) referencesOf(root, names, dynamic);
  let queue = [...names];
  while (queue.length > 0) {
    const next = new Set<string>();
    for (const name of queue) {
      if (seen.has(name)) continue;
      seen.add(name);
      const source = top.imports.get(name);
      if (source !== undefined) {
        out.add(source);
        continue;
      }
      if (!top.declared.has(name)) continue;
      referencesOf(top.declared.get(name), next, dynamic);
    }
    queue = [...next];
  }
  for (const specifier of dynamic) out.add(specifier);
  return [...out];
}

/** The options object of `createFileRoute(path)({...})`, `createRootRoute({...})` and the like. */
function optionsOf(init: unknown): Node | undefined {
  if (!isNode(init) || init.type !== "CallExpression") return undefined;
  const [first] = nodesOf(init["arguments"]);
  return isNode(first) && first.type === "ObjectExpression" ? first : undefined;
}

/** The name of a property key (`head`, `"head"`), when it is not computed. */
function keyName(property: Node): string | undefined {
  if (property["computed"] === true) return undefined;
  return nameOf(property["key"]);
}

function tanstackRoute(top: TopLevel, specifiers: readonly string[]): RouteAnalysis | undefined {
  const local = top.exported.get("Route");
  if (local === undefined || !top.declared.has(local)) return undefined;
  if (!specifiers.some((specifier) => TANSTACK_RE.test(specifier))) return undefined;
  const init = top.declared.get(local);
  const options = optionsOf(init);
  if (options === undefined) {
    return { kind: "tanstack", route: local, specifiers: undefined };
  }
  const roots = nodesOf(options["properties"]).filter((property) => {
    if (property.type !== "Property") return true;
    const key = keyName(property);
    return key === undefined || !isComponentKey(key);
  });
  return { kind: "tanstack", route: local, specifiers: reachedSpecifiers(top, roots, local) };
}

function reactRouterRoute(top: TopLevel, server: boolean | undefined): RouteAnalysis | undefined {
  const wrap: WrappedExport[] = [];
  const roots: unknown[] = [];
  for (const name of ROUTE_HANDLERS) {
    const entry = top.exports.get(name);
    if (entry === undefined) continue;
    const { statement, declaration } = entry;
    // `export const loader = ..., other = ...` and patterns stay as they are.
    if (
      declaration.type === "VariableDeclaration" &&
      nodesOf(declaration["declarations"]).length !== 1
    ) {
      continue;
    }
    roots.push(top.declared.get(name));
    // A browser bundle has no server `loader` (React Router removes it): only its client ones.
    const serverOnly = name === "loader" || name === "action";
    if (server === undefined || server === serverOnly) {
      wrap.push({ name, exportStart: statement.start, declarationStart: declaration.start });
    }
  }
  if (roots.length === 0) return undefined;
  const meta = top.exported.get("meta");
  if (meta !== undefined && top.declared.has(meta)) roots.push(top.declared.get(meta));
  return { kind: "react-router", wrap, specifiers: reachedSpecifiers(top, roots, "") };
}

/** Options for {@link analyzeRoute}. */
export interface AnalyzeOptions {
  /** Whether the app uses React Router's Vite plugin (its route modules import nothing of it). */
  readonly reactRouter: boolean;
  /** `true` for a server bundle, `false` for a browser one, `undefined` for both (Vitest). */
  readonly server: boolean | undefined;
}

/**
 * The route a module defines, and the imports its code outside components reaches.
 *
 * @param code - The module's code (JavaScript: after the other plugins' transforms).
 * @param id - The module's id.
 * @param options - What the app uses.
 * @returns `undefined` for a module that defines no route.
 */
export function analyzeRoute(
  code: string,
  id: string,
  options: AnalyzeOptions,
): RouteAnalysis | undefined {
  let program: { readonly body: readonly unknown[] };
  try {
    ({ program } = parseSync(`${cleanModuleId(id)}.js`, code, { lang: "js" }));
  } catch {
    return undefined;
  }
  const top = topLevelOf(program.body);
  const specifiers = [...new Set(top.imports.values()), ...top.bare];
  const tanstack = tanstackRoute(top, specifiers);
  if (tanstack !== undefined) return tanstack;
  if (!options.reactRouter && !specifiers.some((specifier) => REACT_ROUTER_RE.test(specifier))) {
    return undefined;
  }
  return reactRouterRoute(top, options.server);
}
