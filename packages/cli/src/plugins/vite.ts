import { readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Environment, Plugin, ViteDevServer } from "vite";
import { isExcludedImporter } from "../precompile/redirect.js";
import {
  isUncoveredCatalog,
  loadBuildSetup,
  reachedConfigFiles,
  typedintlPackageDir,
  type BuildSetup,
  type TypedintlBuildOptions,
  projectOf,
} from "../precompile/setup.js";
import {
  CatalogTransformError,
  catalogGlobs,
  cleanModuleId,
  ICU_SPECIFIER,
  isCatalogModule,
  PRECOMPILED_SPECIFIER,
  RUNTIME_SPECIFIER,
  TRUST_SPECIFIER,
  transformCatalogModule,
  transformJsonCatalog,
} from "../precompile/transform.js";
import { normalizePosixPath } from "../project/source-provider.js";
import { escapeControls, trimEndOf } from "../terminal-text.js";
import {
  chunksPlugin,
  entryPointsOf,
  groupingPlugin,
  hoistPlugin,
  NamespaceIndex,
  namespacesPlugin,
  relatedPlugin,
  wordFilesPlugin,
  WORDS_QUERY,
  wordsPlugin,
} from "./vite-namespaces.js";

/** Options for {@link typedintl}. */
export interface TypedintlPluginOptions extends TypedintlBuildOptions {
  /**
   * The client build's output directory (relative to Vite's `root`), where a server build finds
   * the namespace chunks for `@typedintl/core/namespace/chunks`. Set it when the server is built by a
   * separate command with its own `build.outDir` (`vite build --outDir dist/client`, then
   * `vite build --ssr --outDir dist/server`).
   *
   * @default the `client` environment's `build.outDir`
   */
  readonly clientOutDir?: string | undefined;
  /**
   * Where a server build's words are. `"bundled"`: in the server's code, each locale of each
   * namespace a module of its own. `"client"`: nowhere in the server's code. The server reads, when
   * a request needs a namespace, the words file the client build wrote for the browser, and keeps
   * it in memory: through the reader the app sets where the server starts (`readWordsWith` of
   * `@typedintl/core/namespace`), or, in a Cloudflare Worker that sets none, from its static
   * assets binding. For a server with a size or module limit, and for any app that deploys its
   * client files where the server can read them. A namespace only the server uses, and a words
   * module that is more than plain data, stay code.
   *
   * `"auto"`: `"client"` for a build for Cloudflare Workers (an environment that resolves the
   * `workerd` condition, as `@cloudflare/vite-plugin` sets it) whose config names a static assets
   * binding (`"assets": { "binding": "ASSETS" }`), with nothing to write in the Worker;
   * `"bundled"` for any other server (Node). With `"client"` a server build with no client build
   * to read fails; with `"auto"` it keeps its words as code, and says so.
   *
   * @default "auto"
   */
  readonly serverWords?: "auto" | "bundled" | "client" | undefined;
}

