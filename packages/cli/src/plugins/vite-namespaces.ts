import { createHash } from "node:crypto";
import path from "node:path";
import { MagicString } from "magic-string";
import { parseSync, Visitor } from "oxc-parser";
import type { Environment, Plugin, ViteDevServer } from "vite";
import { cleanModuleId } from "../precompile/transform.js";
import { escapeControls } from "../terminal-text.js";
import {
  DEFINE_PREFIX,
  NAMESPACE_SPECIFIER,
  USE_PREFIX,
  WORDS_QUERY,
  bundledCode,
  defineCode,
  fileOfUseModule,
  moduleIdOfUse,
  startCode,
  type IndexedModule,
  type NamespaceFiles,
  type NamespaceHost,
  type NamespaceIndex,
} from "./namespace-index.js";
import { inlineRuntimeIntoWords } from "./vite-runtime.js";
import { COMPILED_WORDS_LOADER_ID, WORDS_LOADER_ID, WORDS_LOADER_RE } from "./vite-words.js";

export {
  DEFINE_PREFIX,
  USE_PREFIX,
  NamespaceIndex,
  namespaceId,
  type NamespaceHost,
} from "./namespace-index.js";
export { chunksPlugin, wordFilesPlugin } from "./vite-word-files.js";
export { wordsPlugin } from "./vite-words.js";
export { WORDS_QUERY } from "./namespace-index.js";

/** Writes the definitions whose words are files: `wordFilesPlugin` (vite-word-files.ts). */
export interface FiledDefinitions {
  readonly definition: (
    context: {
      readonly environment: Environment;
      load(options: { id: string }): Promise<{ readonly code: string | null }>;
      addWatchFile(file: string): void;
      warn(message: string): void;
      error(message: string): never;
    },
    define: string,
    files: NamespaceFiles,
    loaded: string,
  ) => Promise<string | undefined>;
  /** A definition is written as code after all (its namespace is a bundled one). */
  readonly forget: (define: string) => void;
}

