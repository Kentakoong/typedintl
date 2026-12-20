import path from "node:path";
import { MagicString } from "magic-string";
import { parseSync, Visitor } from "oxc-parser";
import type { Environment, Plugin } from "vite";
import { cleanModuleId } from "../precompile/transform.js";
import {
  DEFINE_PREFIX,
  NAMESPACE_SPECIFIER,
  fileOfUseModule,
  type NamespaceHost,
  type NamespaceIndex,
} from "./namespace-index.js";
import { analyzeRoute, type RouteAnalysis } from "./route-reads.js";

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
): WalkContext | undefined {
  if (!testing && environment.config.consumer !== "client") return undefined;
  return isDevEnvironment(environment) ? devWalkContext(environment) : undefined;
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
 * back to ids by the module graph.
 */
function devWalkContext(environment: DevEnvironmentLike): WalkContext {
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
    external: () => false,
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
): WalkContext | undefined {
  if (!serving) return buildWalkContext(context);
  return isDevEnvironment(context.environment) ? devWalkContext(context.environment) : undefined;
}

/** Whether a transform is for a server bundle; `undefined` under Vitest, which runs both. */
const serverBundle = (
  context: { readonly environment: { readonly config: { readonly consumer: string } } },
  testing: boolean,
): boolean | undefined => (testing ? undefined : context.environment.config.consumer === "server");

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
export function hoistPlugin(host: NamespaceHost, index: Pick<NamespaceIndex, "isBundled">): Plugin {
  /**
   * The static imports of each module whose transform is running, for the walks that reach it (the
   * server would wait for that transform). The plugin's, not a walker's: a transform that started
   * before a file change is still running after it, and a walk after the change may reach it.
   */
  const busy = new Map<string, Promise<readonly string[]>>();
  let walker = createWalker(busy);
  let serving = false;
  let testing = false;
  /** Whether the app uses React Router's Vite plugin: its route modules need not import it. */
  let reactRouter = false;
  /** The modules whose code hoists (dev): served again after a change, their graph may differ. */
  const hoisting = new Set<string>();
  return {
    name: "typedintl:hoist-namespaces",
    enforce: "post",

    configResolved(config) {
      serving = config.command === "serve";
      // Vitest's own server (a dev server made in a test is not one).
      testing = config.mode === "test";
      // A config made by hand (a test's) may have no plugins.
      reactRouter = (config.plugins ?? []).some((plugin) => plugin.name.startsWith("react-router"));
    },

    buildStart() {
      walker = createWalker(busy);
    },

    watchChange() {
      if (!serving) return;
      walker = createWalker(busy);
      invalidateHoisting(this, hoisting);
    },

    // oxlint-disable-next-line typescript/no-deprecated -- Vite 6 and 7 call it; Rolldown keeps no module between builds
    shouldTransformCachedModule: hoistAgain,

    transform: {
      filter: { code: TRANSFORM_RE, id: { exclude: [NODE_MODULES_RE, /^\0/u] } },
      async handler(code, id) {
        const hoistContext = serving
          ? devWalkContextOf(this.environment, testing)
          : buildWalkContext(this);
        const routeContext = routeWalkContext(this, serving);
        const route =
          routeContext !== undefined && ROUTE_RE.test(code)
            ? analyzeRoute(code, id, { reactRouter, server: serverBundle(this, testing) })
            : undefined;
        let parsed: ReturnType<typeof parseSync> | undefined;
        const parse = () => (parsed ??= parseSync(`${cleanModuleId(id)}.js`, code, { lang: "js" }));
        const requests =
          hoistContext !== undefined && DYNAMIC_IMPORT_RE.test(code)
            ? literalImports(parse().module.dynamicImports, code, testing)
            : [];
        if (requests.length === 0 && route === undefined) return null;
        await host.ready();
        const { reached } = walker;
        const walkIn =
          (context: WalkContext) =>
          (root: string): Promise<string[]> =>
            hoistedFiles(reached(context, root), index, testing);
        const own = staticImportsOf(this, id, parse().module);
        busy.set(id, own);
        try {
          const edits = createEdits(code);
          if (hoistContext !== undefined) {
            await hoistImports({ context: this, id, edits }, requests, walkIn(hoistContext));
          }
          if (route !== undefined && routeContext !== undefined) {
            const files = await routeReadsOf(this, id, route, walkIn(routeContext));
            addRouteReads(edits, route, files, testing);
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

/** The namespace files a route's code outside components reads, and those of the rest of its module. */
interface RouteFiles {
  readonly reads: readonly string[];
  readonly uses: readonly string[];
}

/**
 * The namespace files of a route's code outside components: each import it reaches is a namespace
 * (a use module) or a module whose static imports are walked. The rest of the module's namespaces
 * (its components') are `uses`.
 */
async function routeReadsOf(
  context: Resolver,
  id: string,
  route: RouteAnalysis,
  walk: (root: string) => Promise<string[]>,
): Promise<RouteFiles> {
  const all = await walk(id);
  if (route.specifiers === undefined) return { reads: all, uses: [] };
  const reads = new Set<string>();
  await Promise.all(
    route.specifiers.map(async (specifier) => {
      const resolved = await context.resolve(specifier, id);
      if (resolved === null || Boolean(resolved.external)) return;
      const used = fileOfUseModule(resolved.id);
      if (used !== undefined) {
        if (all.includes(used)) reads.add(used);
        return;
      }
      if (!path.isAbsolute(resolved.id) || NODE_MODULES_RE.test(resolved.id)) return;
      for (const file of await walk(resolved.id)) reads.add(file);
    }),
  );
  const sorted = [...reads].toSorted();
  return { reads: sorted, uses: all.filter((file) => !reads.has(file)) };
}

/** What a module's transform resolves its imports with. */
interface Resolver {
  readonly resolve: (
    source: string,
    importer: string,
  ) => Promise<{ id: string; external: unknown } | null>;
}

/** A module's edits: its code, the namespace handles it imports, and the runtime it calls. */
function createEdits(code: string) {
  const output = new MagicString(code);
  const handles = new Map<string, string>();
  const runtime = new Set<string>();
  /** The local name of a namespace's handle, numbered in the order the code first needs it. */
  const nameOf = (file: string): string => {
    let name = handles.get(file);
    if (name === undefined) {
      name = `__typedintl_ns${handles.size}`;
      handles.set(file, name);
    }
    return name;
  };
  /** The transformed module, or `null` when nothing changed. */
  const result = (): { code: string; map: ReturnType<MagicString["generateMap"]> } | null => {
    if (runtime.size === 0) return null;
    const imports = [...handles].map(
      ([file, name]) => `import ${name} from ${JSON.stringify(`${DEFINE_PREFIX}${file}`)};\n`,
    );
    const names = [...runtime].join(", ");
    output.prepend(
      `import { ${names} } from ${JSON.stringify(NAMESPACE_SPECIFIER)};\n${imports.join("")}`,
    );
    return { code: output.toString(), map: output.generateMap({ hires: "boundary" }) };
  };
  return { code, output, runtime, nameOf, result };
}

type Edits = ReturnType<typeof createEdits>;

/** Starts the namespaces each `import()` reaches beside it: `(preload([...]), import(...))`. */
async function hoistImports(
  {
    context,
    id,
    edits,
  }: { readonly context: Resolver; readonly id: string; readonly edits: Edits },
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
    const names = files.map((file) => edits.nameOf(file));
    edits.output.prependLeft(entry.start, `(__typedintl_preload([${names.join(", ")}]), `);
    edits.output.appendRight(entry.end, ")");
    edits.runtime.add("preloadNamespaces as __typedintl_preload");
  }
}

/**
 * Hands a route its reads: TanStack's `Route` goes through `routeReads`, React Router's loaders
 * and actions through `withReads` (each export's declaration loses `export`, its wrapper takes the
 * name). Under Vitest, a test reads the route's code without a router: its words load as the
 * module is imported.
 */
function addRouteReads(
  edits: Edits,
  route: RouteAnalysis,
  files: RouteFiles,
  testing: boolean,
): void {
  if (files.reads.length === 0) return;
  const reads = `[${files.reads.map((file) => edits.nameOf(file)).join(", ")}]`;
  const lines: string[] = [];
  if (route.kind === "tanstack" && route.route !== undefined) {
    const uses = files.uses.map((file) => edits.nameOf(file));
    const rest = uses.length > 0 ? `, [${uses.join(", ")}]` : "";
    edits.runtime.add("routeReads as __typedintl_routeReads");
    lines.push(`__typedintl_routeReads(${route.route}, ${reads}${rest});`);
  }
  for (const [at, entry] of (route.wrap ?? []).entries()) {
    edits.output.remove(entry.exportStart, entry.declarationStart);
    edits.runtime.add("withReads as __typedintl_withReads");
    lines.push(
      `const __typedintl_route${at} = __typedintl_withReads(${entry.name}, ${reads});`,
      `export { __typedintl_route${at} as ${entry.name} };`,
    );
  }
  if (testing) {
    edits.runtime.add("readsLoaded as __typedintl_readsLoaded");
    lines.push(`await __typedintl_readsLoaded(${reads});`);
  }
  if (lines.length > 0) edits.output.append(`\n${lines.join("\n")}\n`);
}