const ICU_SPECIFIER_RE = /^@typedintl\/core\/syntax\/icu$/u;
const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const JSON_ID_RE = /\.json(?:$|\?)/u;
const MODULE_ID_RE = /\.[cm]?[jt]sx?(?:$|[?#])/u;
const REGEXP_META_RE = /[$()*+.?[\\\]^{|}]/gu;
const GLOB_META_RE = /[*?{[]/u;

/** Directory of a glob up to its first wildcard (`src/i18n/locales/` for `src/i18n/locales/{locale}/*.ts`). */
function globBase(glob: string): string {
  const wildcard = glob.search(GLOB_META_RE);
  const literal = wildcard === -1 ? glob : glob.slice(0, wildcard);
  return literal.slice(0, literal.lastIndexOf("/") + 1);
}

/** Hook `id` filters, narrowed to the catalog directories once the config is loaded. */
interface IdFilters {
  readonly modules: { include: RegExp[]; readonly exclude: RegExp };
  readonly json: { include: RegExp[]; readonly exclude: RegExp };
}

/**
 * Regexp source matching ids under the catalog base directory of `glob`, normalized as the CLI's
 * glob matcher reads it (`"/locales/*.json"` is `<root>/locales`).
 */
function catalogBase(root: string, glob: string): string {
  const dir = path.resolve(root, globBase(normalizePosixPath(glob))).replaceAll("\\", "/");
  return `${trimEndOf(dir, "/")}/`.replaceAll(REGEXP_META_RE, "\\$&");
}

/**
 * Ids under the catalogs' base directories with an extension the transform handles, so Vite and
 * Rolldown skip every other module without calling into the plugin. The handlers still check each
 * id exactly. Case-insensitive on Windows, where `C:\` and `c:\` name the same file.
 */
function catalogIdFilter(setup: BuildSetup, roots: readonly string[], extension: string): RegExp {
  const globs = catalogGlobs(setup.config);
  const bases = [
    ...roots.flatMap((root) => globs.map((glob) => catalogBase(root, glob))),
    // The other projects' catalogs: an app may import them, and they are precompiled the same.
    ...setup.projects.flatMap((project) =>
      catalogGlobs(project.config).map((glob) => catalogBase(project.root, glob)),
    ),
  ];
  const flags = process.platform === "win32" ? "iu" : "u";
  return new RegExp(`^\\0?(?:${bases.join("|")})[^?#]*\\.${extension}(?:$|[?#])`, flags);
}

/** The first listed catalog file the narrowed filters would skip, if any. */
function skippedCatalog(
  files: readonly string[],
  modules: RegExp,
  json: RegExp,
): string | undefined {
  return files.find((file) => {
    const id = file.replaceAll("\\", "/");
    if (JSON_ID_RE.test(id)) return !json.test(id);
    return MODULE_ID_RE.test(id) && !modules.test(id);
  });
}

const isInside = (dir: string, file: string): boolean =>
  file === dir || file.startsWith(`${dir}${path.sep}`) || file.startsWith(`${dir}/`);

function realOrSelf(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

interface PluginState {
  readonly options: TypedintlPluginOptions;
  setup: Promise<BuildSetup> | undefined;
  viteRoot: string;
  /** Running under Vitest: `@typedintl/core/syntax/icu` is only aliased with `precompile: true`. */
  testMode: boolean;
  packageDir: string | undefined;
  /** Root `setup` was loaded for (Vite's root, unless the `root` option is set). */
  setupRoot: string | undefined;
  warned: boolean;
  /** Debug lines for `buildStart` (why the hook filters stayed broad). */
  readonly notes: string[];
  readonly filters: IdFilters;
}

function ready(state: PluginState): Promise<BuildSetup> {
  if (state.setup === undefined) state.setupRoot = state.viteRoot;
  state.setup ??= loadBuildSetup(state.options, state.viteRoot).then((loaded) => {
    state.packageDir = typedintlPackageDir(loaded.root);
    return loaded;
  });
  return state.setup;
}

/**
 * Whether `environment` gets the parser-free build and registers IR: every environment when
 * precompiling, only the client's (the browser) with `precompile: "client"`.
 */
function precompilesIn(
  state: PluginState,
  setup: BuildSetup,
  environment: Pick<Environment, "config">,
): boolean {
  if (!setup.precompile) return false;
  return state.options.precompile !== "client" || environment.config.consumer === "client";
}

/**
 * Whether `importer` keeps the full parser: typedintl itself, `node_modules` (pre-bundled in dev
 * without plugins, so the build matches), and the `exclude` globs.
 */
function keepsParser(state: PluginState, setup: BuildSetup, importer: string | undefined): boolean {
  if (importer === undefined) return false;
  const file = cleanModuleId(importer);
  const real = realOrSelf(file);
  if (NODE_MODULES_RE.test(real)) return true;
  if (state.packageDir !== undefined && isInside(state.packageDir, real)) return true;
  return isExcludedImporter(file, setup.root, setup.exclude);
}

/**
 * Narrow the transform filters to the catalog directories (Vite reads hook filters after the
 * `config` hook). They stay broad when the config cannot load (`buildStart` reports the error), or
 * when a listed catalog would not pass them, so no catalog is ever skipped.
 */
async function narrowFilters(state: PluginState): Promise<void> {
  state.notes.length = 0;
  state.filters.modules.include = [MODULE_ID_RE];
  state.filters.json.include = [JSON_ID_RE];
  let loaded: BuildSetup;
  try {
    loaded = await ready(state);
  } catch {
    return;
  }
  // The setup's root is the real path; with `resolve.preserveSymlinks` ids keep the logical one.
  const logical = path.resolve(state.options.root ?? state.viteRoot);
  const roots = logical === loaded.root ? [loaded.root] : [loaded.root, logical];
  const modules = catalogIdFilter(loaded, roots, "[cm]?[jt]sx?");
  const json = catalogIdFilter(loaded, roots, "json");
  const skipped = skippedCatalog(loaded.catalogFiles, modules, json);
  if (skipped !== undefined) {
    state.notes.push(
      `[typedintl] Hook filters stay broad: the catalog ${skipped} is outside the catalog globs' base directories.`,
    );
    return;
  }
  state.filters.modules.include = [modules];
  state.filters.json.include = [json];
}

/** The text of a file, or `undefined` when it cannot be read (gone, or being replaced). */
function textOf(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

/** Restarts the server when the content of one of `files` (a config and its bases) changes. */
function watchConfigFiles(server: ViteDevServer, files: readonly string[]): void {
  const texts = new Map(files.map((file) => [file, textOf(file)] as const));
  for (const file of texts.keys()) server.watcher.add(file);
  server.watcher.on("change", (changed) => {
    const file = path.resolve(changed);
    if (!texts.has(file)) return;
    const text = textOf(file);
    if (text === texts.get(file)) return;
    texts.set(file, text);
    void server.restart();
  });
}

/**
 * Restart when the config file's content changes, or a catalog the transforms cannot cover is
 * added. A change event alone is not enough: watchers report files written just before they
 * started (macOS replays recent events) and saves without an edit, and a restart cuts off every
 * request in flight.
 */
async function watchSetup(state: PluginState, server: ViteDevServer): Promise<void> {
  let loaded: BuildSetup;
  try {
    loaded = await ready(state);
  } catch (error) {
    // A broken config or base: say so, and keep watching what the load reached, so that fixing
    // it restarts the server instead of leaving it stuck on the failed setup.
    watchConfigFiles(server, reachedConfigFiles(error));
    server.config.logger.error(
      escapeControls(`[typedintl] ${error instanceof Error ? error.message : String(error)}`),
    );
    return;
  }
  watchConfigFiles(server, loaded.configFiles);
  server.watcher.on("add", (file) => {
    if (!loaded.precompile || !isUncoveredCatalog(path.resolve(file), loaded)) return;
    server.config.logger.warn(
      escapeControls(`[typedintl] ${file} cannot be precompiled; restarting.`),
    );
    void server.restart();
  });
}

/** `error` with its message (which may hold file names and catalog text) terminal-safe. */
function safeError(error: unknown): unknown {
  if (error instanceof Error) error.message = escapeControls(error.message);
  return error;
}

function mainPlugin(state: PluginState): Plugin {
  const { options } = state;
  return {
    name: "typedintl",
    enforce: "pre",

    async config(userConfig, { command }) {
      // A dev server marks itself for typedintl's development checks: its browser code reads
      // `process.env.NODE_ENV` (replaced) but has no `process` to test for. Builds never get it.
      const define = command === "serve" ? { define: { __TYPEDINTL_DEV__: "true" } } : {};
      // An installed (not linked) typedintl is pre-bundled in dev; include the modules the
      // transformed catalogs import so the first catalog does not trigger a re-optimization.
      const root = path.resolve(userConfig.root ?? process.cwd());
      state.viteRoot = root;
      await narrowFilters(state);
      const dir = typedintlPackageDir(options.root ?? root);
      if (dir === undefined || !NODE_MODULES_RE.test(dir)) return define;
      const include =
        options.precompile === false
          ? [TRUST_SPECIFIER]
          : [TRUST_SPECIFIER, RUNTIME_SPECIFIER, PRECOMPILED_SPECIFIER];
      return { ...define, optimizeDeps: { include } };
    },

    async configResolved(resolved) {
      state.viteRoot = resolved.root;
      state.testMode = process.env["VITEST"] !== undefined || resolved.mode === "test";
      // The setup memo was keyed on the `config` hook's root: reload it for a different one.
      if (options.root !== undefined || state.setup === undefined) return;
      if (state.setupRoot === resolved.root) return;
      state.setup = undefined;
      await narrowFilters(state);
    },

    async buildStart() {
      const loaded = await ready(state);
      if (state.warned) return;
      state.warned = true;
      for (const warning of loaded.warnings) this.warn(escapeControls(warning));
      for (const note of state.notes) this.debug(note);
    },

    configureServer(server) {
      return watchSetup(state, server);
    },

    resolveId: {
      filter: { id: ICU_SPECIFIER_RE },
      async handler(source, importer, resolveOptions) {
        if (source !== ICU_SPECIFIER) return null;
        const loaded = await ready(state);
        if (!precompilesIn(state, loaded, this.environment)) return null;
        if (state.testMode && options.precompile !== true) return null;
        if (keepsParser(state, loaded, importer)) return null;
        return this.resolve(PRECOMPILED_SPECIFIER, importer, { ...resolveOptions, skipSelf: true });
      },
    },

    transform: {
      filter: { id: state.filters.modules },
      async handler(code, rawId) {
        // The default locale's words a namespace definition imports are the catalog module.
        const id = withoutWordsQuery(rawId);
        const loaded = projectOf(await ready(state), id);
        try {
          return transformCatalogModule({
            ...loaded,
            code,
            id,
            register: precompilesIn(state, loaded, this.environment),
            onWarning: (message) => {
              this.warn(escapeControls(message));
            },
          });
        } catch (error) {
          if (!(error instanceof CatalogTransformError)) throw safeError(error);
          // Rollup positions use 0-based columns.
          return this.error(escapeControls(error.message), {
            line: error.line,
            column: error.column - 1,
          });
        }
      },
    },
  };
}

/** A module id without {@link WORDS_QUERY} (`<file>?typedintl-words` names the file's words). */
const withoutWordsQuery = (id: string): string =>
  id.endsWith(WORDS_QUERY) ? id.slice(0, -WORDS_QUERY.length) : id;

/** Appends the registration to JSON catalogs after Vite turned them into JavaScript. */
function jsonPlugin(state: PluginState): Plugin {
  return {
    name: "typedintl:json",
    transform: {
      order: "post",
      filter: { id: state.filters.json },
      async handler(code, id) {
        const loaded = projectOf(await ready(state), id);
        if (!isCatalogModule(id, loaded.config, loaded.root, loaded.workspaceRoot)) return null;
        const json = await readFile(cleanModuleId(id), "utf8");
        try {
          return transformJsonCatalog({
            ...loaded,
            json,
            module: code,
            id,
            register: precompilesIn(state, loaded, this.environment),
          });
        } catch (error) {
          if (!(error instanceof CatalogTransformError)) throw safeError(error);
          // The position is in the JSON file, not in the JavaScript this hook sees.
          return this.error(escapeControls(error.message));
        }
      },
    },
  };
}

/**
 * Vite plugin that precompiles ICU messages per catalog module and swaps the ICU parser out of
 * the bundle.
 *
 * - Each catalog module (the `catalogs` globs of `typedintl.config.ts`, `.ts`/`.js` or `.json`)
 *   gets `registerCompiled({...IR})` appended, so a lazily loaded locale chunk carries its own IR.
 * - Catalog keys named `__proto__`, `constructor` or `prototype` fail the build, whatever the
 *   syntax and with `precompile: false` too. A JSON catalog, or a module built only from literal
 *   `const`s and exports, is then marked with `trustedCatalog` (`@typedintl/core/trust`), so
 *   loading it skips the runtime key scan.
 * - `@typedintl/core/syntax/icu` imported from application code resolves to
 *   `@typedintl/core/syntax/icu/precompiled`, the same API without the parser (client and SSR). Imports
 *   from `node_modules` and from the `exclude` globs keep the parser; so do tests under Vitest,
 *   unless `precompile: true`.
 * - With `precompile: "client"`, only the client environment is precompiled: server environments
 *   (SSR, a Cloudflare Worker) keep the parser and register no IR, and their catalogs are still
 *   checked and marked trusted. For a server bundle with a size cap.
 * - Each import of a default-locale catalog module (one that default-exports `defineMessages`)
 *   resolves to a namespace handle that loads per locale, so `useTranslations(checkout)`,
 *   `t.scope(checkout)` and `intl.loadNamespace(checkout)` fetch only that namespace's words. A lazy
 *   route's namespaces are hoisted beside its `import()`, and an app's client build writes each
 *   route's words into one JSON file per locale, which the browser fetches. With
 *   `serverWords: "client"`, and by default in a build for Cloudflare Workers, the server build
 *   holds no words either and reads the same files (a Worker from its `ASSETS` binding).
 * - The client build records which of its files hold each namespace's words, by locale, and
 *   hands that to the server build (in memory, and in Vite's cache folder: never in its output).
 *   A server build (TanStack Start, any app build of both environments; a separate `vite build
 *   --ssr` with `clientOutDir`) resolves `@typedintl/core/namespace/chunks` to it, so
 *   `namespacePreloadLinks(set, { code, locale })` returns the `<link>` hints of the namespaces
 *   a request preloaded. In development, and in the browser, it returns none. With a relative
 *   `base`, or an `experimental.renderBuiltUrl` that decides URLs at run time, the hints go under
 *   the URL of the page's own code chunks.
 * - A server build that read the client build fails when a file it reads or hints, in any
 *   locale, is not in the client's output folder, naming the file, its locale and the cause.
 * - An invalid ICU message fails the build, or shows in the dev error overlay, at its
 *   `file:line:column`. Catalog edits hot-update like any module; editing the config restarts
 *   the dev server.
 *
 * Removing the plugin keeps the app working, with the parser bundled.
 *
 * @param options - Root, config path, `exclude` globs, and `precompile` (`false` keeps the parser
 *   everywhere, `"client"` in server environments).
 * @returns The Vite plugins (the main one is `enforce: "pre"`; JSON catalogs are handled after
 * `vite:json`).
 * @example
 * ```ts
 * // vite.config.ts
 * import { typedintl } from "@typedintl/cli/vite";
 * export default defineConfig({ plugins: [typedintl(), react()] });
 * ```
 */
export function typedintl(options: TypedintlPluginOptions = {}): Plugin[] {
  const state: PluginState = {
    options,
    setup: undefined,
    viteRoot: process.cwd(),
    testMode: false,
    packageDir: undefined,
    setupRoot: undefined,
    warned: false,
    notes: [],
    filters: {
      modules: { include: [MODULE_ID_RE], exclude: NODE_MODULES_RE },
      json: { include: [JSON_ID_RE], exclude: NODE_MODULES_RE },
    },
  };
  const namespaceHost = { ready: () => ready(state) };
  /** Whether an environment's catalogs register compiled messages (see vite-words.ts). */
  const registers = async (
    environment: Pick<Environment, "config">,
    file: string,
  ): Promise<boolean> => precompilesIn(state, projectOf(await ready(state), file), environment);
  const index = new NamespaceIndex(namespaceHost);
  const wordFiles = wordFilesPlugin({
    options,
    ready: namespaceHost.ready,
    registers: async (environment) => precompilesIn(state, await ready(state), environment),
    entryPointsOf,
  });
  return [
    mainPlugin(state),
    jsonPlugin(state),
    namespacesPlugin(index, registers, wordFiles),
    wordsPlugin(registers),
    wordFiles.plugin,
    relatedPlugin(index),
    hoistPlugin(namespaceHost, index),
    groupingPlugin(index),
    chunksPlugin({
      options,
      namespaces: () => index.load().then(() => index),
      words: wordFiles.words,
    }),
  ];
}
