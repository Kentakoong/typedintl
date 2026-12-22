import path from "node:path";
import { MagicString } from "magic-string";
import { parseSync, Visitor } from "oxc-parser";
import type { Environment, Plugin } from "vite";
import { cleanModuleId } from "../precompile/transform.js";
import { createExportReads } from "./export-reads.js";
import { type LoaderFunctions, loaderFunctionsOf } from "./loader-functions.js";
import {
  DEFINE_PREFIX,
  INTERNAL_SPECIFIER,
  NAMESPACE_SPECIFIER,
  fileOfUseModule,
  type NamespaceHost,
  type NamespaceIndex,
} from "./namespace-index.js";
import {
  analyzeRoute,
  reactRouterRouteFiles,
  type ReachedImports,
  type RouteAnalysis,
  TANSTACK_OPTIONS,
  type TanstackOption,
} from "./route-reads.js";
import { GROUPS_ID } from "./vite-word-files.js";

// Namespaces loaded ahead of the code that reads them: hoisted beside each `import()` (started with
// the chunk), and a route's reads outside components (loaded before that code runs).

const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(/u;
/** Modules the transform reads: those with an `import()`, and those that may define a route. */
const TRANSFORM_RE = /\bimport\s*\(|\b(?:Route|loader|clientLoader|action|clientAction)\b/u;
const ROUTE_RE = /\b(?:Route|loader|clientLoader|action|clientAction)\b/u;

/** A property of an object, or `undefined` for anything else. */
const propertyOf = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** What the dev hoisting invalidates of a module graph after a change. */
interface InvalidatingGraph {
  getModuleById: (id: string) => object | undefined;
  invalidateModule: (module: object) => void;
}

const isInvalidatingGraph = (graph: unknown): graph is InvalidatingGraph =>
  typeof propertyOf(graph, "getModuleById") === "function" &&
  typeof propertyOf(graph, "invalidateModule") === "function";

/**
 * After a file change while serving: the hoisting importers are served again (their graph may
 * now reach other namespaces).
 */
function invalidateHoisting(context: unknown, hoisting: ReadonlySet<string>): void {
  const graph = propertyOf(propertyOf(context, "environment"), "moduleGraph");
  if (!isInvalidatingGraph(graph)) return;
  for (const id of hoisting) {
    const module = graph.getModuleById(id);
    if (module !== undefined) graph.invalidateModule(module);
  }
}

/** Rollup's `isExternal` (Rolldown's module info has none: its ids are absolute anyway). */
const isExternalModule = (info: object | null): boolean =>
  info !== null && Reflect.get(info, "isExternal") === true;

/** `files` without those of bundled namespaces, whose words are in the code already. */
async function withoutBundled(
  files: readonly string[],
  index: Pick<NamespaceIndex, "isBundled">,
): Promise<string[]> {
  const bundled = await Promise.all(files.map((file) => index.isBundled(file)));
  return files.filter((_, at) => bundled[at] !== true);
}

/** What the hoisting walk needs of a transform's context. */
interface WalkContext {
  /** The ids a module imports (`import` and `export ... from`, not `import()`), resolved. */
  readonly importsOf: (id: string) => Promise<readonly string[]>;
  /** Whether an id is an external (SSR's bare `react`, `node:` built-ins): never loaded. */
  readonly external: (id: string) => boolean;
}

/** Whether the walk follows an import: a module of the app (not an external or a dependency). */
const walkable = (context: WalkContext, id: string): boolean =>
  path.isAbsolute(id) && !NODE_MODULES_RE.test(id) && !context.external(id);

/** Vitest's `server.deps.inline` and `server.deps.external`: module names, patterns, or all. */
type DepsPatterns = true | readonly (string | RegExp)[] | undefined;

/** A Vitest config's `server.deps.inline` or `server.deps.external`, as {@link DepsPatterns}. */
function depsPatterns(value: unknown): DepsPatterns {
  if (value === true) return true;
  if (!Array.isArray(value)) return undefined;
  return value.filter(
    (entry): entry is string | RegExp => typeof entry === "string" || entry instanceof RegExp,
  );
}

/** Whether `id` matches Vitest's patterns: a name matches inside a module directory. */
function matchesDeps(id: string, directories: readonly string[], patterns: DepsPatterns): boolean {
  if (patterns === undefined) return false;
  if (patterns === true) return true;
  return patterns.some((pattern) =>
    typeof pattern === "string"
      ? directories.some((directory) => id.includes(path.join(directory, pattern)))
      : pattern.test(id),
  );
}

/**
 * Which modules a Vitest project loads with Node, untransformed, read from its resolved config: a
 * dependency (`node_modules`), a module in another of its `deps.moduleDirectories`, or one its
 * `server.deps.external` names, unless `server.deps.inline` names it. Vitest's own rules, minus the
 * ones a walk never meets (built-ins, `data:` and network URLs).
 */
export function vitestExternals(config: unknown): (id: string) => boolean {
  const deps = propertyOf(config, "deps");
  const serverDeps = propertyOf(propertyOf(config, "server"), "deps");
  const listed = propertyOf(deps, "moduleDirectories");
  const directories = Array.isArray(listed)
    ? listed.filter((entry): entry is string => typeof entry === "string")
    : [];
  if (directories.length === 0) directories.push("/node_modules/");
  const inline = depsPatterns(propertyOf(serverDeps, "inline"));
  const external = depsPatterns(propertyOf(serverDeps, "external"));
  return (id) => {
    if (NODE_MODULES_RE.test(id)) return true;
    if (matchesDeps(id, directories, inline)) return false;
    return (
      matchesDeps(id, directories, external) ||
      directories.some((directory) => id.includes(directory))
    );
  };
}

/**
 * The modules a dev walk neither starts from nor enters: dependencies (as with no Vitest config),
 * and under Vitest every module the project loads with Node (see {@link vitestExternals}), read
 * from each project's resolved config by Vitest's plugin hook `configureVitest`. Its hooks are
 * spread into the plugin: Vite's `Plugin` type does not name Vitest's hook.
 */
function unwalkedModules(): {
  readonly has: (id: string) => boolean;
  readonly hooks: { readonly configureVitest: (context: { readonly project: unknown }) => void };
} {
  let external = vitestExternals(undefined);
  return {
    has: (id) => external(id),
    hooks: {
      configureVitest: ({ project }) => {
        external = vitestExternals(propertyOf(project, "config"));
      },
    },
  };
}

/** A build's walk: Rolldown (or Rollup) loads each module and resolves its imports. */
function buildWalkContext(context: {
  load: (options: { id: string; resolveDependencies: true }) => Promise<{
    readonly importedIds: readonly string[];
  }>;
  getModuleInfo: (id: string) => object | null;
}): WalkContext {
  return {
    importsOf: async (id) => (await context.load({ id, resolveDependencies: true })).importedIds,
    external: (id) => isExternalModule(context.getModuleInfo(id)),
  };
}

/**
 * A served import's URL as the module graph keeps it: Vite writes an id that is not a URL (a
 * virtual module's `\0...`, a bare id) as `/@id/...`, with `\0` as `__x00__`.
 */
const unwrapUrl = (url: string): string =>
  url.startsWith("/@id/") ? url.slice("/@id/".length).replace(/^__x00__/u, "\0") : url;

/**
 * A served import's URL without the server's public base: under `base: "/sub/"` the served code
 * imports `/sub/src/x.ts` (and `/sub/@id/...`), which the module graph keeps as `/src/x.ts`.
 */
function withoutBase(url: string, base: string): string {
  if (!base.startsWith("/") || base === "/") return url;
  const prefix = base.endsWith("/") ? base : `${base}/`;
  if (url === prefix.slice(0, -1)) return "/";
  return url.startsWith(prefix) ? url.slice(prefix.length - 1) : url;
}

/** What the dev walk needs of the client environment. */
interface DevEnvironmentLike {
  readonly config: { readonly root: string; readonly base: string };
  readonly transformRequest: (url: string) => Promise<{ readonly code: string } | null>;
  readonly moduleGraph: {
    getModuleById: (id: string) => { readonly url: string } | undefined;
    getModuleByUrl: (url: string) => Promise<{ readonly id: string | null } | undefined>;
  };
}

const isDevEnvironment = (environment: unknown): environment is DevEnvironmentLike =>
  typeof propertyOf(environment, "transformRequest") === "function" &&
  typeof propertyOf(environment, "moduleGraph") === "object";

/**
 * The walk of a dev server's browser environment, or of any environment under Vitest (`testing`),
 * else `undefined`: a dev server's own code awaits each import, while a test renders screens as the
 * browser does (in jsdom) and should find their words loading as the browser would.
 */
function devWalkContextOf(
  environment: Pick<Environment, "config">,
  testing: boolean,
  unwalked: (id: string) => boolean,
): WalkContext | undefined {
  if (!testing && environment.config.consumer !== "client") return undefined;
  return isDevEnvironment(environment) ? devWalkContext(environment, unwalked) : undefined;
}

/** What the module runner's code names a static import with (`import` is a call there). */
const RUNNER_IMPORT = "__vite_ssr_import__";

/**
 * The specifiers of a served module's static imports: its `import` and `export ... from`, or the
 * `__vite_ssr_import__("...")` calls they became for a module runner (Vitest's environments, and a
 * server's), whose `import()` is another function (`__vite_ssr_dynamic_import__`).
 */
function servedImports(id: string, code: string): Set<string> {
  const { module, program } = parseSync(`${cleanModuleId(id)}.js`, code, { lang: "js" });
  const urls = new Set(module.staticImports.map((entry) => entry.moduleRequest.value));
  for (const statement of module.staticExports) {
    for (const entry of statement.entries) {
      if (entry.moduleRequest !== null) urls.add(entry.moduleRequest.value);
    }
  }
  if (!code.includes(RUNNER_IMPORT)) return urls;
  new Visitor({
    CallExpression(node) {
      const [first] = node.arguments;
      if (node.callee.type !== "Identifier" || node.callee.name !== RUNNER_IMPORT) return;
      if (first?.type === "Literal" && typeof first.value === "string") urls.add(first.value);
    },
  }).visit(program);
  return urls;
}

/**
 * A dev server's walk: each module as the server serves it (transformed once, and cached for the
 * browser's request, or for Vitest's module runner), its imports read from that code and mapped
 * back to ids by the module graph. Under Vitest, a module Vitest loads with Node (`unwalked`) is
 * not walked: transformed by the walk, it would be in Vitest's module graph, which then answers the
 * runner's next request for it (`vi.importActual` after `vi.resetModules()`) as cached: an empty
 * module.
 */
function devWalkContext(
  environment: DevEnvironmentLike,
  unwalked: (id: string) => boolean,
): WalkContext {
  const { base } = environment.config;
  const urlOf = (id: string): string => {
    const known = environment.moduleGraph.getModuleById(id)?.url;
    if (known !== undefined) return known;
    const relative = path.posix.relative(environment.config.root, id);
    return relative.startsWith("../") || path.isAbsolute(relative) ? `/@fs${id}` : `/${relative}`;
  };
  return {
    importsOf: async (id) => {
      // A virtual module (`virtual:...`) has no file to serve from: the walk follows only the
      // app's files, as it does past the first module.
      if (!path.isAbsolute(id)) return [];
      const served = await environment.transformRequest(urlOf(id));
      if (served === null) return [];
      const urls = servedImports(id, served.code);
      const found = await Promise.all(
        [...urls].map((url) =>
          environment.moduleGraph.getModuleByUrl(unwrapUrl(withoutBase(url, base))),
        ),
      );
      return found.flatMap((node) => (node?.id == null ? [] : [node.id]));
    },
    external: unwalked,
  };
}

/**
 * The namespaces each module reaches through static imports (not through `import()`), for one
 * build. A module's imports are read once (`imports`); a module whose own hoisting transform is
 * running cannot be loaded meanwhile (its load waits on that transform, which may wait on this
 * walk), so its imports are those of its code as that transform received it (`busy`, kept by the
 * plugin across walkers): the same edges whichever transform runs first, so the same build hoists
 * the same namespaces.
 */
function createWalker(busy: ReadonlyMap<string, Promise<readonly string[]>>): {
  readonly reached: (context: WalkContext, root: string) => Promise<string[]>;
  readonly importsOf: (context: WalkContext, id: string) => Promise<readonly string[]>;
  readonly exportReads: ReturnType<typeof createExportReads>;
} {
  const imports = new Map<string, readonly string[]>();
  /** Walks that finished (one still running may be waiting on the transform asking). */
  const byRoot = new Map<string, string[]>();
  const importsOf = async (context: WalkContext, id: string): Promise<readonly string[]> => {
    const known = imports.get(id);
    if (known !== undefined) return known;
    const running = busy.get(id);
    if (running !== undefined) return running;
    const importedIds = await context.importsOf(id);
    imports.set(id, importedIds);
    return importedIds;
  };
  const walk = async (context: WalkContext, root: string): Promise<string[]> => {
    // A dependency is not walked, nor an external, as past the first module: a dependency's
    // imports are never namespaces (see namespacesPlugin).
    if (NODE_MODULES_RE.test(root) || context.external(root)) return [];
    const found = new Set<string>();
    const seen = new Set<string>([root]);
    const queue = [root];
    while (queue.length > 0) {
      const id = queue.pop() ?? "";
      // oxlint-disable-next-line no-await-in-loop -- One module at a time, so a cycle cannot load twice.
      for (const imported of await importsOf(context, id)) {
        const used = fileOfUseModule(imported);
        if (used !== undefined) {
          found.add(used);
        } else if (!seen.has(imported) && walkable(context, imported)) {
          seen.add(imported);
          queue.push(imported);
        }
      }
    }
    return [...found].toSorted();
  };
  return {
    exportReads: createExportReads(),
    importsOf,
    reached: async (context, root) => {
      const known = byRoot.get(root);
      if (known !== undefined) return known;
      const found = await walk(context, root);
      byRoot.set(root, found);
      return found;
    },
  };
}

/** The static imports of a module's code (`import`, and `export ... from`), resolved. */
async function staticImportsOf(
  context: {
    resolve: (
      source: string,
      importer: string,
    ) => Promise<{ id: string; external: unknown } | null>;
  },
  id: string,
  module: {
    staticImports: readonly { moduleRequest: { value: string } }[];
    staticExports: readonly { entries: readonly { moduleRequest: { value: string } | null }[] }[];
  },
): Promise<string[]> {
  const specifiers = new Set(module.staticImports.map((entry) => entry.moduleRequest.value));
  for (const statement of module.staticExports) {
    for (const entry of statement.entries) {
      if (entry.moduleRequest !== null) specifiers.add(entry.moduleRequest.value);
    }
  }
  const resolved = await Promise.all(
    [...specifiers].map((specifier) => context.resolve(specifier, id)),
  );
  return resolved.flatMap((entry) => (entry === null || Boolean(entry.external) ? [] : [entry.id]));
}

/**
 * `vite build --watch` on Rollup keeps an unchanged module as it was transformed: what its
 * `import()`s start depends on other modules, so it is hoisted again. First, as the CommonJS plugin
 * answers for every module; `null` leaves the others to it.
 */
const hoistAgain = {
  order: "pre",
  handler: ({ code, id }: { readonly code: string; readonly id: string }): true | null =>
    TRANSFORM_RE.test(code) && !NODE_MODULES_RE.test(id) && !id.startsWith("\0") ? true : null,
} as const;

/** The Vitest calls whose first argument names a module rather than importing it. */
const MOCK_CALL_RE =
  /\b(?:vi|vitest)\s*\.\s*(?:mock|doMock|unmock|doUnmock|importActual|importMock)\s*\(\s*$/u;

/**
 * The `import()`s of a literal specifier. Under Vitest (`testing`), not the one that names a module
 * to `vi.mock` and the like (`vi.mock(import("./x"), ...)`): Vitest never runs that import.
 */
function literalImports<
  Entry extends { readonly start: number; readonly moduleRequest: { readonly start: number } },
>(imports: readonly Entry[], code: string, testing: boolean): Entry[] {
  return imports.filter((entry) => {
    const quote = code[entry.moduleRequest.start];
    if (quote !== '"' && quote !== "'") return false;
    return !testing || !MOCK_CALL_RE.test(code.slice(Math.max(0, entry.start - 64), entry.start));
  });
}

/**
 * The namespace files of a walk, minus bundled ones. Under Vitest (`testing`) a walk that fails
 * (a module the test mocks may not even resolve) starts nothing: the `import()` reports its own
 * error if it runs, and the test file still loads.
 */
async function hoistedFiles(
  walk: Promise<string[]>,
  index: Pick<NamespaceIndex, "isBundled">,
  testing: boolean,
): Promise<string[]> {
  if (!testing) return withoutBundled(await walk, index);
  try {
    return await withoutBundled(await walk, index);
  } catch {
    return [];
  }
}

/**
 * The walk of a route's reads: in a build, and in every environment of a dev server (a route's
 * reads load before its code runs on the server too, not only where `import()`s hoist).
 */
function routeWalkContext(
  context: Parameters<typeof buildWalkContext>[0] & { readonly environment: unknown },
  serving: boolean,
  unwalked: (id: string) => boolean,
): WalkContext | undefined {
  if (!serving) return buildWalkContext(context);
  return isDevEnvironment(context.environment)
    ? devWalkContext(context.environment, unwalked)
    : undefined;
}

/**
 * A route module's analysis, the walk of its reads and the bundle it is for; `undefined` for any
 * other module.
 */
function routeOf(
  context: Parameters<typeof routeWalkContext>[0] & Parameters<typeof serverBundle>[0],
  code: string,
  id: string,
  state: {
    readonly serving: boolean;
    readonly testing: boolean;
    readonly routeFiles: ReadonlySet<string> | undefined;
    readonly unwalked: (id: string) => boolean;
  },
):
  | {
      readonly route: RouteAnalysis;
      readonly walk: WalkContext;
      readonly server: boolean | undefined;
    }
  | undefined {
  if (!ROUTE_RE.test(code)) return undefined;
  const walk = routeWalkContext(context, state.serving, state.unwalked);
  if (walk === undefined) return undefined;
  const server = serverBundle(context, state.testing);
  const reactRouterRoute = state.routeFiles?.has(cleanModuleId(id));
  const route = analyzeRoute(code, id, { reactRouterRoute, server });
  return route === undefined ? undefined : { route, walk, server };
}

/** Whether a transform is for a server bundle; `undefined` under Vitest, which runs both. */
const serverBundle = (
  context: { readonly environment: { readonly config: { readonly consumer: string } } },
  testing: boolean,
): boolean | undefined => (testing ? undefined : context.environment.config.consumer === "server");

/** A walker per environment (a browser's graph and a server's differ: externals, conditions). */
function walkersOf(busy: ReadonlyMap<string, Promise<readonly string[]>>): {
  readonly of: (environment: string) => ReturnType<typeof createWalker>;
  readonly reset: () => void;
} {
  let walkers = new Map<string, ReturnType<typeof createWalker>>();
  return {
    of: (environment) => {
      let walker = walkers.get(environment);
      if (walker === undefined) walkers.set(environment, (walker = createWalker(busy)));
      return walker;
    },
    reset: () => {
      walkers = new Map();
    },
  };
}

/** A walk from a context, of the namespace files of each root minus bundled ones. */
const walkInOf =
  (
    reached: (context: WalkContext, root: string) => Promise<string[]>,
    index: Pick<NamespaceIndex, "isBundled">,
    testing: boolean,
  ) =>
  (context: WalkContext) =>
  (root: string): Promise<string[]> =>
    hoistedFiles(reached(context, root), index, testing);

/** The modules the transform reads: not a dependency's or a virtual module. */
const transformFilter = (loaders: LoaderFunctions) => ({
  code: loaders.codeFilter(TRANSFORM_RE),
  id: { exclude: [NODE_MODULES_RE, /^\0/u] },
});

/** Options of {@link hoistPlugin}. */
export interface HoistOptions {
  /**
   * Functions an app hands a module loader to (`createModuleLoader`, `React.lazy`), by the name
   * the code calls them by: an `import()` in such a call's arguments resolves once the words of
   * the namespaces its module reaches loaded too (`loadWithWords`).
   */
  readonly loaderFunctions?: readonly string[] | undefined;
  /**
   * In an app's client build, the namespaces whose words are files are loaded ahead by their
   * files, without their definitions (see `WordFiles.list` in vite-word-files.ts).
   */
  readonly wordFiles?: WordLists | undefined;
}

/** What the hoisting reads of the words files. */
interface WordLists {
  readonly listed: (
    context: {
      readonly environment: Environment;
      load(options: { id: string }): Promise<{ readonly code: string | null }>;
    },
    defines: readonly string[],
    by: string,
  ) => Promise<{ readonly token: string | undefined; readonly others: readonly string[] }>;
  readonly unlisted: (environment: Environment, by: string) => void;
}

/**
 * Hoists namespaces across `import()`: each dynamic import with a literal specifier starts loading,
 * in the browser's locale, the namespaces of the module graph it imports, so the words request
 * leaves with the chunk request instead of after it ran. Computed from the module graph (in a
 * build, of every build; in the dev server's browser code, of the modules as served, again after
 * each file change); nothing is stored. The server's code is not hoisted while serving: it awaits
 * each import, and Vitest runs the code it is given.
 *
 * Each hoisted import becomes `(__typedintl_preload([__typedintl_ns0, ...]), import("x"))`, with
 * `import { preloadNamespaces as __typedintl_preload } from "@typedintl/core/namespace"` and one
 * `import __typedintl_nsN from "\0typedintl-def:<file>"` per namespace: a stable shape (see the
 * README), the same in a build and in dev.
 */
export function hoistPlugin(
  host: NamespaceHost,
  index: Pick<NamespaceIndex, "isBundled">,
  options: HoistOptions = {},
): Plugin {
  const loaders = loaderFunctionsOf(options.loaderFunctions);
  /**
   * The static imports of each module whose transform is running, for the walks that reach it (the
   * server would wait for that transform). The plugin's, not a walker's: a transform that started
   * before a file change is still running after it, and a walk after the change may reach it.
   */
  const busy = new Map<string, Promise<readonly string[]>>();
  const walkers = walkersOf(busy);
  let serving = false;
  let testing = false;
  /** React Router's route modules, when its Vite plugin lists them (`app/routes.ts`). */
  let routeFiles: Set<string> | undefined;
  let logger: { readonly info: (message: string) => void } | undefined;
  /**
   * The modules whose code hoists or that define a route (dev): served again after a change,
   * their graph (a route's helpers included) may differ.
   */
  const hoisting = new Set<string>();
  const { has: unwalked, hooks: vitestHooks } = unwalkedModules();
  return {
    ...vitestHooks,
    name: "typedintl:hoist-namespaces",
    enforce: "post",

    configResolved(config) {
      serving = config.command === "serve";
      // Vitest's own server: `VITEST` is set, and its mode is "test" (not a dev server made in a
      // test, and not `vite build --mode test`).
      testing = config.mode === "test" && process.env["VITEST"] !== undefined;
      routeFiles = reactRouterRouteFiles(config);
      // `TYPEDINTL_DEBUG_ROUTES=1`: each route's reads, as the plugin hands them to the route.
      logger = process.env["TYPEDINTL_DEBUG_ROUTES"] === undefined ? undefined : config.logger;
    },

    buildStart() {
      walkers.reset();
    },

    watchChange() {
      if (!serving) return;
      walkers.reset();
      invalidateHoisting(this, hoisting);
    },

    // oxlint-disable-next-line typescript/no-deprecated -- Vite 6 and 7 call it; Rolldown keeps no module between builds
    shouldTransformCachedModule: hoistAgain,

    transform: {
      filter: transformFilter(loaders),
      async handler(code, id) {
        const hoistContext = serving
          ? devWalkContextOf(this.environment, testing, unwalked)
          : buildWalkContext(this);
        const found = routeOf(this, code, id, { serving, testing, routeFiles, unwalked });
        let parsed: ReturnType<typeof parseSync> | undefined;
        const parse = () => (parsed ??= parseSync(`${cleanModuleId(id)}.js`, code, { lang: "js" }));
        const requests =
          hoistContext !== undefined && DYNAMIC_IMPORT_RE.test(code)
            ? literalImports(parse().module.dynamicImports, code, testing)
            : [];
        const module = { id, code, program: () => parse().program };
        const calls = hoistContext === undefined ? [] : await loaders.check(this, module, requests);
        if (requests.length === 0 && found === undefined) return null;
        await host.ready();
        const { reached, importsOf, exportReads } = walkers.of(this.environment.name);
        const walkIn = walkInOf(reached, index, testing);
        const own = staticImportsOf(this, id, parse().module);
        // Only a walk that meets this module awaits it. Otherwise nothing would handle a rejection
        // (a dev server that closes meanwhile rejects each `resolve`), and Node ends a process on one.
        own.catch(() => {});
        busy.set(id, own);
        try {
          const edits = createEdits(code, prologueEnd(parse().program));
          const list = listIn(this, edits, serving ? undefined : options.wordFiles, id);
          if (hoistContext !== undefined) {
            const target = { context: this, id, edits, list, waits: loaders.waits(calls) };
            await hoistImports(target, requests, walkIn(hoistContext));
          }
          if (found !== undefined) {
            if (serving) hoisting.add(id);
            const walks = { walkIn, importsOf, exportReads };
            await readRoute(this, { id, ...found }, walks, { edits, list, testing, logger });
          }
          const result = edits.result();
          if (result !== null && serving) hoisting.add(id);
          return result;
        } finally {
          // A transform of the same module that started since (after a change) keeps its own.
          if (busy.get(id) === own) busy.delete(id);
        }
      },
    },
  };
}

/**
 * A list of namespaces as code, for a module of a build: with words files, the namespaces that
 * have one in every locale are named by their files, the others by their handles.
 */
const listIn = (
  context: Parameters<WordLists["listed"]>[0],
  edits: Edits,
  wordFiles: WordLists | undefined,
  by: string,
): ListOf => {
  // The module's code is written again: what it listed before is not its lists.
  wordFiles?.unlisted(context.environment, by);
  return listedOf(context, edits, wordFiles, by);
};

const listedOf =
  (
    context: Parameters<WordLists["listed"]>[0],
    edits: Edits,
    wordFiles: WordLists | undefined,
    by: string,
  ): ListOf =>
  async (files) => {
    if (wordFiles === undefined) return edits.listOf(files);
    const defines = files.map((file) => `${DEFINE_PREFIX}${file}`);
    const { token, others } = await wordFiles.listed(context, defines, by);
    return edits.listOf(
      files.filter((file) => others.includes(`${DEFINE_PREFIX}${file}`)),
      token,
    );
  };

/** Hands a route module its reads (see {@link addRouteReads}), found by walking its imports. */
async function readRoute(
  context: Resolver & { readonly environment: Environment },
  found: NonNullable<ReturnType<typeof routeOf>> & { readonly id: string },
  walks: {
    readonly walkIn: (context: WalkContext) => (root: string) => Promise<string[]>;
    readonly importsOf: (context: WalkContext, id: string) => Promise<readonly string[]>;
    readonly exportReads: ReturnType<typeof createExportReads>;
  },
  out: {
    readonly edits: Edits;
    readonly list: ListOf;
    readonly testing: boolean;
    readonly logger: { readonly info: (message: string) => void } | undefined;
  },
): Promise<void> {
  const files = await routeReadsOf(context, found.id, found.route, {
    whole: walks.walkIn(found.walk),
    importsOf: (file: string) => walks.importsOf(found.walk, file),
    exportReads: walks.exportReads,
  });
  out.logger?.info(`[typedintl] ${context.environment.name} ${found.id}: ${describeReads(files)}`);
  const uses = usesHanded(found, files) ? await out.list(files.uses) : "";
  addRouteReads(
    out.edits,
    found.route,
    { ...files, uses },
    { testing: out.testing, server: found.server },
  );
}

/**
 * Whether a route is handed the namespaces of its components (`uses`): a TanStack route with
 * reads, in a browser's code. Only a browser waits for them.
 */
const usesHanded = (
  found: { readonly route: RouteAnalysis; readonly server: boolean | undefined },
  files: RouteFiles,
): boolean =>
  found.route.kind === "tanstack" &&
  found.route.route !== undefined &&
  found.server !== true &&
  files.reads.length > 0 &&
  files.uses.length > 0;

/** The namespace files a route's code outside components reads, and those of the rest of its module. */
interface RouteFiles {
  /** Every namespace file the route's code outside components reaches. */
  readonly reads: readonly string[];
  /** TanStack: by option (`undefined` when the options could not be read: all in `beforeLoad`). */
  readonly options?: Readonly<Partial<Record<TanstackOption, readonly string[]>>> | undefined;
  readonly uses: readonly string[];
}

/** A route's reads for a debug line. */
const describeReads = (files: RouteFiles): string =>
  files.options === undefined
    ? `reads ${files.reads.join(", ") || "nothing"}`
    : Object.entries(files.options)
        .map(([option, reads]) => `${option}: ${reads.join(", ") || "nothing"}`)
        .join("; ");

/**
 * The namespace files of a route's code outside components: each import it reaches is a namespace
 * (a use module), the exports it names of a module of the app (what they refer to, across modules:
 * `export-reads.ts`), or a whole module (a namespace import, a side-effect import, an `import()`,
 * a module that cannot be read by name), whose static imports are walked. The namespaces the rest
 * of the module reaches the same way (its components') are `uses`. Never more than the walk of
 * the whole route module.
 */
async function routeReadsOf(
  context: Resolver,
  id: string,
  route: RouteAnalysis,
  {
    whole: walk,
    importsOf,
    exportReads,
  }: {
    readonly whole: (root: string) => Promise<string[]>;
    readonly importsOf: (id: string) => Promise<readonly string[]>;
    readonly exportReads: ReturnType<typeof createExportReads>;
  },
): Promise<RouteFiles> {
  const all = await walk(id);
  if (route.specifiers === undefined || route.imports === undefined) {
    return { reads: all, uses: [] };
  }
  const host = {
    resolve: (source: string, importer: string) => context.resolve(source, importer),
    whole: walk,
    importsOf,
  };
  const cache = new Map<string, Promise<readonly string[]>>();
  const filesOf = async (
    specifier: string,
    names: readonly string[] | undefined,
  ): Promise<readonly string[]> => {
    const resolved = await context.resolve(specifier, id);
    if (resolved === null || Boolean(resolved.external)) return [];
    const used = fileOfUseModule(resolved.id);
    if (used !== undefined) return all.includes(used) ? [used] : [];
    if (!path.isAbsolute(resolved.id) || NODE_MODULES_RE.test(resolved.id)) return [];
    const files =
      names === undefined
        ? await walk(resolved.id)
        : await exportReads.filesOf(host, resolved.id, names);
    return files.filter((file) => all.includes(file));
  };
  const readsOf = async (imports: ReachedImports): Promise<string[]> => {
    const found = await Promise.all(
      [...imports].map(([specifier, names]) => {
        const key = `${specifier}\0${names?.toSorted().join("\0") ?? "*"}`;
        let files = cache.get(key);
        if (files === undefined) cache.set(key, (files = filesOf(specifier, names)));
        return files;
      }),
    );
    return [...new Set(found.flat())].toSorted();
  };
  const reads = await readsOf(route.imports);
  const options: Partial<Record<TanstackOption, readonly string[]>> = {};
  for (const option of [...TANSTACK_OPTIONS, "other"] as const) {
    const imports = route.optionImports?.[option];
    // oxlint-disable-next-line no-await-in-loop -- Each option shares the walks of the ones before.
    if (imports !== undefined) options[option] = await readsOf(imports);
  }
  const used = route.moduleImports === undefined ? all : await readsOf(route.moduleImports);
  return {
    reads,
    options: route.options === undefined ? undefined : options,
    uses: used.filter((file) => !reads.includes(file)),
  };
}

/** What a module's transform resolves its imports with. */
interface Resolver {
  readonly resolve: (
    source: string,
    importer: string,
  ) => Promise<{ id: string; external: unknown } | null>;
}

/** The runtime names that live on the internal entry. */
const INTERNAL_RUNTIME_RE = /^(?:routeReads|withReads|readsLoaded) as /u;

/**
 * Where a module's own prologue ends: after its hashbang and its directives (`"use client"`), which
 * must stay first. `0` for a module with neither.
 */
function prologueEnd(program: ReturnType<typeof parseSync>["program"]): number {
  let end = program.hashbang?.end ?? 0;
  for (const statement of program.body) {
    if (statement.type !== "ExpressionStatement" || typeof statement.directive !== "string") break;
    end = statement.end;
  }
  return end;
}

/**
 * A module's edits: its code, the namespace handles it imports, and the runtime it calls. The
 * imports it adds go at `importsAt` (the end of the prologue), or first when that is `0`.
 */
function createEdits(code: string, importsAt: number) {
  const output = new MagicString(code);
  const handles = new Map<string, string>();
  const runtime = new Set<string>();
  /** Whether the code names words files: it imports the module that reads them. */
  let grouped = false;
  /** The local name of a namespace's handle, numbered in the order the code first needs it. */
  const nameOf = (file: string): string => {
    let name = handles.get(file);
    if (name === undefined) {
      name = `__typedintl_ns${handles.size}`;
      handles.set(file, name);
    }
    return name;
  };
  /**
   * A list of namespaces as code: their handles, and what stands for the words files of the
   * others (`token`: the stems of the files, once chunks render).
   */
  const listOf = (files: readonly string[], token?: string): string => {
    const items = files.map((file) => nameOf(file));
    if (token !== undefined) {
      grouped = true;
      items.push(`__typedintl_group(${JSON.stringify(token)})`);
    }
    return `[${items.join(", ")}]`;
  };
  /** The transformed module, or `null` when nothing changed. */
  const result = (): { code: string; map: ReturnType<MagicString["generateMap"]> } | null => {
    if (runtime.size === 0) return null;
    const imports = [...handles].map(
      ([file, name]) => `import ${name} from ${JSON.stringify(`${DEFINE_PREFIX}${file}`)};\n`,
    );
    // The reads helpers are internal runtime (not public API), so they come from their own entry.
    const internal = [...runtime].filter((name) => INTERNAL_RUNTIME_RE.test(name));
    const names = [...runtime].filter((name) => !INTERNAL_RUNTIME_RE.test(name));
    const lines = [
      ...(names.length === 0
        ? []
        : [`import { ${names.join(", ")} } from ${JSON.stringify(NAMESPACE_SPECIFIER)};\n`]),
      ...(internal.length === 0
        ? []
        : [`import { ${internal.join(", ")} } from ${JSON.stringify(INTERNAL_SPECIFIER)};\n`]),
    ];
    if (grouped)
      imports.push(`import { group as __typedintl_group } from ${JSON.stringify(GROUPS_ID)};\n`);
    const added = `${lines.join("")}${imports.join("")}`;
    if (importsAt === 0) output.prepend(added);
    else output.appendLeft(importsAt, `\n${added}`);
    return { code: output.toString(), map: output.generateMap({ hires: "boundary" }) };
  };
  return { code, output, runtime, nameOf, listOf, result };
}

type Edits = ReturnType<typeof createEdits>;

/** A list of namespaces as code (see `listOf` of {@link createEdits}), for the build it is in. */
type ListOf = (files: readonly string[]) => Promise<string> | string;

/**
 * Starts the namespaces each `import()` reaches beside it: `(preload([...]), import(...))`. One that
 * `waits` (in a `loaderFunctions` call) also resolves once they loaded:
 * `loadWithWords(() => (preload([...]), import(...)))`.
 */
async function hoistImports(
  {
    context,
    id,
    edits,
    waits,
    list,
  }: {
    readonly context: Resolver;
    readonly id: string;
    readonly edits: Edits;
    readonly waits: (start: number) => boolean;
    readonly list: ListOf;
  },
  requests: readonly {
    readonly start: number;
    readonly end: number;
    readonly moduleRequest: { readonly start: number; readonly end: number };
  }[],
  walk: (root: string) => Promise<string[]>,
): Promise<void> {
  for (const entry of requests) {
    const specifier = edits.code.slice(entry.moduleRequest.start + 1, entry.moduleRequest.end - 1);
    // oxlint-disable-next-line no-await-in-loop -- Handle names are numbered in import order.
    const resolved = await context.resolve(specifier, id);
    if (resolved === null || resolved.external === true) continue;
    // oxlint-disable-next-line no-await-in-loop -- Each walk may share modules with the one before.
    const files = await walk(resolved.id);
    if (files.length === 0) continue;
    // oxlint-disable-next-line no-await-in-loop -- Handle names are numbered in import order.
    const preload = `(__typedintl_preload(${await list(files)}), `;
    edits.runtime.add("preloadNamespaces as __typedintl_preload");
    if (waits(entry.start)) {
      edits.output.prependLeft(entry.start, `__typedintl_loadWithWords(() => ${preload}`);
      // The namespaces a group of words files holds load once the module defined them.
      // Those of this import alone: another page's words hold nothing back.
      const groups = [...preload.matchAll(/__typedintl_group\(("[^"]*")\)/gu)].map(
        (found) => found[1] ?? "",
      );
      const settled =
        groups.length > 0 ? `.then(__typedintl_group.settled(${groups.join(", ")}))` : "";
      edits.output.appendRight(entry.end, `)${settled})`);
      edits.runtime.add("loadWithWords as __typedintl_loadWithWords");
    } else {
      edits.output.prependLeft(entry.start, preload);
      edits.output.appendRight(entry.end, ")");
    }
  }
}

/** What a route module's transform is for. */
interface RouteMode {
  readonly testing: boolean;
  /** `true` for a server bundle, `false` for a browser one, `undefined` under Vitest (both). */
  readonly server: boolean | undefined;
}

/**
 * Hands a route its reads. TanStack's `Route` goes through `routeReads`, with the reads of each
 * option (all in `beforeLoad` when its options could not be read). React Router's loaders and
 * actions go through `withReads`: each export's declaration loses `export` (or its `export { }`
 * specifier names the wrapper), the wrapper takes the name; in a browser bundle its reads also
 * start as the module evaluates, so `meta` finds them sooner. Under Vitest, a test reads the
 * route's code without a router: its words load as the module is imported.
 */
function addRouteReads(
  edits: Edits,
  route: RouteAnalysis,
  files: Omit<RouteFiles, "uses"> & {
    /** The route's `uses`, as code (`""` for none). */ readonly uses: string;
  },
  mode: RouteMode,
): void {
  if (files.reads.length === 0) return;
  const list = (reads: readonly string[]): string =>
    `[${reads.map((file) => edits.nameOf(file)).join(", ")}]`;
  const reads = list(files.reads);
  const lines: string[] = [];
  if (route.kind === "tanstack" && route.route !== undefined) {
    const byOption = Object.entries(files.options ?? { beforeLoad: files.reads })
      .filter(([, optionReads]) => optionReads.length > 0)
      .map(([option, optionReads]) => `${option}: ${list(optionReads)}`);
    const uses = files.uses === "" ? "" : `, ${files.uses}`;
    edits.runtime.add("routeReads as __typedintl_routeReads");
    lines.push(`__typedintl_routeReads(${route.route}, { ${byOption.join(", ")} }${uses});`);
  }
  for (const [at, entry] of (route.wrap ?? []).entries()) {
    const wrapper = `__typedintl_route${at}`;
    edits.runtime.add("withReads as __typedintl_withReads");
    lines.push(`const ${wrapper} = __typedintl_withReads(${entry.local}, ${reads});`);
    if (entry.specifier) {
      edits.output.overwrite(entry.cut[0], entry.cut[1], `${wrapper} as ${entry.name}`);
    } else {
      edits.output.remove(entry.cut[0], entry.cut[1]);
      lines.push(`export { ${wrapper} as ${entry.name} };`);
    }
  }
  if (route.kind === "react-router" && mode.server === false) {
    edits.runtime.add("preloadNamespaces as __typedintl_preload");
    lines.push(`__typedintl_preload(${reads});`);
  }
  if (mode.testing) {
    edits.runtime.add("readsLoaded as __typedintl_readsLoaded");
    lines.push(`await __typedintl_readsLoaded(${reads});`);
  }
  if (lines.length > 0) edits.output.append(`\n${lines.join("\n")}\n`);
}
