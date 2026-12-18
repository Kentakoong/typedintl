import { parentLocales } from "@typedintl/shared";
import {
  listCatalogFiles,
  loadCatalogs,
  loadMoreCatalogs,
  type CatalogParseCache,
  type ListedCatalogFile,
  type LoadedCatalogs,
} from "../catalog/catalog.js";
import type { CliConfig } from "../project/config.js";
import { diskWorkspace, type CheckWorkspace } from "../project/workspace-packages.js";
import type { SourceProvider } from "../types.js";
import { linkNamespaces, ownerUsage, type KeyUsage, type NamespaceFinding } from "./namespaces.js";
import {
  FILE_READ_CONCURRENCY,
  mapWithConcurrency,
  scanSourceFiles,
  type ScanItem,
  type ScanPool,
} from "./scan-worker.js";
import type { FileScanResult } from "./scanner.js";

export type { KeyUsage, NamespaceFinding };

/** Runtime options of a check that reading its inputs uses. */
export interface InputOptions {
  /** Receives debug lines (worker pool size, fallbacks), e.g. for `typedintl check --verbose`. */
  readonly onDebug?: ((message: string) => void) | undefined;
  /** Scan threads to reuse (see `createScanPool`); `checkWorkspace` shares one across packages. */
  readonly pool?: ScanPool | undefined;
  /**
   * The workspace around the project, whose packages' namespaces the project may import. Default:
   * found from the root of a disk provider (none for an in-memory one).
   */
  readonly workspace?: CheckWorkspace | undefined;
  /**
   * Whether the run checks the workspace project in `dir` itself (`checkWorkspace`): its own reads
   * of its namespaces then count when the findings merge, so they are not scanned again here.
   */
  readonly checkedInRun?: ((dir: string) => boolean) | undefined;
}

/** Single-file components the scanner cannot parse (it reads JavaScript and TypeScript). */
const UNSUPPORTED_SOURCE_RE = /\.(?:vue|svelte)$/u;

/** Disk providers let scanners read files themselves (no content cloned to workers). */
async function scanCode(
  sources: SourceProvider,
  config: CliConfig,
  codeFiles: readonly string[],
  { onDebug, pool }: InputOptions,
): Promise<readonly FileScanResult[]> {
  const workerOption = config.workers;
  const useWorkers = sources.kind === "disk" && workerOption !== false && workerOption !== 0;
  const maxWorkers = typeof workerOption === "number" ? workerOption : undefined;
  // Other providers are read here with bounded concurrency.
  const scanItems: ScanItem[] =
    sources.root === undefined
      ? await mapWithConcurrency(codeFiles, FILE_READ_CONCURRENCY, async (file) => ({
          file,
          content: await sources.readFile(file),
        }))
      : codeFiles.map((file) => ({ file }));

  return scanSourceFiles(scanItems, {
    root: sources.root,
    allowedStrings: config.allowedStrings,
    ignoreComponents: config.ignoreComponents,
    translationFunctions: config.translationFunctions,
    translationHooks: config.translationHooks,
    useWorkers,
    maxWorkers,
    onDebug,
    pool,
  });
}

/** What a check reads: catalogs, scanned source files, and the namespaces those import. */
export interface ProjectInputs {
  /** `.vue` / `.svelte` files `include` matched: not parsed, reported once per extension. */
  readonly unsupported: readonly string[];
  /** The project's catalogs, with the namespaces it imports from other projects merged in. */
  readonly loaded: LoadedCatalogs;
  /** Files the `catalogs` patterns match, before locale filtering. */
  readonly catalogFiles: ReadonlySet<string>;
  /** {@link catalogFiles} plus the other projects' catalog files read for imported namespaces. */
  readonly readCatalogFiles: ReadonlySet<string>;
  readonly codeFiles: readonly string[];
  /** The scans, keys read through an imported namespace under its prefix. */
  readonly scans: readonly FileScanResult[];
  /** What the namespace rules found. */
  readonly namespaceFindings: readonly NamespaceFinding[];
  /** The project's catalog modules and the other projects' ones it imports (under their prefix). */
  readonly catalogIndex: CatalogIndex;
  /**
   * What the other projects whose namespaces the project imports read of them in their own source
   * files: keys only (under their prefix here), to count as used, never reported.
   */
  readonly usageScans: readonly KeyUsage[];
}

