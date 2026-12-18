import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Environment, Plugin, ViteDevServer } from "vite";
import { isExcludedImporter } from "../precompile/redirect.js";
import {
  isUncoveredCatalog,
  loadBuildSetup,
  typedintlPackageDir,
  type BuildSetup,
  type TypedintlBuildOptions,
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
  ABSOLUTE_BASE_RE,
  type BuiltChunk,
  CHUNKS_FILE,
  CHUNKS_SPECIFIER,
  collectNamespaceChunks,
  isNamespaceChunks,
  type NamespaceChunks,
} from "./namespace-chunks.js";

/** Options for {@link typedintl}. */
export interface TypedintlPluginOptions extends TypedintlBuildOptions {
  /**
   * The client build's output directory (relative to Vite's `root`), where a server build finds
   * the namespace chunks for `@typedintl/core/split/chunks`. Set it when the server is built by a
   * separate command with its own `build.outDir` (`vite build --outDir dist/client`, then
   * `vite build --ssr --outDir dist/server`).
   *
   * @default the `client` environment's `build.outDir`
   */
  readonly clientOutDir?: string | undefined;
}

const ICU_SPECIFIER_RE = /^@typedintl\/core\/syntax\/icu$/u;
const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const JSON_ID_RE = /\.json(?:$|\?)/u;
const MODULE_ID_RE = /\.[cm]?[jt]sx?(?:$|[?#])/u;
const GLOB_META_RE = /[*?{[]/u;
const REGEXP_META_RE = /[$()*+.?[\\\]^{|}]/gu;

/** Hook `id` filters, narrowed to the catalog directories once the config is loaded. */
interface IdFilters {
  readonly modules: { include: RegExp[]; readonly exclude: RegExp };
  readonly json: { include: RegExp[]; readonly exclude: RegExp };
}

/** Directory of a glob up to its first wildcard (`src/i18n/locales/` for `src/i18n/locales/{locale}/*.ts`). */
function globBase(glob: string): string {
  const wildcard = glob.search(GLOB_META_RE);
  const literal = wildcard === -1 ? glob : glob.slice(0, wildcard);
  return literal.slice(0, literal.lastIndexOf("/") + 1);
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
  const bases = roots.flatMap((root) => globs.map((glob) => catalogBase(root, glob)));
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

/** Restart when the config file changes, or a catalog the transforms cannot cover is added. */
async function watchSetup(state: PluginState, server: ViteDevServer): Promise<void> {
  const loaded = await ready(state);
  const { configFile } = loaded;
  if (configFile !== undefined) server.watcher.add(configFile);
  server.watcher.on("change", (file) => {
    if (configFile !== undefined && path.resolve(file) === configFile) void server.restart();
  });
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

    async config(userConfig) {
      // An installed (not linked) typedintl is pre-bundled in dev; include the modules the
      // transformed catalogs import so the first catalog does not trigger a re-optimization.
      const root = path.resolve(userConfig.root ?? process.cwd());
      state.viteRoot = root;
      await narrowFilters(state);
      const dir = typedintlPackageDir(options.root ?? root);
      if (dir === undefined || !NODE_MODULES_RE.test(dir)) return undefined;
      const include =
        options.precompile === false
          ? [TRUST_SPECIFIER]
          : [TRUST_SPECIFIER, RUNTIME_SPECIFIER, PRECOMPILED_SPECIFIER];
      return { optimizeDeps: { include } };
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
      async handler(code, id) {
        const loaded = await ready(state);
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

/** Appends the registration to JSON catalogs after Vite turned them into JavaScript. */
function jsonPlugin(state: PluginState): Plugin {
  return {
    name: "typedintl:json",
    transform: {
      order: "post",
      filter: { id: state.filters.json },
      async handler(code, id) {
        const loaded = await ready(state);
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

const CHUNKS_SPECIFIER_RE = /^@typedintl\/core\/split\/chunks$/u;
const CHUNKS_ID = "\0typedintl:namespace-chunks";
const CHUNKS_ID_RE = /^\0typedintl:namespace-chunks$/u;
const SPLIT_CATALOG_RE = /\bsplitCatalog\b/u;
const SPLIT_IMPORT_RE = /["']@typedintl\/core\/split["']/u;
const EMPTY_CHUNKS: NamespaceChunks = { base: "/", files: [], locales: {} };

/**
 * The chunk maps of the client builds of this process, by absolute output directory (the same
 * build also writes its map there, for a server build in another process). Module state, not
 * plugin state: a builder that does not share plugins between environments creates the plugin
 * once per environment. A client build clears its entry when it starts.
 */
const builtChunks = new Map<string, NamespaceChunks>();

const isBuiltChunk = (file: object): file is BuiltChunk =>
  "type" in file && file.type === "chunk" && "moduleIds" in file;

/** Why a client build's URLs cannot be named ahead of time, if they cannot. */
function unhintable(config: Environment["config"]): string | undefined {
  if (config.experimental.renderBuiltUrl !== undefined) {
    return "`experimental.renderBuiltUrl` decides the chunk URLs";
  }
  return ABSOLUTE_BASE_RE.test(config.base)
    ? undefined
    : `\`base\` is relative (${JSON.stringify(config.base)}), so a chunk URL depends on the page's path`;
}

/** The chunk map a server build reads: this process's client build, else the file it wrote. */
async function readChunks(dir: string): Promise<NamespaceChunks | undefined> {
  const built = builtChunks.get(dir);
  if (built !== undefined) return built;
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(dir, CHUNKS_FILE), "utf8"));
    return isNamespaceChunks(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** A build's absolute output directory. */
const outDirOf = (environment: Environment): string =>
  path.resolve(environment.config.root, environment.config.build.outDir);

/** The directory a server build looks for the client build's chunk map in. */
function clientOutDir(state: PluginState, environment: Environment): string {
  const top = environment.getTopLevelConfig();
  const dir =
    state.options.clientOutDir ?? top.environments["client"]?.build.outDir ?? top.build.outDir;
  return path.resolve(top.root, dir);
}

/** The server build's `@typedintl/core/split/chunks`: the map, and the helper bound to it. */
const chunksModule = (chunks: NamespaceChunks): string =>
  [
    'import { namespacePreloadLinks as links } from "@typedintl/core/split";',
    `export const namespaceChunks = ${JSON.stringify(chunks)};`,
    "export const namespacePreloadLinks = (namespaces) => links(namespaceChunks, namespaces);",
  ].join("\n");

/**
 * Hands the server build the client build's namespace chunks: the client environment records
 * which chunks hold each catalog module (and which modules call `splitCatalog`), and server
 * environments resolve `@typedintl/core/split/chunks` to that record with the helper that reads
 * it. The client's own copy of the module stays the empty stub.
 */
function chunksPlugin(state: PluginState): Plugin {
  /** Ids of the client build's modules that call `splitCatalog`: the locale index modules. */
  const indexModules = new Set<string>();
  return {
    name: "typedintl:namespace-chunks",
    enforce: "pre",
    apply: "build",

    buildStart() {
      if (this.environment.config.consumer !== "client") return;
      indexModules.clear();
      builtChunks.delete(outDirOf(this.environment));
    },

    resolveId: {
      filter: { id: CHUNKS_SPECIFIER_RE },
      handler(source) {
        if (source !== CHUNKS_SPECIFIER) return null;
        return this.environment.config.consumer === "client" ? null : CHUNKS_ID;
      },
    },

    load: {
      filter: { id: CHUNKS_ID_RE },
      async handler(id) {
        if (id !== CHUNKS_ID) return null;
        const dir = clientOutDir(state, this.environment);
        // `vite build --watch`: a client build that changes its map rebuilds the server.
        this.addWatchFile(path.join(dir, CHUNKS_FILE));
        const chunks = await readChunks(dir);
        if (chunks === undefined) {
          this.warn(
            `[typedintl] ${CHUNKS_SPECIFIER} is empty: no namespace chunks of a client build in ` +
              `${escapeControls(dir)}. Build the client first (an app build of both ` +
              "environments does), or name its output directory with the `clientOutDir` option.",
          );
        }
        return chunksModule(chunks ?? EMPTY_CHUNKS);
      },
    },

    transform: {
      filter: { code: SPLIT_CATALOG_RE },
      handler(code, id) {
        if (
          this.environment.config.consumer === "client" &&
          SPLIT_CATALOG_RE.test(code) &&
          SPLIT_IMPORT_RE.test(code)
        ) {
          indexModules.add(id);
        }
        return null;
      },
    },

    async generateBundle(_options, bundle) {
      if (this.environment.config.consumer !== "client") return;
      const loaded = await ready(state);
      const reason = unhintable(this.environment.config);
      let chunks = collectNamespaceChunks(
        Object.values(bundle).filter((file) => isBuiltChunk(file)),
        loaded,
        {
          base: this.environment.config.base,
          indexModules,
          onWarning: (message) => {
            this.warn(escapeControls(message));
          },
        },
      );
      if (reason !== undefined) {
        // A wrong URL costs a request and hints nothing: no hints, and say why when there were some.
        if (chunks.files.length > 0) {
          this.warn(`[typedintl] No namespace preload hints: ${escapeControls(reason)}.`);
        }
        chunks = EMPTY_CHUNKS;
      }
      builtChunks.set(outDirOf(this.environment), chunks);
      this.emitFile({ type: "asset", fileName: CHUNKS_FILE, source: JSON.stringify(chunks) });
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
 * - The client build records which of its chunks hold each catalog module, by locale and
 *   namespace, with the chunks they import, and writes the record into its output directory. A
 *   server build (TanStack Start, any app build of both environments; a separate `vite build
 *   --ssr` with `clientOutDir`) resolves `@typedintl/core/split/chunks` to it, so
 *   `namespacePreloadLinks(namespaces)` returns the `<link rel="modulepreload">` hints of the
 *   namespaces a request preloaded. In development, and in the browser, it returns none. A
 *   relative `base` or `experimental.renderBuiltUrl` gives no hints (the URLs are not known).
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
  return [mainPlugin(state), jsonPlugin(state), chunksPlugin(state)];
}
