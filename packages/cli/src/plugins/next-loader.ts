import { statSync } from "node:fs";
import path from "node:path";
import { keepsParserImporter, redirectParserImports } from "../precompile/redirect.js";
import {
  loadBuildSetup,
  reachedConfigFiles,
  projectOf,
  resolveConfigFile,
  type BuildSetup,
} from "../precompile/setup.js";
import {
  jsonToModule,
  transformCatalogModule,
  transformJsonCatalog,
} from "../precompile/transform.js";
import { escapeControls } from "../terminal-text.js";
import { NamespaceIndex } from "./namespace-index.js";
import {
  type ImportResolver,
  namespaceModuleCode,
  relativeSpecifier,
  rewriteNamespaceImports,
} from "./next-namespaces.js";

/** Options `withTypedintl` passes to the loader (JSON only, as Turbopack requires). */
export interface TypedintlLoaderOptions {
  /** Absolute project root holding `typedintl.config.ts`. */
  readonly root: string;
  /** Config file relative to `root`. */
  readonly configPath?: string | undefined;
  /** Append the registration (`false`: only check ICU syntax). */
  readonly register: boolean;
  /**
   * `"catalog"`: precompile a `.ts`/`.js` catalog module (or barrel). `"json"`: turn a JSON
   * catalog into a JavaScript module that registers its IR. `"redirect"`: point an excluded
   * importer's `@typedintl/core/syntax/icu` imports at the real parser. `"importer"`: mark each
   * import of a namespace module (`?typedintl-ns`). `"namespace"`: build the module a marked
   * import names (`?typedintl-ns`) and its definition (`?typedintl-def`). @default "catalog"
   */
  readonly mode?: "catalog" | "json" | "redirect" | "importer" | "namespace" | undefined;
  /** The plugin's `exclude` globs (for `"redirect"`, which also redirects `node_modules`). */
  readonly exclude?: readonly string[] | undefined;
  /**
   * For `"importer"` in a server compilation of `precompile: "client"`: the browser is precompiled
   * though this compilation is not, so a route segment's words are parsed on the server.
   */
  readonly clientPrecompiled?: boolean | undefined;
}

/** The part of the webpack loader context this loader uses (webpack 5 and Turbopack). */
export interface TypedintlLoaderContext {
  readonly resourcePath: string;
  /** `?query` of the request, if any (`?raw` and similar are left alone). */
  readonly resourceQuery?: string | undefined;
  getOptions(): TypedintlLoaderOptions;
  async(): (error: Error | null, content?: string, sourceMap?: object) => void;
  emitWarning(warning: Error): void;
  /** Rebuilds the module when `file` changes (webpack and Turbopack; optional for tests). */
  addDependency?(file: string): void;
  /** The bundler's resolver, with the module's own aliases and conditions. */
  getResolve?(options?: object): ImportResolver;
}

interface CachedSetup {
  mtimeMs: number;
  /** The config file and its bases: known once the setup has loaded. */
  files: readonly string[];
  readonly setup: Promise<BuildSetup>;
}

const setups = new Map<string, CachedSetup>();

const mtimeOf = (file: string): number => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/** The newest modification time of `files`: an edit to any of them is a new setup. */
const newestOf = (files: readonly string[]): number =>
  Math.max(0, ...files.map((file) => mtimeOf(file)));

/** The files whose modification decides a cached setup is stale. */
function watchedFiles(cached: CachedSetup, configFile: string | undefined): readonly string[] {
  if (cached.files.length > 0) return cached.files;
  return configFile === undefined ? [] : [configFile];
}

/** The setup for `options`, reloaded when the config file or a base it extends changes. */
function setupFor(options: TypedintlLoaderOptions): Promise<BuildSetup> {
  const key = `${options.root}\0${options.configPath ?? ""}\0${String(options.register)}`;
  const cached = setups.get(key);
  const configFile = resolveConfigFile(options.root, options.configPath);
  if (cached !== undefined && cached.mtimeMs === newestOf(watchedFiles(cached, configFile))) {
    return cached.setup;
  }
  const setup = loadBuildSetup(
    {
      root: options.root,
      configPath: options.configPath,
      precompile: options.register,
      exclude: options.exclude,
    },
    options.root,
  );
  const entry: CachedSetup = {
    mtimeMs: configFile === undefined ? 0 : mtimeOf(configFile),
    files: [],
    setup,
  };
  setups.set(key, entry);
  // Once loaded, the setup names every config file it read: the next call watches all of them.
  void setup.then(
    (loaded) => {
      entry.files = loaded.configFiles;
      entry.mtimeMs = newestOf(loaded.configFiles);
      return loaded;
    },
    (error: unknown) => {
      // A broken base is watched too: fixing it is a new mtime, so the next call reloads.
      entry.files = reachedConfigFiles(error);
      entry.mtimeMs = newestOf(entry.files);
    },
  );
  return setup;
}

