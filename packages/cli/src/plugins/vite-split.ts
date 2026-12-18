import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Environment, Plugin, ViteDevServer } from "vite";
import { normalizeEol } from "../contract/registry-hash.js";
import type { BuildSetup } from "../precompile/setup.js";
import { catalogGlobs, isCatalogModule } from "../precompile/transform.js";
import { normalizePosixPath } from "../project/source-provider.js";
import { escapeControls } from "../terminal-text.js";
import {
  CATALOGS_SPECIFIER,
  type CatalogModule,
  catalogDeclaration,
  catalogsModuleCode,
  declarationPath,
  indexLocales,
  listCatalogModules,
  localeIndexCode,
} from "./catalog-indexes.js";
import {
  ABSOLUTE_BASE_RE,
  type BuiltChunk,
  CHUNKS_FILE,
  CHUNKS_SPECIFIER,
  collectNamespaceChunks,
  isNamespaceChunks,
  type NamespaceChunks,
} from "./namespace-chunks.js";

/** What the split-loading plugins read of the main plugin: its options and loaded setup. */
export interface SplitHost {
  readonly options: {
    readonly clientOutDir?: string | undefined;
    readonly freezeCatalogs?: boolean | undefined;
  };
  /** The setup, loaded once. */
  readonly ready: () => Promise<BuildSetup>;
  /** The catalog files of `virtual:typedintl/catalogs`, listed on first use; reset when one is added or removed. */
  catalogModules: Promise<CatalogModule[]> | undefined;
}