const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const VIRTUAL_RE = /^\0typedintl-(?:ns|def):/u;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(/u;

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

const HTML_RE = /\.html?$/u;

/** Marks an id that names a catalog file itself, never its namespace (see relatedPlugin). */
const WATCH_QUERY = "?typedintl-watch";

/** Rollup's `isExternal` (Rolldown's module info has none: its ids are absolute anyway). */

const isExternalModule = (info: object | null): boolean =>
  info !== null && Reflect.get(info, "isExternal") === true;

/**
 * A file added or removed while serving: the catalog listing is read again, and when the file is
 * (or was) a catalog module, every namespace definition is built again and the page reloads, as
 * its loaders changed.
 */
async function relist(index: NamespaceIndex, server: ViteDevServer, file: string): Promise<void> {
  const before = await index.moduleAt(file);
  index.reset();
  const after = await index.moduleAt(file);
  if (before === undefined && after === undefined) return;
  for (const module of server.moduleGraph.idToModuleMap.values()) {
    if (module.id?.startsWith(DEFINE_PREFIX) === true) server.moduleGraph.invalidateModule(module);
  }
  server.ws.send({ type: "full-reload" });
}

/**
 * A file edited while serving: what was read of it is forgotten. When `{ bundled: true }` was written
 * or removed, the namespace becomes another kind of module, so the page reloads.
 */
async function edited(index: NamespaceIndex, server: ViteDevServer, file: string): Promise<void> {
  const before = index.known(file);
  index.changed(file);
  if (before === undefined) return;
  const [was, is] = await Promise.all([before, index.isBundled(file)]);
  if ((was === "bundled") === is) return;
  for (const module of server.moduleGraph.idToModuleMap.values()) {
    if (module.id?.startsWith(DEFINE_PREFIX) === true) server.moduleGraph.invalidateModule(module);
  }
  server.ws.send({ type: "full-reload" });
}

/**
 * The language files `vite build --watch` saw removed, until they are back. No module imports one
 * then, so Rollup stops watching it (Vite 6 and 7): each build watches it again, so writing it back
 * starts a build, and says which language it lacks.
 */
function removedFiles(index: Pick<NamespaceIndex, "listedAt">): {
  readonly changed: (file: string, event: string) => void;
  readonly watch: (build: { addWatchFile(id: string): void; warn(message: string): void }) => void;
} {
  const removed = new Map<string, IndexedModule>();
  return {
    changed: (file, event) => {
      const listed = event === "delete" ? index.listedAt(file) : undefined;
      if (listed === undefined) removed.delete(file);
      else removed.set(file, listed);
    },
    watch: (build) => {
      for (const [file, { module }] of removed) {
        build.addWatchFile(file);
        build.warn(
          escapeControls(
            `[typedintl] ${module.rel} was removed: this build has no "${module.locale}" words of namespace "${module.namespace}" until it is back.`,
          ),
        );
      }
    },
  };
}

/** A dev server lists the catalogs again when a file comes or goes, and reloads an edited one. */
function watchLanguageFiles(index: NamespaceIndex, server: ViteDevServer): void {
  const listed = (file: string): void => {
    void relist(index, server, path.resolve(file));
  };
  server.watcher.on("add", listed);
  server.watcher.on("unlink", listed);
  server.watcher.on("change", (file) => {
    void edited(index, server, path.resolve(file));
  });
}

/**
 * Resolves each import of a default-locale catalog module (from code that is not a catalog) to a
 * namespace handle built in memory: the module's id and a loader per locale. Nothing is written.
 */
export function namespacesPlugin(
  index: NamespaceIndex,
  registers: (environment: Pick<Environment, "config">, file: string) => Promise<boolean> = () =>
    Promise.resolve(false),
  inFiles?: FiledDefinitions,
): Plugin {
  let serving = false;
  const removed = removedFiles(index);
  return {
    name: "typedintl:namespaces",
    enforce: "pre",

    configResolved(config) {
      serving = config.command === "serve";
    },

    async buildStart() {
      for (const problem of (await index.load()).problems) this.warn(escapeControls(problem));
      removed.watch(this);
    },

    // `vite build --watch`: what was read of the file is read again, and the listing with it (a
    // file that is gone, or one written since). A dev server's own watcher does this below.
    watchChange(id, { event }) {
      if (serving) return;
      const file = path.resolve(cleanModuleId(id));
      removed.changed(file, event);
      index.changed(file);
      index.reset();
    },

    configureServer(server) {
      watchLanguageFiles(index, server);
    },

    resolveId: {
      filter: { id: { exclude: [/^\0(?!typedintl-)/u, /^node:/u] } },
      async handler(source, importer, options) {
        if (VIRTUAL_RE.test(source) || WORDS_LOADER_RE.test(source)) return source;
        // A dependency on the file itself (see relatedPlugin), not on its namespace.
        if (source.endsWith(WATCH_QUERY)) return source.slice(0, -WATCH_QUERY.length);
        if (importer === undefined || VIRTUAL_RE.test(importer)) return null;
        if (NODE_MODULES_RE.test(importer)) return null;
        // A page's own import, or a server asked for a module with no importer (Vite then names
        // `<root>/index.html`): a URL or file, never a component's import of its words.
        if (HTML_RE.test(cleanModuleId(importer))) return null;
        // Only an import that can name a namespace is resolved here: every other one resolves once,
        // as if this hook were not here (Vite decides SSR externals in its own resolution).
        if (!(await index.candidateNames()).has(specifierTail(source))) return null;
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        // Under `vite dev` a resolution carries no `external` field: only a set one (`true`,
        // "absolute", "relative") is external.
        if (resolved === null || Boolean(resolved.external)) return null;
        const file = resolved.id;
        if (cleanModuleId(file) !== file) return null;
        if ((await index.namespaceOf(file, cleanModuleId(importer))) === undefined) return null;
        return moduleIdOfUse(file, cleanModuleId(importer));
      },
    },

    load: {
      filter: { id: VIRTUAL_RE },
      async handler(id) {
        const used = fileOfUseModule(id);
        if (used !== undefined) return startCode(`${DEFINE_PREFIX}${used}`);
        if (!id.startsWith(DEFINE_PREFIX)) return null;
        const file = id.slice(DEFINE_PREFIX.length);
        const found = await index.moduleAt(file);
        const files = found === undefined ? undefined : (await index.load()).byId.get(found.id);
        if (files === undefined) {
          return this.error(
            escapeControls(`[typedintl] ${file} is no longer a catalog module of the config`),
          );
        }
        this.addWatchFile(file);
        await index.used(file, files.id);
        // Each locale's words under a URL of their own (see WORDS_QUERY): for the default
        // locale that file is also the namespace, and the words modules import nothing (see
        // vite-words.ts).
        const loaded = (await registers(this.environment, file))
          ? COMPILED_WORDS_LOADER_ID
          : WORDS_LOADER_ID;
        // An edited file of a bundled namespace updates the modules that import it, like code: one
        // may have read the words (`bundledWords`) as it evaluated.
        if (await index.isBundled(file)) {
          inFiles?.forget(id);
          return bundledCode(files, { specifierOf: wordsOf, loaded });
        }
        // A build writes the words into files, where it can (see vite-word-files.ts).
        const filed = serving ? undefined : await inFiles?.definition(this, id, files, loaded);
        if (filed !== undefined) return filed;
        const code = defineCode(files, wordsOf, undefined, loaded);
        // An edited locale file updates this module: defined again, its namespace reloads in
        // place where it had loaded (no page reload, no state lost).
        return serving ? `${code}\nif (import.meta.hot) import.meta.hot.accept();` : code;
      },
    },
  };
}

/** A locale's words under a URL of their own. */
const wordsOf = (file: string): string => `${file}${WORDS_QUERY}`;

/** `files` without those of bundled namespaces, whose words are in the code already. */
async function withoutBundled(
  files: readonly string[],
  index: Pick<NamespaceIndex, "isBundled">,
): Promise<string[]> {
  const bundled = await Promise.all(files.map((file) => index.isBundled(file)));
  return files.filter((_, at) => bundled[at] !== true);
}

/**
 * The last path segment of an import specifier, without its query or extension: what
 * {@link NamespaceIndex.candidateNames} holds of a namespace's specifiers.
 */
export function specifierTail(source: string): string {
  const bare = source.replace(/[?].*$/su, "");
  const last = bare.slice(bare.lastIndexOf("/") + 1);
  return last.replace(/\.[cm]?[jt]sx?$/u, "");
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
    DYNAMIC_IMPORT_RE.test(code) && !NODE_MODULES_RE.test(id) && !id.startsWith("\0") ? true : null,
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
  /** The modules whose code hoists (dev): served again after a change, their graph may differ. */
  const hoisting = new Set<string>();
  return {
    name: "typedintl:hoist-namespaces",
    enforce: "post",

    configResolved(config) {
      serving = config.command === "serve";
      // Vitest's own server (a dev server made in a test is not one).
      testing = config.mode === "test";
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
      filter: { code: DYNAMIC_IMPORT_RE, id: { exclude: [NODE_MODULES_RE, /^\0/u] } },
      async handler(code, id) {
        const context = serving
          ? devWalkContextOf(this.environment, testing)
          : buildWalkContext(this);
        if (context === undefined) return null;
        await host.ready();
        const result = parseSync(`${cleanModuleId(id)}.js`, code, { lang: "js" });
        const requests = literalImports(result.module.dynamicImports, code, testing);
        if (requests.length === 0) return null;
        const { reached } = walker;
        const own = staticImportsOf(this, id, result.module);
        busy.set(id, own);
        try {
          const output = new MagicString(code);
          const handles = new Map<string, string>();
          let hoisted = false;
          for (const entry of requests) {
            const specifier = code.slice(
              entry.moduleRequest.start + 1,
              entry.moduleRequest.end - 1,
            );
            // oxlint-disable-next-line no-await-in-loop -- Handle names are numbered in import order.
            const resolved = await this.resolve(specifier, id);
            if (resolved === null || resolved.external === true) continue;
            // oxlint-disable-next-line no-await-in-loop -- Each walk may share modules with the one before.
            const files = await hoistedFiles(reached(context, resolved.id), index, testing);
            if (files.length === 0) continue;
            const names = files.map((file) => {
              let name = handles.get(file);
              if (name === undefined) {
                name = `__typedintl_ns${handles.size}`;
                handles.set(file, name);
              }
              return name;
            });
            output.prependLeft(entry.start, `(__typedintl_preload([${names.join(", ")}]), `);
            output.appendRight(entry.end, ")");
            hoisted = true;
          }
          if (!hoisted) return null;
          if (serving) hoisting.add(id);
          const imports = [...handles].map(
            ([file, name]) => `import ${name} from ${JSON.stringify(`${DEFINE_PREFIX}${file}`)};\n`,
          );
          output.prepend(
            `import { preloadNamespaces as __typedintl_preload } from ${JSON.stringify(NAMESPACE_SPECIFIER)};\n${imports.join("")}`,
          );
          return { code: output.toString(), map: output.generateMap({ hires: "boundary" }) };
        } finally {
          // A transform of the same module that started since (after a change) keeps its own.
          if (busy.get(id) === own) busy.delete(id);
        }
      },
    },
  };
}

/** What the chunk grouping reads of a module. */
interface ChunkModuleInfo {
  readonly isEntry: boolean;
  readonly importers: readonly string[];
  readonly dynamicImporters: readonly string[];
}

/**
 * The entry points (entries and `import()` targets) whose static graph uses the namespace defined
 * by `define` (through the modules an import of its catalog resolves to; a hoisting importer
 * imports the definition, never those, so it does not count). Unlike code, a namespace the entry
 * also uses is not moved into the entry's group: a file-routed app's entry holds every route's
 * loader, so that would put every page's words in one chunk. An extra request costs less than
 * another page's words.
 */
export function entryPointsOf(
  define: string,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): string[] {
  const users = (getModuleInfo(define)?.importers ?? []).filter((id) => id.startsWith(USE_PREFIX));
  const out = new Set<string>();
  const seen = new Set<string>();
  const queue = [...users];
  while (queue.length > 0) {
    const id = queue.pop() ?? "";
    if (seen.has(id)) continue;
    seen.add(id);
    const info = getModuleInfo(id);
    if (info === null) continue;
    if (info.isEntry || info.dynamicImporters.length > 0) out.add(id);
    queue.push(...info.importers);
  }
  return [...out].toSorted();
}

/**
 * The chunk group of a catalog module: one chunk per locale for the namespaces used by the same
 * set of entry points (`typedintl-<locale>-<hash>`), so a page's words arrive in one request per
 * locale without configuration. `null` for any other module. For one module graph (one output):
 * the entry points of each namespace definition are read once, for all of its locales. The hash
 * is short (6 hex digits): every loader in the entry names its chunk, so each digit costs the entry
 * bytes, and two sets of entry points that share one only share a chunk.
 */
export function createWordsGrouping(
  index: Pick<NamespaceIndex, "catalogOf">,
): (id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null) => string | null {
  const pointsOf = new Map<string, readonly string[]>();
  return (id, getModuleInfo) => {
    if (id.startsWith("\0")) return null;
    const module = index.catalogOf(id);
    if (module === undefined) return null;
    const defines = (getModuleInfo(id)?.dynamicImporters ?? []).filter((importer) =>
      importer.startsWith(DEFINE_PREFIX),
    );
    const points = new Set(
      defines.flatMap((define) => {
        let found = pointsOf.get(define);
        if (found === undefined)
          pointsOf.set(define, (found = entryPointsOf(define, getModuleInfo)));
        return found;
      }),
    );
    if (points.size === 0) return null;
    const hash = createHash("sha256")
      .update([...points].toSorted().join("\n"))
      .digest("hex")
      .slice(0, 6);
    return `typedintl-${module.locale}-${hash}`;
  };
}

/**
 * The chunk of the modules the catalog modules import (`defineMessages`, `trustedCatalog`: the
 * runtime), with `manualChunks`. Rollup moves a named module's unclaimed static imports into its
 * chunk, so unnamed they would land in the first words chunk, and every page (the entry included)
 * would load that chunk, and through it every locale's, to get the runtime.
 */
export const RUNTIME_CHUNK = "typedintl-runtime";

type ManualChunks = (
  id: string,
  meta: { getModuleInfo: (id: string) => ChunkModuleInfo | null },
) => string | null | undefined | void;

/**
 * Puts each catalog module in its words chunk (see {@link createWordsGrouping}), in builds: a
 * Rolldown `codeSplitting` group (Vite 8), else `manualChunks` (Rollup, Vite 6 and 7). An app's
 * own function `manualChunks` still decides every other module; ours wins for the namespace
 * catalog modules it has a group for, even when theirs names them. An object `manualChunks`
 * (Rollup) is left alone, without words grouping: each words module is then its own chunk.
 */
export function groupingPlugin(index: NamespaceIndex): Plugin {
  /** A library build keeps its entries' exports exactly: no group may move modules around it. */
  let strict = false;
  /** An object `manualChunks` leaves the words that stay code ungrouped: said when there are some. */
  let ungrouped = false;
  return {
    name: "typedintl:group-words",
    apply: "build",

    options(options) {
      strict = Reflect.get(options, "preserveEntrySignatures") === "strict";
      return null;
    },

    async buildStart() {
      await index.load();
    },

    outputOptions(options) {
      if (strict) return null;
      // One per output: its memo is of this build's module graph.
      const group = createWordsGrouping(index);
      const theirs: unknown = Reflect.get(options, "manualChunks");
      const rolldown = this.meta.rolldownVersion !== undefined;
      if (theirs !== undefined || !rolldown) {
        if (theirs !== undefined && typeof theirs !== "function") {
          ungrouped = true;
          return null;
        }
        const user = theirs;
        const manualChunks: ManualChunks = (id, meta) => {
          const ours = group(id, meta.getModuleInfo);
          if (typeof ours === "string") return ours;
          if (typeof user === "function") {
            const theirChunk: unknown = Reflect.apply(user, undefined, [id, meta]);
            if (typeof theirChunk === "string") return theirChunk;
          }
          // Named, what the words import cannot follow them into their chunks (see RUNTIME_CHUNK).
          const importers = meta.getModuleInfo(id)?.importers ?? [];
          return importers.some((importer) => index.catalogOf(importer) !== undefined)
            ? RUNTIME_CHUNK
            : undefined;
        };
        // Rollup's option (Vite 6 and 7), and an app's own on Rolldown, where it is deprecated.
        return { ...options, ["manualChunks" as string]: manualChunks };
      }
      const current = options.codeSplitting;
      if (current === false) return null;
      const groups = typeof current === "object" ? (current.groups ?? []) : [];
      return {
        ...options,
        codeSplitting: {
          ...(typeof current === "object" ? current : {}),
          groups: [
            {
              debugName: "typedintl words",
              // Only the catalog modules: what they import (typedintl) stays with the code.
              includeDependenciesRecursively: false,
              name: (id, context) => group(id, (module) => context.getModuleInfo(module)),
              priority: Number.MAX_SAFE_INTEGER,
            },
            ...groups,
          ],
        },
      };
    },

    // Rolldown: grouped words chunks get their own copy of its runtime (see vite-runtime.ts).
    generateBundle(_options, bundle) {
      if (!strict && this.meta.rolldownVersion !== undefined) inlineRuntimeIntoWords(bundle);
      // In an app build only the words that are more than plain data are chunks (the others are
      // words files, see vite-word-files.ts).
      const code = Object.values(bundle).some(
        (file) =>
          file.type === "chunk" &&
          file.moduleIds.some((id) => !id.startsWith("\0") && index.catalogOf(id) !== undefined),
      );
      if (ungrouped && code) {
        this.warn(
          "[typedintl] output.manualChunks is an object: the words that stay code are each in " +
            "a chunk of their own (use a function to keep them grouped by page).",
        );
      }
    },
  };
}

/**
 * Under Vitest, the files of every locale of each namespace a module imports are its dependencies
 * (`addWatchFile`): a namespace module resolves to a module built in memory, which Vitest's module
 * graph walk does not enter, so `vitest related <locale file>` and its watch mode would not find
 * the tests that use those words. Not while serving an app: the dev server updates a namespace in
 * place on an edit, which an importer's dependency on the file would turn into its own update.
 */
export function relatedPlugin(index: NamespaceIndex): Plugin {
  let testing = false;
  return {
    name: "typedintl:related",
    enforce: "post",
    apply: "serve",

    configResolved(config) {
      testing = config.mode === "test";
    },

    transform: {
      filter: { id: { exclude: [NODE_MODULES_RE, /^\0/u] } },
      async handler(code, id) {
        if (!testing) return null;
        const names = await index.candidateNames();
        if (names.size === 0) return null;
        const { module, errors } = parseSync(`${cleanModuleId(id)}.js`, code, { lang: "js" });
        if (errors.length > 0) return null;
        const specifiers = new Set(module.staticImports.map((entry) => entry.moduleRequest.value));
        for (const statement of module.staticExports) {
          for (const entry of statement.entries) {
            if (entry.moduleRequest !== null) specifiers.add(entry.moduleRequest.value);
          }
        }
        const indexed = await index.load();
        for (const specifier of specifiers) {
          if (!names.has(specifierTail(specifier))) continue;
          // oxlint-disable-next-line no-await-in-loop -- Few imports name a namespace.
          const resolved = await this.resolve(specifier, id);
          const used = resolved === null ? undefined : fileOfUseModule(resolved.id);
          if (used === undefined) continue;
          // oxlint-disable-next-line no-await-in-loop -- As above.
          const found = await index.moduleAt(used);
          const files = found === undefined ? undefined : indexed.byId.get(found.id);
          // The default locale's file is the namespace module itself: marked, it resolves to the
          // file (see namespacesPlugin), not to the namespace.
          for (const file of files?.locales.values() ?? [])
            this.addWatchFile(`${file}${WATCH_QUERY}`);
        }
        return null;
      },
    },
  };
}