/** What the loader hands back: the new source, and its source map when it has one. */
interface LoaderResult {
  readonly code: string;
  readonly map?: object | undefined;
}

/** One namespace index per setup (a config edit makes a new setup, and a new index). */
const indexes = new WeakMap<Promise<BuildSetup>, NamespaceIndex>();

function indexFor(setup: Promise<BuildSetup>): NamespaceIndex {
  let index = indexes.get(setup);
  if (index === undefined) {
    index = new NamespaceIndex({ ready: () => setup });
    indexes.set(setup, index);
  }
  return index;
}

/**
 * The real parser module as `file` imports it: by relative path, since Turbopack reads an import
 * that starts with `/` as one from the server's root.
 */
const parserFrom = (file: string, parser: string): string =>
  relativeSpecifier(path.dirname(file), parser);

async function transformFor(
  context: TypedintlLoaderContext,
  options: TypedintlLoaderOptions,
  setupPromise: Promise<BuildSetup>,
  source: string,
): Promise<LoaderResult | null> {
  const setup = await setupPromise;
  const file = context.resourcePath;
  const id = `${file}${context.resourceQuery ?? ""}`;
  if (options.mode === "importer" || options.mode === "namespace") {
    const index = indexFor(setupPromise);
    const addDependency = (dependency: string): void => {
      context.addDependency?.(dependency);
    };
    const resolver = context.getResolve?.({ dependencyType: "esm" });
    if (options.mode === "namespace") {
      const code = await namespaceModuleCode(index, file, context.resourceQuery, {
        addDependency,
        resolver,
      });
      return code === null ? null : { code, map: undefined };
    }
    return rewriteNamespaceImports({
      index,
      setup,
      file,
      source,
      resolver,
      addDependency,
      clientPrecompiled: options.clientPrecompiled,
    });
  }
  if (options.mode === "redirect") {
    if (setup.parserImport === undefined) return null;
    if (!keepsParserImporter(file, setup.root, options.exclude ?? [])) return null;
    return redirectParserImports(source, file, parserFrom(file, setup.parserImport));
  }
  if (options.mode === "json") {
    const result = transformJsonCatalog({
      ...projectOf(setup, file),
      json: source,
      id,
      register: options.register,
    });
    // The rule declared the output JavaScript: a JSON file that is not a catalog still becomes one,
    // holding its parsed value as data. A file that is not JSON fails the module.
    return result ?? jsonToModule(source, file);
  }
  return transformCatalogModule({
    // A workspace package's catalog is named and checked by its own config.
    ...projectOf(setup, file),
    parserImport:
      setup.parserImport === undefined ? undefined : parserFrom(file, setup.parserImport),
    code: source,
    id,
    register: options.register,
    onWarning: (message) => {
      context.emitWarning(new Error(escapeControls(message)));
    },
  });
}

type LoaderCallback = ReturnType<TypedintlLoaderContext["async"]>;

async function runLoader(
  context: TypedintlLoaderContext,
  callback: LoaderCallback,
  source: string,
  map: object | undefined,
): Promise<void> {
  let result: LoaderResult | null;
  try {
    const options = context.getOptions();
    result = await transformFor(context, options, setupFor(options), source);
  } catch (error) {
    // The message may carry file names and catalog text: no terminal control sequences.
    if (!(error instanceof Error)) {
      callback(new Error(escapeControls(String(error))));
      return;
    }
    error.message = escapeControls(error.message);
    callback(error);
    return;
  }
  if (result === null) callback(null, source, map);
  else callback(null, result.code, result.map);
}

/**
 * Webpack / Turbopack loader behind `withTypedintl`: appends `registerCompiled({...IR})` to each
 * catalog module (see `transformCatalogModule`), turns JSON catalogs into modules that register
 * their IR, points `exclude`d importers at the real parser, and fails the module on an invalid
 * ICU message. Other modules pass through unchanged.
 *
 * @param source - Module source.
 * @param map - Incoming source map (passed through when the module is unchanged).
 */
function typedintlLoader(this: TypedintlLoaderContext, source: string, map?: object): void {
  void runLoader(this, this.async(), source, map);
}

export default typedintlLoader;