/** The catalog modules a check reads, by file and by namespace and locale, and the locales' parents. */
export interface CatalogIndex {
  /** The namespace a catalog file holds. */
  readonly namespaceOf: (file: string) => string | undefined;
  /** The file of `namespace` in `locale`. */
  readonly fileOf: (namespace: string, locale: string) => string | undefined;
  /**
   * The BCP 47 parents of `locale` among the catalogs' locales, nearest first, the default locale
   * left out: a regional locale is sparse, its parents fill in (as at run time).
   */
  readonly parentsOf: (locale: string) => readonly string[];
}

const moduleKey = (namespace: string, locale: string): string => `${namespace}\0${locale}`;

function indexCatalogs(
  modules: readonly ListedCatalogFile[],
  locales: ReadonlySet<string>,
  defaultLocale: string,
): CatalogIndex {
  const namespaces = new Map<string, string>();
  const files = new Map<string, string>();
  for (const module of modules) {
    namespaces.set(module.file, module.namespace);
    const at = moduleKey(module.namespace, module.locale);
    if (!files.has(at)) files.set(at, module.file);
  }
  return {
    namespaceOf: (file) => namespaces.get(file),
    fileOf: (namespace, locale) => files.get(moduleKey(namespace, locale)),
    parentsOf: (locale) =>
      parentLocales(locale, (parent) => parent !== defaultLocale && locales.has(parent)),
  };
}

/** A project's own source files (its `include`, catalogs and unsupported files left out). */
async function codeFilesOf(sources: SourceProvider, config: CliConfig): Promise<string[]> {
  const [catalogFiles, discovered] = await Promise.all([
    listCatalogFiles(sources, config),
    sources.listFiles(config.include, config.exclude),
  ]);
  return discovered.filter((file) => !catalogFiles.has(file) && !UNSUPPORTED_SOURCE_RE.test(file));
}

/**
 * Load catalogs and scan source files at the same time: scan workers run while the main thread
 * parses catalogs. Files are listed in the same order as a sequential run (catalogs first), and a
 * catalog failure wins over a scan failure, as it would sequentially. Then resolve the namespaces
 * the files import, and load those of other projects in this project's locales.
 *
 * @param sources - The project's files.
 * @param config - Its config.
 * @param options - Scan and workspace options.
 * @param parseCache - Parsed catalog files to reuse.
 * @returns The inputs of the check.
 */
export async function loadProjectInputs(
  sources: SourceProvider,
  config: CliConfig,
  options: InputOptions,
  parseCache: CatalogParseCache | undefined,
): Promise<ProjectInputs> {
  const catalogFiles = await listCatalogFiles(sources, config);
  const discovered = await sources.listFiles(config.include, config.exclude);
  const candidates = discovered.filter((file) => !catalogFiles.has(file));
  const unsupported = candidates.filter((file) => UNSUPPORTED_SOURCE_RE.test(file));
  const codeFiles =
    unsupported.length === 0
      ? candidates
      : candidates.filter((file) => !UNSUPPORTED_SOURCE_RE.test(file));
  const [loaded, scans] = await Promise.allSettled([
    loadCatalogs(sources, config, parseCache),
    scanCode(sources, config, codeFiles, options),
  ]);
  if (loaded.status === "rejected") throw loaded.reason;
  if (scans.status === "rejected") throw scans.reason;
  const link = await linkNamespaces({
    sources,
    config,
    loaded: loaded.value,
    scans: scans.value,
    workspace: options.workspace ?? diskWorkspace(sources),
  });
  const foreign = link.foreign.map((file) => file.file);
  const owners = link.owners.filter((owner) => options.checkedInRun?.(owner.project.dir) !== true);
  const usage = await Promise.all(
    owners.map((owner) =>
      ownerUsage(owner, async (ownerSources, ownerConfig) =>
        scanCode(ownerSources, ownerConfig, await codeFilesOf(ownerSources, ownerConfig), options),
      ),
    ),
  );
  const merged = await loadMoreCatalogs(sources, loaded.value, link.foreign, parseCache);
  return {
    unsupported,
    loaded: merged,
    catalogFiles,
    readCatalogFiles: foreign.length === 0 ? catalogFiles : new Set([...catalogFiles, ...foreign]),
    codeFiles,
    scans: link.scans,
    namespaceFindings: link.findings,
    catalogIndex: indexCatalogs(
      [...loaded.value.modules, ...link.foreign],
      new Set(merged.catalogs.keys()),
      config.defaultLocale,
    ),
    usageScans: usage.flat(),
  };
}
