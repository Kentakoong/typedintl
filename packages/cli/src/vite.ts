import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import { isExcludedImporter } from "./build/redirect.js";
import {
  isUncoveredCatalog,
  loadBuildSetup,
  typedintlPackageDir,
  type BuildSetup,
  type TypedintlBuildOptions,
} from "./build/setup.js";
import {
  CatalogTransformError,
  cleanModuleId,
  ICU_SPECIFIER,
  isCatalogModule,
  PRECOMPILED_SPECIFIER,
  RUNTIME_SPECIFIER,
  transformCatalogModule,
  transformJsonCatalog,
} from "./build/transform.js";

export type { TypedintlBuildOptions as TypedintlPluginOptions } from "./build/setup.js";

const ICU_SPECIFIER_RE = /^typedintl\/syntax\/icu$/u;
const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const JSON_ID_RE = /\.json(?:$|\?)/u;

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
  readonly options: TypedintlBuildOptions;
  setup: Promise<BuildSetup> | undefined;
  viteRoot: string;
  /** Running under Vitest: `typedintl/syntax/icu` is only aliased with `precompile: true`. */
  testMode: boolean;
  packageDir: string | undefined;
  warned: boolean;
}

function ready(state: PluginState): Promise<BuildSetup> {
  state.setup ??= loadBuildSetup(state.options, state.viteRoot).then((loaded) => {
    state.packageDir = typedintlPackageDir(loaded.root);
    return loaded;
  });
  return state.setup;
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
    server.config.logger.warn(`[typedintl] ${file} cannot be precompiled; restarting.`);
    void server.restart();
  });
}

function mainPlugin(state: PluginState): Plugin {
  const { options } = state;
  return {
    name: "typedintl",
    enforce: "pre",

    config(userConfig) {
      // An installed (not linked) typedintl is pre-bundled in dev; include the module the
      // transformed catalogs import so the first catalog does not trigger a re-optimization.
      const root = path.resolve(userConfig.root ?? process.cwd());
      const dir =
        options.precompile === false ? undefined : typedintlPackageDir(options.root ?? root);
      if (dir === undefined || !NODE_MODULES_RE.test(dir)) return undefined;
      return { optimizeDeps: { include: [RUNTIME_SPECIFIER, PRECOMPILED_SPECIFIER] } };
    },

    configResolved(resolved) {
      state.viteRoot = resolved.root;
      state.testMode = process.env["VITEST"] !== undefined || resolved.mode === "test";
    },

    async buildStart() {
      const loaded = await ready(state);
      if (state.warned) return;
      state.warned = true;
      for (const warning of loaded.warnings) this.warn(warning);
    },

    configureServer(server) {
      return watchSetup(state, server);
    },

    resolveId: {
      filter: { id: ICU_SPECIFIER_RE },
      async handler(source, importer, resolveOptions) {
        if (source !== ICU_SPECIFIER) return null;
        const loaded = await ready(state);
        if (!loaded.precompile || (state.testMode && options.precompile !== true)) return null;
        if (keepsParser(state, loaded, importer)) return null;
        return this.resolve(PRECOMPILED_SPECIFIER, importer, { ...resolveOptions, skipSelf: true });
      },
    },

    transform: {
      filter: { id: { exclude: NODE_MODULES_RE } },
      async handler(code, id) {
        const loaded = await ready(state);
        if (loaded.config.syntax !== "icu") return null;
        try {
          return transformCatalogModule({
            ...loaded,
            code,
            id,
            register: loaded.precompile,
            onWarning: (message) => {
              this.warn(message);
            },
          });
        } catch (error) {
          if (!(error instanceof CatalogTransformError)) throw error;
          // Rollup positions use 0-based columns.
          return this.error(error.message, { line: error.line, column: error.column - 1 });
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
      filter: { id: { include: JSON_ID_RE, exclude: NODE_MODULES_RE } },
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
            register: loaded.precompile,
          });
        } catch (error) {
          if (!(error instanceof CatalogTransformError)) throw error;
          // The position is in the JSON file, not in the JavaScript this hook sees.
          return this.error(error.message);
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
 * - `typedintl/syntax/icu` imported from application code resolves to
 *   `typedintl/syntax/icu/precompiled`, the same API without the parser (client and SSR). Imports
 *   from `node_modules` and from the `exclude` globs keep the parser; so do tests under Vitest,
 *   unless `precompile: true`.
 * - An invalid ICU message fails the build, or shows in the dev error overlay, at its
 *   `file:line:column`. Catalog edits hot-update like any module; editing the config restarts
 *   the dev server.
 *
 * Removing the plugin keeps the app working, with the parser bundled.
 *
 * @param options - Root, config path, `exclude` globs, and `precompile: false` to keep the parser.
 * @returns The Vite plugins (the main one is `enforce: "pre"`; JSON catalogs are handled after
 * `vite:json`).
 * @example
 * ```ts
 * // vite.config.ts
 * import { typedintl } from "@typedintl/cli/vite";
 * export default defineConfig({ plugins: [typedintl(), react()] });
 * ```
 */
export function typedintl(options: TypedintlBuildOptions = {}): Plugin[] {
  const state: PluginState = {
    options,
    setup: undefined,
    viteRoot: process.cwd(),
    testMode: false,
    packageDir: undefined,
    warned: false,
  };
  return [mainPlugin(state), jsonPlugin(state)];
}
