import { statSync } from "node:fs";
import { keepsParserImporter, redirectParserImports } from "../precompile/redirect.js";
import { loadBuildSetup, resolveConfigFile, type BuildSetup } from "../precompile/setup.js";
import {
  jsonToModule,
  transformCatalogModule,
  transformJsonCatalog,
  type TransformCatalogResult,
} from "../precompile/transform.js";
import { escapeControls } from "../terminal-text.js";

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
   * importer's `@typedintl/core/syntax/icu` imports at the real parser. @default "catalog"
   */
  readonly mode?: "catalog" | "json" | "redirect" | undefined;
  /** The plugin's `exclude` globs (for `"redirect"`, which also redirects `node_modules`). */
  readonly exclude?: readonly string[] | undefined;
}

/** The part of the webpack loader context this loader uses (webpack 5 and Turbopack). */
export interface TypedintlLoaderContext {
  readonly resourcePath: string;
  /** `?query` of the request, if any (`?raw` and similar are left alone). */
  readonly resourceQuery?: string | undefined;
  getOptions(): TypedintlLoaderOptions;
  async(): (error: Error | null, content?: string, sourceMap?: object) => void;
  emitWarning(warning: Error): void;
}

interface CachedSetup {
  readonly mtimeMs: number;
  readonly setup: Promise<BuildSetup>;
}

const setups = new Map<string, CachedSetup>();

const mtimeOf = (file: string | undefined): number => {
  if (file === undefined) return 0;
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/** The setup for `options`, reloaded when the config file changes (a long-lived dev server). */
function setupFor(options: TypedintlLoaderOptions): Promise<BuildSetup> {
  const key = `${options.root}\0${options.configPath ?? ""}\0${String(options.register)}`;
  const mtimeMs = mtimeOf(resolveConfigFile(options.root, options.configPath));
  const cached = setups.get(key);
  if (cached?.mtimeMs === mtimeMs) return cached.setup;
  const setup = loadBuildSetup(
    {
      root: options.root,
      configPath: options.configPath,
      precompile: options.register,
      exclude: options.exclude,
    },
    options.root,
  );
  setups.set(key, { mtimeMs, setup });
  return setup;
}

function transformFor(
  context: TypedintlLoaderContext,
  options: TypedintlLoaderOptions,
  setup: BuildSetup,
  source: string,
): TransformCatalogResult | null {
  const file = context.resourcePath;
  const id = `${file}${context.resourceQuery ?? ""}`;
  if (options.mode === "redirect") {
    if (setup.parserImport === undefined) return null;
    if (!keepsParserImporter(file, setup.root, options.exclude ?? [])) return null;
    return redirectParserImports(source, file, setup.parserImport);
  }
  if (options.mode === "json") {
    const result = transformJsonCatalog({ ...setup, json: source, id, register: options.register });
    // The rule declared the output JavaScript: a JSON file that is not a catalog still becomes one,
    // holding its parsed value as data. A file that is not JSON fails the module.
    return result ?? jsonToModule(source, file);
  }
  return transformCatalogModule({
    ...setup,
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
  let result: TransformCatalogResult | null;
  try {
    const options = context.getOptions();
    result = transformFor(context, options, await setupFor(options), source);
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