const GLOB_META_RE = /[*?{[]/u;

/** Directory of a glob up to its first wildcard (`src/i18n/locales/` for `src/i18n/locales/{locale}/*.ts`). */
export function globBase(glob: string): string {
  const wildcard = glob.search(GLOB_META_RE);
  const literal = wildcard === -1 ? glob : glob.slice(0, wildcard);
  return literal.slice(0, literal.lastIndexOf("/") + 1);
}

/** Whether `file` is `dir` or inside it. */
function isWithin(dir: string, file: string): boolean {
  const rel = path.relative(dir, file);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

const CHUNKS_SPECIFIER_RE = /^@typedintl\/core\/split\/chunks$/u;
const CHUNKS_ID = "\0typedintl:namespace-chunks";
const CHUNKS_ID_RE = /^\0typedintl:namespace-chunks$/u;
const SPLIT_CATALOG_RE = /\bsplitCatalog(?:ByNamespace)?\b/u;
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
function clientOutDir(state: SplitHost, environment: Environment): string {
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
export function chunksPlugin(state: SplitHost): Plugin {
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
      const loaded = await state.ready();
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

const CATALOGS_RE = /^virtual:typedintl\/catalogs(?:\/[^/]+)?$/u;
const CATALOGS_ID_RE = /^\0virtual:typedintl\/catalogs(?:\/typedintl-catalogs-[^/]+)?$/u;
const CATALOGS_ID = `\0${CATALOGS_SPECIFIER}`;
/**
 * A locale index's id. Its last segment names the chunk (`typedintl-catalogs-en-<hash>.js`), so
 * a build's locale indexes are told from its namespace chunks at a glance.
 */
const LOCALE_ID_PREFIX = `${CATALOGS_ID}/typedintl-catalogs-`;

/** Whether the config asks for anything the indexes check: their declaration or a selection. */
const usesIndexes = (setup: BuildSetup): boolean =>
  setup.config.catalogTypes !== undefined ||
  (setup.config.catalogPatterns ?? []).some((pattern) => pattern.namespaces !== undefined);

/** The app's catalog files, listed once until one is added or removed. */
function catalogModulesOf(state: SplitHost, setup: BuildSetup): Promise<CatalogModule[]> {
  state.catalogModules ??= listCatalogModules(setup);
  return state.catalogModules;
}

/**
 * Writes the declaration (the config's `catalogTypes`) when it changed; line endings are compared
 * as `typedintl gen catalog-types --check` compares them, so a checkout with CRLF is not rewritten.
 */
async function writeTypes(state: SplitHost, setup: BuildSetup): Promise<void> {
  const out = declarationPath(setup);
  if (out === undefined) return;
  const modules = await catalogModulesOf(state, setup);
  const content = catalogDeclaration(modules, {
    out,
    sourceLocale: setup.config.defaultLocale,
    locales: indexLocales(setup.config, modules),
  });
  const current = await readFile(out, "utf8").catch(() => undefined);
  if (current !== undefined && normalizeEol(current) === normalizeEol(content)) return;
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, content);
}

/**
 * In development, a catalog file added or removed changes the indexes: list (and check) again,
 * drop the generated modules of every environment, rewrite the declaration and reload (the app's
 * i18n instance holds the index it loaded). Catalog directories outside Vite's root are watched.
 */
function watchCatalogs(state: SplitHost, server: ViteDevServer, setup: BuildSetup): void {
  const root = path.resolve(server.config.root);
  for (const glob of catalogGlobs(setup.config)) {
    const dir = path.resolve(setup.root, globBase(normalizePosixPath(glob)));
    if (!isWithin(root, dir)) server.watcher.add(dir);
  }
  const changed = (file: string): void => {
    if (!isCatalogModule(path.resolve(file), setup.config, setup.root, setup.workspaceRoot)) return;
    state.catalogModules = undefined;
    for (const environment of Object.values(server.environments)) {
      const { moduleGraph } = environment;
      for (const [id, module] of moduleGraph.idToModuleMap) {
        if (id.startsWith(CATALOGS_ID)) moduleGraph.invalidateModule(module);
      }
      environment.hot.send({ type: "full-reload" });
    }
    // A problem (a listed namespace now held by no file) shows here and when the page reloads.
    writeTypes(state, setup).catch((error: unknown) => {
      server.config.logger.error(escapeControls(errorMessage(error)));
    });
  };
  server.watcher.on("add", changed);
  server.watcher.on("unlink", changed);
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Serves `virtual:typedintl/catalogs` (each locale's index loader) and
 * `virtual:typedintl/catalogs/<locale>` (that locale's index), and writes their declaration.
 */
export function catalogsPlugin(state: SplitHost): Plugin {
  return {
    name: "typedintl:catalogs",
    enforce: "pre",

    async buildStart() {
      const loaded = await state.ready();
      // A config that types or selects catalogs is checked up front, used or not; otherwise the
      // first import of the module lists them.
      if (!usesIndexes(loaded)) return;
      try {
        await catalogModulesOf(state, loaded);
        await writeTypes(state, loaded);
      } catch (error) {
        this.error(escapeControls(errorMessage(error)));
      }
    },

    async configureServer(server) {
      watchCatalogs(state, server, await state.ready());
    },

    resolveId: {
      filter: { id: CATALOGS_RE },
      handler(source) {
        if (!CATALOGS_RE.test(source)) return null;
        if (source === CATALOGS_SPECIFIER) return CATALOGS_ID;
        return `${LOCALE_ID_PREFIX}${source.slice(CATALOGS_SPECIFIER.length + 1)}`;
      },
    },

    load: {
      filter: { id: CATALOGS_ID_RE },
      async handler(id) {
        if (!CATALOGS_ID_RE.test(id)) return null;
        const loaded = await state.ready();
        let modules: CatalogModule[];
        try {
          modules = await catalogModulesOf(state, loaded);
        } catch (error) {
          return this.error(escapeControls(errorMessage(error)));
        }
        const locales = indexLocales(loaded.config, modules);
        if (id === CATALOGS_ID) return catalogsModuleCode(locales);
        const locale = id.slice(LOCALE_ID_PREFIX.length);
        if (!locales.includes(locale)) {
          return this.error(
            escapeControls(
              `[typedintl] ${CATALOGS_SPECIFIER}/${locale}: "${locale}" is not one of the config's locales (${locales.join(", ")}).`,
            ),
          );
        }
        return localeIndexCode(locale, modules, state.options.freezeCatalogs !== false);
      },
    },
  };
}
