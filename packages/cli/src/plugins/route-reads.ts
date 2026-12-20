import path from "node:path";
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
export interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

export const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "type") === "string" &&
  typeof Reflect.get(value, "start") === "number";

/** The nodes of a node's list (`body`, `declarations`, `specifiers`). */
export const nodesOf = (value: unknown): Node[] =>
  Array.isArray(value) ? value.filter((item) => isNode(item)) : [];

/** The name an identifier or a string literal (`export { a as "b" }`) gives. */
export const nameOf = (value: unknown): string | undefined => {
  if (!isNode(value)) return undefined;
  const name = value["name"] ?? value["value"];
  return typeof name === "string" ? name : undefined;
};

/** React Router's exports that run outside components before `meta`, wrapped to load first. */
export const ROUTE_HANDLERS = ["loader", "clientLoader", "action", "clientAction"] as const;
export type RouteHandler = (typeof ROUTE_HANDLERS)[number];

/**
 * The route modules React Router's Vite plugin lists (`app/routes.ts`), as absolute paths, from the
 * context it leaves on Vite's config; `undefined` without it.
 *
 * @param config - Vite's resolved config.
 * @returns The files, or `undefined`.
 */
export function reactRouterRouteFiles(config: object): Set<string> | undefined {
  const context: unknown = Reflect.get(config, "__reactRouterPluginContext");
  const routerConfig: unknown = isObject(context)
    ? Reflect.get(context, "reactRouterConfig")
    : undefined;
  if (!isObject(routerConfig)) return undefined;
  const appDirectory: unknown = Reflect.get(routerConfig, "appDirectory");
  const routes: unknown = Reflect.get(routerConfig, "routes");
  if (typeof appDirectory !== "string" || !isObject(routes)) return undefined;
  const files = new Set<string>();
  for (const route of Object.values(routes)) {
    const file: unknown = isObject(route) ? Reflect.get(route, "file") : undefined;
    // Forward slashes, as Vite's module ids have them (on Windows too).
    if (typeof file === "string") files.add(path.resolve(appDirectory, file).replaceAll("\\", "/"));
  }
  return files;
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/**
 * A React Router export the plugin wraps, under a wrapper that takes its name: `export const
 * loader = ...` loses its `export ` (the span `cut`); in `export { loader }` the specifier (`cut`)
 * names the wrapper instead.
 */
export interface WrappedExport {
  readonly name: RouteHandler;
  /** The module's own binding of it. */
  readonly local: string;
  readonly cut: readonly [start: number, end: number];
  /** Whether `cut` is an export specifier (`export { loader }`), else the `export ` keyword. */
  readonly specifier: boolean;
}

/** The TanStack route options whose reads a route waits for before running them. */
export const TANSTACK_OPTIONS = ["beforeLoad", "loader", "head", "scripts", "headers"] as const;
/** TanStack's buckets of reads: one per {@link TANSTACK_OPTIONS}, and `other` (started only). */
export type TanstackOption = (typeof TANSTACK_OPTIONS)[number] | "other";

/** What {@link analyzeRoute} finds in a route module. */
export interface RouteAnalysis {
  readonly kind: "tanstack" | "react-router";
  /**
   * Specifiers of the module's imports (and literal `import()`s) its code outside components
   * reaches; `undefined` when that code could not be told from its components (every import).
   * TanStack: by option, in {@link options}; this is their union.
   */
  readonly specifiers: readonly string[] | undefined;
  /** TanStack: the local name of the exported `Route`. */
  readonly route?: string | undefined;
  /** TanStack: the specifiers each option's code reaches (`undefined` with {@link specifiers}). */
  readonly options?: Readonly<Partial<Record<TanstackOption, readonly string[]>>> | undefined;
  /** React Router: the exports to wrap. */
  readonly wrap?: readonly WrappedExport[] | undefined;
  /** {@link specifiers} with the names each import gives (see {@link ReachedImports}). */
  readonly imports?: ReachedImports | undefined;
  /** TanStack: {@link options} with the names each import gives. */
  readonly optionImports?: Readonly<Partial<Record<TanstackOption, ReachedImports>>> | undefined;
  /** Every import of the module (its components' too), with the names it gives. */
  readonly moduleImports?: ReachedImports | undefined;
}

/**
 * Specifier → the names of its exports the code reaches (`default` for a default import);
 * `undefined` for the whole module (a namespace import, a side-effect import, an `import()`).
 */
export type ReachedImports = ReadonlyMap<string, readonly string[] | undefined>;

/** Adds `name` of `specifier` to `out`; `undefined` (the whole module) wins over names. */
function addImport(
  out: Map<string, string[] | undefined>,
  specifier: string,
  name: string | undefined,
): void {
  if (out.has(specifier) && out.get(specifier) === undefined) return;
  if (name === undefined) {
    out.set(specifier, undefined);
    return;
  }
  const names = out.get(specifier) ?? [];
  if (!names.includes(name)) names.push(name);
  out.set(specifier, names);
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
export function referencesOf(root: unknown, names: Set<string>, dynamic: Set<string>): void {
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
export function bindingNames(pattern: unknown, out: string[] = []): string[] {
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
  /** Local name → the export it imports (`default`), or `undefined` for a namespace import. */
  readonly importedNames: Map<string, string | undefined>;
  /** Local name → the code that defines it (a declarator's initializer, a declaration). */
  readonly declared: Map<string, unknown>;
  /** Specifiers imported for their side effects alone. */
  readonly bare: string[];
  /** Exported name → local name, for exports declared in the module. */
  readonly exported: Map<string, string>;
  /** Local name → its exported declaration statement, with its `export` span. */
  readonly exports: Map<string, { readonly statement: Node; readonly declaration: Node }>;
  /** Exported name → its specifier in `export { local as name }` (of a local binding). */
  readonly specifiers: Map<string, Node>;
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
  for (const specifier of specifiers) {
    const local = nameOf(specifier["local"]) ?? "";
    top.imports.set(local, source);
    top.importedNames.set(local, importedNameOf(specifier));
  }
}

/** The export an import specifier names: `default`, its imported name, or `undefined` for `* as`. */
function importedNameOf(specifier: Node): string | undefined {
  if (specifier.type === "ImportDefaultSpecifier") return "default";
  if (specifier.type === "ImportNamespaceSpecifier") return undefined;
  return nameOf(specifier["imported"]) ?? nameOf(specifier["local"]);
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
    if (exported === undefined || local === undefined) continue;
    top.exported.set(exported, local);
    top.specifiers.set(exported, specifier);
  }
}

function topLevelOf(body: readonly unknown[]): TopLevel {
  const top: TopLevel = {
    imports: new Map(),
    importedNames: new Map(),
    declared: new Map(),
    bare: [],
    exported: new Map(),
    exports: new Map(),
    specifiers: new Map(),
  };
  for (const statement of nodesOf(body)) {
    if (statement.type === "ImportDeclaration") importOf(statement, top);
    else if (statement.type === "ExportNamedDeclaration") exportOf(statement, top);
    else if (statement.type === "ExportDefaultDeclaration") {
      top.exported.set("default", "default");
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
function reachedImports(
  top: TopLevel,
  roots: readonly unknown[],
  skip: string,
  bare = true,
): Map<string, string[] | undefined> {
  const out = new Map<string, string[] | undefined>();
  if (bare) for (const specifier of top.bare) addImport(out, specifier, undefined);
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
        addImport(out, source, top.importedNames.get(name));
        continue;
      }
      if (!top.declared.has(name)) continue;
      referencesOf(top.declared.get(name), next, dynamic);
    }
    queue = [...next];
  }
  for (const specifier of dynamic) addImport(out, specifier, undefined);
  return out;
}

/** Every import of the module, with the names it gives, and its side-effect imports. */
function moduleImportsOf(top: TopLevel): ReachedImports {
  const out = new Map<string, string[] | undefined>();
  for (const specifier of top.bare) addImport(out, specifier, undefined);
  for (const [local, source] of top.imports) addImport(out, source, top.importedNames.get(local));
  return out;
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

/** The function a route is made with: `createFileRoute` of `createFileRoute("/")({...})`. */
function factoryOf(init: unknown): string | undefined {
  if (!isNode(init) || init.type !== "CallExpression") return undefined;
  const callee = init["callee"];
  if (isNode(callee) && callee.type === "CallExpression") return nameOf(callee["callee"]);
  return nameOf(callee);
}

/**
 * Factories whose `Route` is no route to wrap: a lazy route's options (its `beforeLoad` would
 * replace the real one, an auth guard included) and a route's API.
 */
const NOT_A_ROUTE_RE = /^(?:createLazy|getRouteApi$)/u;

/** The option a property of a route's options is: a known one, `other`, or a component. */
function optionOf(property: Node): TanstackOption | "component" {
  // A spread may hold any option: its reads are waited for first, as `beforeLoad`'s.
  if (property.type !== "Property") return "beforeLoad";
  const key = keyName(property);
  if (key === undefined) return "beforeLoad";
  if (isComponentKey(key)) return "component";
  return TANSTACK_OPTIONS.find((option) => option === key) ?? "other";
}

/**
 * A TanStack route module (`export const Route = createFileRoute(...)({...})`, a root route): the
 * reads of each option but its components. A code-based route exported under another name is not
 * seen.
 */
function tanstackRoute(top: TopLevel, specifiers: readonly string[]): RouteAnalysis | undefined {
  const local = top.exported.get("Route");
  if (local === undefined || !top.declared.has(local)) return undefined;
  if (!specifiers.some((specifier) => TANSTACK_RE.test(specifier))) return undefined;
  const init = top.declared.get(local);
  if (NOT_A_ROUTE_RE.test(factoryOf(init) ?? "")) return undefined;
  const options = optionsOf(init);
  if (options === undefined) {
    return { kind: "tanstack", route: local, specifiers: undefined };
  }
  const moduleImports = moduleImportsOf(top);
  const roots = new Map<TanstackOption, Node[]>();
  for (const property of nodesOf(options["properties"])) {
    const option = optionOf(property);
    if (option === "component") continue;
    roots.set(option, [...(roots.get(option) ?? []), property]);
  }
  const byOption: Partial<Record<TanstackOption, readonly string[]>> = {};
  const optionImports: Partial<Record<TanstackOption, ReachedImports>> = {};
  const imports = new Map<string, string[] | undefined>();
  for (const specifier of top.bare) addImport(imports, specifier, undefined);
  for (const [option, nodes] of roots) {
    const reached = reachedImports(top, nodes, local, option === "beforeLoad");
    optionImports[option] = reached;
    byOption[option] = [...reached.keys()];
    for (const [specifier, names] of reached) {
      for (const name of names ?? [undefined]) addImport(imports, specifier, name);
    }
  }
  const union = [...new Set([...top.bare, ...Object.values(byOption).flat()])];
  return {
    kind: "tanstack",
    route: local,
    specifiers: union,
    options: byOption,
    imports,
    optionImports,
    moduleImports,
  };
}

/** A React Router handler the module exports, and how to wrap it; `undefined` when it cannot be. */
function handlerOf(top: TopLevel, name: RouteHandler): WrappedExport | undefined {
  const entry = top.exports.get(name);
  if (entry !== undefined) {
    const { statement, declaration } = entry;
    // `export const loader = ..., other = ...` and patterns stay as they are.
    const declarators = nodesOf(declaration["declarations"]);
    if (declaration.type === "VariableDeclaration" && declarators.length !== 1) return undefined;
    return { name, local: name, cut: [statement.start, declaration.start], specifier: false };
  }
  // `export { load as loader }` of the module's own binding (not `export { loader } from "..."`).
  const specifier = top.specifiers.get(name);
  const local = top.exported.get(name);
  if (specifier === undefined || local === undefined || !top.declared.has(local)) return undefined;
  return { name, local, cut: [specifier.start, specifier.end], specifier: true };
}

function reactRouterRoute(top: TopLevel, server: boolean | undefined): RouteAnalysis | undefined {
  const wrap: WrappedExport[] = [];
  const roots: unknown[] = [];
  for (const name of ROUTE_HANDLERS) {
    const handler = handlerOf(top, name);
    if (handler === undefined) continue;
    roots.push(top.declared.get(handler.local));
    // A browser bundle has no server `loader` (React Router removes it): only its client ones.
    const serverOnly = name === "loader" || name === "action";
    if (server === undefined || server === serverOnly) wrap.push(handler);
  }
  const meta = top.exported.get("meta");
  if (meta !== undefined && top.declared.has(meta)) roots.push(top.declared.get(meta));
  if (roots.length === 0) return undefined;
  const imports = reachedImports(top, roots, "");
  return {
    kind: "react-router",
    wrap,
    specifiers: [...imports.keys()],
    imports,
    moduleImports: moduleImportsOf(top),
  };
}

/** Options for {@link analyzeRoute}. */
export interface AnalyzeOptions {
  /**
   * Whether the module is a React Router route module: `true` or `false` when React Router's Vite
   * plugin lists the app's routes; `undefined` when unknown (then: a module that imports React
   * Router and has a default export, a meta, or a handler).
   */
  readonly reactRouterRoute: boolean | undefined;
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
  const routeFile =
    options.reactRouterRoute ??
    (specifiers.some((specifier) => REACT_ROUTER_RE.test(specifier)) &&
      top.exported.has("default"));
  return routeFile ? reactRouterRoute(top, options.server) : undefined;
}
