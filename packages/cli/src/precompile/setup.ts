import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  attemptedConfigFiles,
  DEFAULT_CONFIG_PATHS,
  jsonCatalogHint,
  loadCliConfigFiles,
  loadCliConfig,
  type CliConfig,
} from "../project/config.js";
import { findWorkspaceRoot } from "../project/project-path.js";
import {
  compileGlobs,
  createDiskSourceProvider,
  matchesAnyGlob,
  realDirOf,
  realPathOf,
} from "../project/source-provider.js";
import { findWorkspacePackages } from "../project/workspace-packages.js";
import { escapeControls } from "../terminal-text.js";
import {
  bundledCompiler,
  catalogGlobs,
  BUILD_SPECIFIER,
  ICU_SPECIFIER,
  isCatalogModule,
  RUNTIME_SPECIFIER,
  type IcuCompiler,
  type PackInput,
  type RegistryPayload,
} from "./transform.js";

/** Options shared by the Vite plugin and `withTypedintl`. */
export interface TypedintlBuildOptions {
  /**
   * Directory holding `typedintl.config.ts`; catalog and `exclude` globs are relative to it (the
   * CLI's `--cwd`). @default Vite's `root`; for `withTypedintl`, `process.cwd()`
   */
  readonly root?: string | undefined;
  /** Config file relative to `root` (the CLI's `--config`). @default the CLI's lookup (`typedintl.config.ts`, ...) */
  readonly configPath?: string | undefined;
  /**
   * `false` keeps the ICU parser: `@typedintl/core/syntax/icu` is not replaced and catalogs are only
   * checked for ICU syntax errors, not precompiled. Under Vitest (`VITEST` set, or Vite's mode is
   * `test`) the Vite plugin leaves `@typedintl/core/syntax/icu` alone unless this is `true`, so tests that
   * format inline messages keep working; catalogs are still precompiled.
   *
   * `"client"` precompiles for the browser only: server bundles (Vite environments whose
   * `consumer` is `"server"`, such as SSR or a Cloudflare Worker; the server compilations of
   * Next.js) keep the parser and register no IR, so they do not carry the packed IR of every
   * locale. Their catalogs are still checked for ICU syntax errors and unsafe keys, and marked
   * trusted. For server bundles with a size cap (edge runtimes, Workers), which then parse each
   * message the first time they format it.
   *
   * @default true
   */
  readonly precompile?: boolean | "client" | undefined;
  /**
   * Importers (globs relative to `root`, such as `"src/admin/**"`) whose `@typedintl/core/syntax/icu`
   * imports keep the full parser, for code that formats messages that are not in a catalog. The
   * parser then ships in the chunks that import it.
   */
  readonly exclude?: readonly string[] | undefined;
}

/** A typedintl project: a directory with its own config, whose catalogs it describes. */
export interface CatalogProject {
  /** Real path of the project's root (the directory of its config). */
  readonly root: string;
  /** Real path of the workspace root. */
  readonly workspaceRoot: string;
  /** Its loaded config. */
  readonly config: CliConfig;
  /** Absolute path of its config file, when there is one. */
  readonly configFile: string | undefined;
}

/** Resolved plugin state. */
export interface BuildSetup {
  /** Absolute project root. */
  readonly root: string;
  /** Real path of the workspace root: catalogs above `root` are precompiled inside it. */
  readonly workspaceRoot: string;
  /** Loaded config. */
  readonly config: CliConfig;
  /** Absolute path of the config file, when there is one. */
  readonly configFile: string | undefined;
  /** Absolute paths of every config file read: the config file, then the bases it extends. */
  readonly configFiles: readonly string[];
  /** Whether `@typedintl/core/syntax/icu` is replaced by the parser-free build and IR is registered. */
  readonly precompile: boolean;
  /** Compiles templates with the app's own typedintl (the copy the bundle formats them with). */
  readonly compiler: IcuCompiler;
  /** Absolute path of the app's `@typedintl/core/syntax/icu`, imported by runtime fallbacks. */
  readonly parserImport: string | undefined;
  /** The `exclude` option. */
  readonly exclude: readonly string[];
  /** Problems to show once (catalogs that cannot be precompiled, skipped directories). */
  readonly warnings: readonly string[];
  /** Absolute paths of the catalog files the `catalogs` globs list (empty unless the syntax is ICU). */
  readonly catalogFiles: readonly string[];
  /**
   * The workspace's other projects (packages with a typedintl config of their own): an app may
   * import their catalogs, which their own config describes.
   */
  readonly projects: readonly CatalogProject[];
}

/**
 * The workspace packages with a typedintl config, other than `root`: each loaded on its own. A
 * package whose config does not load is left out, with a warning.
 */
async function loadWorkspaceProjects(
  workspaceRoot: string,
  root: string,
  warnings: string[],
): Promise<CatalogProject[]> {
  let dirs: string[];
  try {
    dirs = await findWorkspacePackages(createDiskSourceProvider(workspaceRoot));
  } catch {
    return [];
  }
  const projects: CatalogProject[] = [];
  for (const dir of dirs) {
    const projectRoot = realDirOf(path.resolve(workspaceRoot, dir));
    if (projectRoot === root) continue;
    try {
      // oxlint-disable-next-line no-await-in-loop -- Projects load in workspace order, so their warnings do too.
      const config = await loadCliConfig(createDiskSourceProvider(projectRoot));
      projects.push({
        root: projectRoot,
        workspaceRoot,
        config,
        configFile: resolveConfigFile(projectRoot),
      });
    } catch (error) {
      warnings.push(
        escapeControls(
          `[typedintl] The config of ${dir} does not load, so its catalogs are not namespaces: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }
  return projects;
}

/** Catalog file types the transforms precompile (not CommonJS `.cjs`: they append ES imports). */
const COVERED_EXT_RE = /\.(?:m?[jt]sx?|cts)$/u;

/**
 * Absolute path of the config file `loadCliConfig` reads: `configPath`, else the first default
 * name that exists in `root`.
 *
 * @param root - Project root.
 * @param configPath - Explicit config path relative to `root`.
 * @returns The path, or `undefined` when there is no config file.
 */
export function resolveConfigFile(root: string, configPath?: string): string | undefined {
  if (configPath !== undefined && configPath.length > 0) return path.resolve(root, configPath);
  return DEFAULT_CONFIG_PATHS.map((name) => path.join(root, name)).find((file) => existsSync(file));
}

/**
 * Whether the plugins can precompile the catalog file `file` (absolute): a supported file type,
 * inside the workspace root and outside `node_modules`.
 *
 * @param file - Absolute catalog path.
 * @param setup - Config, root and workspace root.
 * @returns `true` when the transforms cover it.
 */
export function isCoveredCatalog(
  file: string,
  setup: Pick<BuildSetup, "config" | "root" | "workspaceRoot">,
): boolean {
  return (
    COVERED_EXT_RE.test(file) &&
    isCatalogModule(file, setup.config, setup.root, setup.workspaceRoot)
  );
}

/**
 * Whether `file` (absolute) matches the `catalogs` globs but cannot be precompiled, so a setup
 * that precompiles must be reloaded (and turns precompilation off). For files added in dev.
 *
 * @param file - Absolute path.
 * @param setup - Config, root and workspace root.
 * @returns `true` for a catalog the transforms do not cover.
 */
export function isUncoveredCatalog(
  file: string,
  setup: Pick<BuildSetup, "config" | "root" | "workspaceRoot">,
): boolean {
  // The setup's root is a real path; a watcher may report the file under a symlinked one.
  const real = realPathOf(file);
  const rel = path.relative(setup.root, real).replaceAll("\\", "/");
  // A JSON file is no catalog (the check reports one where catalogs are looked for).
  return (
    !rel.endsWith(".json") &&
    matchesAnyGlob(rel, compileGlobs(catalogGlobs(setup.config))) &&
    !matchesAnyGlob(rel, compileGlobs(setup.config.exclude)) &&
    !isCoveredCatalog(real, setup)
  );
}

const moduleExport = (namespace: unknown, name: string): unknown =>
  typeof namespace === "object" && namespace !== null ? Reflect.get(namespace, name) : undefined;

/**
 * The app's own typedintl parser and IR version, resolved from `root`: catalogs are compiled with
 * the copy the bundle formats them with, so the IR always matches its runtime.
 */
async function loadAppCompiler(
  root: string,
): Promise<{ compiler: IcuCompiler; parserImport: string }> {
  const require = createRequire(path.join(root, "package.json"));
  let runtimePath: string;
  let parserPath: string;
  try {
    runtimePath = require.resolve(RUNTIME_SPECIFIER);
    parserPath = require.resolve(ICU_SPECIFIER);
  } catch (error) {
    throw new Error(
      `[typedintl] Cannot resolve "${RUNTIME_SPECIFIER}" from ${root}. The build plugin precompiles catalogs with the app's own typedintl: install typedintl in the app, or set the plugin's \`root\` to the app directory.`,
      { cause: error },
    );
  }
  const [runtime, parser] = await Promise.all([
    import(pathToFileURL(runtimePath).href) as Promise<unknown>,
    import(pathToFileURL(parserPath).href) as Promise<unknown>,
  ]);
  const version = moduleExport(runtime, "ICU_COMPILED_VERSION");
  const parse = moduleExport(parser, "parseICU");
  if (typeof version !== "number" || typeof parse !== "function") {
    throw new TypeError(
      `[typedintl] The typedintl at ${path.dirname(runtimePath)} cannot read precompiled ICU messages (it has no ICU_COMPILED_VERSION or parseICU): install versions of typedintl and @typedintl/cli that match, or pass \`precompile: false\`.`,
    );
  }
  const pack = await loadAppPacker(require);
  const compiler: IcuCompiler = {
    parse: (template) => moduleExport(Reflect.apply(parse, undefined, [template]), "ir"),
    version,
    pack,
    packEntries: pack,
  };
  return { compiler, parserImport: parserPath.replaceAll("\\", "/") };
}

/**
 * The app's own `packCompiled` (`@typedintl/core/syntax/icu/build`), so the compact payload matches the
 * registry that reads it. It takes templates or `{ template, ref, ir }` entries (the IR comes from
 * the same typedintl's `parseICU`). `undefined` for a typedintl without it: registrations then use
 * verbose IR.
 */
async function loadAppPacker(
  require: NodeJS.Require,
): Promise<((entries: readonly (string | PackInput)[]) => RegistryPayload) | undefined> {
  let buildPath: string;
  try {
    buildPath = require.resolve(BUILD_SPECIFIER);
  } catch {
    return undefined;
  }
  const pack = moduleExport(await import(pathToFileURL(buildPath).href), "packCompiled");
  if (typeof pack !== "function") return undefined;
  return (entries) => {
    const result: unknown = Reflect.apply(pack, undefined, [entries]);
    const source = moduleExport(result, "source");
    const version = moduleExport(result, "version");
    if (typeof source !== "string" || typeof version !== "number") {
      throw new TypeError(
        `[typedintl] ${BUILD_SPECIFIER} returned an unexpected packCompiled result`,
      );
    }
    return { source, version };
  };
}

/** A warning (and `precompile: false`) when a listed catalog cannot be transformed. */
function uncoveredWarning(
  files: readonly string[],
  setup: Pick<BuildSetup, "config" | "root" | "workspaceRoot">,
): string | undefined {
  const uncovered = files.filter(
    (file) => !isCoveredCatalog(path.resolve(setup.root, file), setup),
  );
  if (uncovered.length === 0) return undefined;
  const shown = uncovered.slice(0, 3).join(", ") + (uncovered.length > 3 ? ", ..." : "");
  return escapeControls(
    `[typedintl] These catalogs cannot be precompiled: ${shown} (outside the workspace root ${setup.workspaceRoot}, a CommonJS .cjs module, or not a .ts/.js module). Precompilation is OFF: \`@typedintl/core/syntax/icu\` keeps the ICU parser so their messages still format. Move them inside the workspace to precompile.`,
  );
}

/** The config files (absolute) a failed {@link loadBuildSetup} had reached, by its error. */
const failedLoads = new WeakMap<object, readonly string[]>();

/**
 * The config files a failed {@link loadBuildSetup} had reached: the config and the bases it read
 * before it failed. A dev server watches them, so that fixing a broken base recovers.
 *
 * @param error - What `loadBuildSetup` threw.
 * @returns Absolute paths; none for an error from elsewhere.
 */
export const reachedConfigFiles = (error: unknown): readonly string[] =>
  (typeof error === "object" && error !== null ? failedLoads.get(error) : undefined) ?? [];

/**
 * Load `typedintl.config.ts` and decide whether to precompile: on unless `precompile: false`, the
 * config is not ICU, or a catalog the `catalogs` globs list cannot be transformed (outside the
 * workspace root, or an unsupported file type), which would otherwise fail at runtime.
 *
 * @param options - Plugin options.
 * @param defaultRoot - Root when `options.root` is not set.
 * @returns The resolved setup.
 * @throws When the config is invalid, when JSON catalogs are where the config looks for catalogs
 *   (in any syntax), or when typedintl cannot be loaded from `root` while precompiling.
 */
export async function loadBuildSetup(
  options: TypedintlBuildOptions,
  defaultRoot: string,
): Promise<BuildSetup> {
  const logicalRoot = path.resolve(options.root ?? defaultRoot);
  // The real path, as bundlers report module ids and as the workspace root is found: a root
  // under a symlink (macOS's /var is /private/var) then compares equal to its catalogs.
  const root = realDirOf(logicalRoot);
  const warnings: string[] = [];
  const sources = createDiskSourceProvider(root, {
    onWarning: (message) => {
      warnings.push(escapeControls(`[typedintl] ${message}`));
    },
  });
  const configFile = resolveConfigFile(root, options.configPath);
  const { config, files: configFiles } = await loadCliConfigFiles(
    sources,
    options.configPath,
  ).catch((error: unknown) => {
    // The files the load reached stay watched, so fixing the one that broke it recovers.
    const reached = [
      ...(configFile === undefined ? [] : [configFile]),
      ...attemptedConfigFiles(error).map((file) => path.resolve(root, file)),
    ];
    if (typeof error === "object" && error !== null) failedLoads.set(error, [...new Set(reached)]);
    throw error;
  });
  const base = {
    root,
    workspaceRoot: root,
    config,
    configFile,
    configFiles: [
      ...new Set([
        ...(configFile === undefined ? [] : [configFile]),
        ...configFiles.map((file) => path.resolve(root, file)),
      ]),
    ],
    precompile: false,
    compiler: bundledCompiler,
    parserImport: undefined,
    exclude: options.exclude ?? [],
    warnings,
    catalogFiles: [],
    projects: [] as CatalogProject[],
  };
  // The boundary is searched from the logical root (a symlinked project dir keeps its checkout).
  const workspaceRoot = await findWorkspaceRoot(logicalRoot);
  base.projects = await loadWorkspaceProjects(workspaceRoot, root, warnings);
  const { jsonCatalogFiles } = await import("../catalog/catalog.js");
  const json = await jsonCatalogFiles(sources, config);
  if (json.length > 0) {
    // typedintl no longer loads them (and a precompiled runtime has no parser for them): the build
    // fails, whatever the syntax, rather than an app that fails at runtime.
    throw new Error(
      escapeControls(
        `[typedintl] ${json.slice(0, 3).join(", ")}${json.length > 3 ? ", ..." : ""} ${json.length === 1 ? "is a JSON catalog" : "are JSON catalogs"}, which typedintl no longer loads or precompiles. ${jsonCatalogHint(config, json)}.`,
      ),
    );
  }
  // Other syntaxes are not precompiled; their catalogs are still checked and marked trusted.
  if (config.syntax !== "icu") return { ...base, workspaceRoot };
  const listed = await sources.listFiles(catalogGlobs(config), config.exclude);
  const files = listed.filter((file) => !file.endsWith(".json"));
  const catalogFiles = files.map((file) => path.resolve(root, file));
  const uncovered = uncoveredWarning(files, { config, root, workspaceRoot });
  if (uncovered !== undefined && options.precompile !== false) warnings.push(uncovered);
  const precompile = options.precompile !== false && uncovered === undefined;
  if (!precompile) return { ...base, workspaceRoot, catalogFiles };
  return { ...base, workspaceRoot, catalogFiles, precompile, ...(await loadAppCompiler(root)) };
}

/** Real path of the installed `@typedintl/core` package, so its own modules are never aliased. */
export function typedintlPackageDir(root: string): string | undefined {
  try {
    const pkg = createRequire(path.join(root, "package.json")).resolve(
      "@typedintl/core/package.json",
    );
    return realpathSync(path.dirname(pkg));
  } catch {
    return undefined;
  }
}

/**
 * The project whose catalogs hold `id`, as the setup the transforms read: the app's, else another
 * project's config and root (with the app's compiler). The app's when none does.
 *
 * @param setup - The app's build setup.
 * @param id - A module id (absolute path, optionally with a query).
 * @returns The setup of the project that owns the catalog.
 */
export function projectOf(setup: BuildSetup, id: string): BuildSetup {
  if (isCatalogModule(id, setup.config, setup.root, setup.workspaceRoot)) return setup;
  const project = setup.projects.find((candidate) =>
    isCatalogModule(id, candidate.config, candidate.root, candidate.workspaceRoot),
  );
  return project === undefined
    ? setup
    : { ...setup, config: project.config, root: project.root, configFile: project.configFile };
}

/**
 * Whether `id` is a catalog module of the app or of another project of the workspace (a package
 * the app imports words from).
 *
 * @param setup - The app's build setup.
 * @param id - A module id (absolute path, optionally with a query).
 * @returns `true` for a catalog module of any project.
 */
export function isWorkspaceCatalogModule(setup: BuildSetup, id: string): boolean {
  return [setup, ...setup.projects].some((project) =>
    isCatalogModule(id, project.config, project.root, project.workspaceRoot),
  );
}
