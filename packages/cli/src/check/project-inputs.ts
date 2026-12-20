import path from "node:path";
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
import {
  createKeyTypeSession,
  prepareKeyTypes,
  resolveTypedKeys,
  type KeyTypeSession,
  type TypedKeyResult,
  type UnreadKeyTypes,
} from "./key-types.js";
import { linkNamespaces, type NamespaceFinding } from "./namespaces.js";
import {
  FILE_READ_CONCURRENCY,
  mapWithConcurrency,
  scanSourceFiles,
  type ScanItem,
  type ScanPool,
} from "./scan-worker.js";
import type { FileScanResult } from "./scanner.js";

export type { NamespaceFinding };
export type { DynamicKeyFinding, ExtractedKeyRef, FileScanResult } from "./scanner.js";
export type { UnreadKeyTypes } from "./key-types.js";

/** Runtime options of a check that reading its inputs uses. */
export interface InputOptions {
  /** Receives debug lines (worker pool size, fallbacks), e.g. for `typedintl check --verbose`. */
  readonly onDebug?: ((message: string) => void) | undefined;
  /**
   * The workspace around the project, whose packages' namespaces the project may import. Default:
   * found from the root of a disk provider (none for an in-memory one).
   */
  readonly workspace?: CheckWorkspace | undefined;
  /**
   * Whether the run checks every project of the workspace (`checkWorkspace` without `packages`).
   * Only then is another project's key reported unused: the merge keeps it when no project that
   * imports its namespace reads it. A check of fewer projects cannot see every reader.
   */
  readonly wholeWorkspace?: boolean | undefined;
  /**
   * A line for the user whatever the verbosity: TypeScript types that should have been read (see
   * the config's `keyTypes`) could not be.
   */
  readonly onNotice?: ((message: string) => void) | undefined;
}

/** {@link InputOptions} and what only the CLI and `checkWorkspace` use (internal, not exported from the package). */
export interface InputRunOptions extends InputOptions {
  /** Scan threads to reuse (see `createScanPool`); `checkWorkspace` shares one across packages. */
  readonly pool?: ScanPool | undefined;
  /**
   * The TypeScript programs keys built from variables are resolved with (see
   * `createKeyTypeSession`); `checkWorkspace` shares one across packages, and starts every
   * package's (`prepareKeyTypes`). Without it the check starts its own and stops it again.
   */
  readonly keyTypeSession?: KeyTypeSession | undefined;
  /**
   * The project's catalogs and scans, read ahead of its check ({@link scanProjectInputs}, with the
   * same config and options): `checkWorkspace` scans the packages after the one being checked
   * while it waits for its types.
   */
  readonly scanned?: Promise<ScannedInputs> | undefined;
}

/** Single-file components the scanner cannot parse (it reads JavaScript and TypeScript). */
const UNSUPPORTED_SOURCE_RE = /\.(?:vue|svelte)$/u;

/** Disk providers let scanners read files themselves (no content cloned to workers). */
async function scanCode(
  sources: SourceProvider,
  config: CliConfig,
  codeFiles: readonly string[],
  { onDebug, pool }: InputRunOptions,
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
    deferKeyTypes: true,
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
  /** TypeScript types were read for the keys built from variables (or none needed them). */
  readonly keyTypesRead: boolean;
  /** Why the types those keys needed were not read, and where (see `TypedKeyResult.unread`). */
  readonly keyTypesUnread?: UnreadKeyTypes | undefined;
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
  /**
   * Whether the namespace of a catalog file is compared in `locale`: another project's namespace
   * only in that project's own locales, the project's own in all of its.
   */
  readonly compares: (file: string, locale: string) => boolean;
  /**
   * The prefix of the namespace a catalog file holds when it is another project's
   * (`packages/ui:button`), for `packages/ui:button.ok`; `undefined` for the project's own.
   */
  readonly foreignNamespaceOf: (file: string) => string | undefined;
  /** Whether unused-key may report another project's keys (the run checks every project). */
  readonly reportsForeignUnused: boolean;
}

const moduleKey = (namespace: string, locale: string): string => `${namespace}\0${locale}`;

function indexCatalogs(input: {
  readonly modules: readonly ListedCatalogFile[];
  readonly locales: ReadonlySet<string>;
  readonly defaultLocale: string;
  readonly foreignLocales: ReadonlyMap<string, ReadonlySet<string>>;
  readonly reportsForeignUnused: boolean;
}): CatalogIndex {
  const { modules, locales, defaultLocale, foreignLocales, reportsForeignUnused } = input;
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
    compares: (file, locale) => {
      const namespace = namespaces.get(file);
      const own = namespace === undefined ? undefined : foreignLocales.get(namespace);
      return own === undefined || own.has(locale);
    },
    foreignNamespaceOf: (file) => {
      const namespace = namespaces.get(file);
      return namespace !== undefined && foreignLocales.has(namespace) ? namespace : undefined;
    },
    reportsForeignUnused,
  };
}

/** What a check reads before the keys built from variables are resolved: their types are being read. */
export interface ScannedInputs {
  readonly unsupported: readonly string[];
  readonly catalogFiles: ReadonlySet<string>;
  readonly codeFiles: readonly string[];
  /** The project's own catalogs. */
  readonly loaded: LoadedCatalogs;
  /** The scans with their keys built from variables resolved, once the types are read. */
  readonly typed: Promise<TypedKeyResult>;
}

/**
 * Load catalogs and scan source files at the same time: scan workers run while the main thread
 * parses catalogs. Files are listed in the same order as a sequential run (catalogs first), and a
 * catalog failure wins over a scan failure, as it would sequentially. Then start resolving the
 * keys built from variables by their types: the compiler answers while the check goes on.
 *
 * @param sources - The project's files.
 * @param config - Its config.
 * @param options - Scan options, and the run's compilers.
 * @param parseCache - Parsed catalog files to reuse.
 * @returns The catalogs and files, and the scans as they will be once the types are read.
 */
export async function scanProjectInputs(
  sources: SourceProvider,
  config: CliConfig,
  options: InputRunOptions,
  parseCache: CatalogParseCache | undefined,
): Promise<ScannedInputs> {
  const catalogFiles = await listCatalogFiles(sources, config);
  const discovered = await sources.listFiles(config.include, config.exclude);
  const candidates = discovered.filter((file) => !catalogFiles.has(file));
  const unsupported = candidates.filter((file) => UNSUPPORTED_SOURCE_RE.test(file));
  const codeFiles =
    unsupported.length === 0
      ? candidates
      : candidates.filter((file) => !UNSUPPORTED_SOURCE_RE.test(file));
  const scanning = Promise.allSettled([
    loadCatalogs(sources, config, parseCache),
    scanCode(sources, config, codeFiles, options),
  ]);
  const root = sources.kind === "disk" ? sources.root : undefined;
  const [loaded, scans] = await scanning;
  if (loaded.status === "rejected") throw loaded.reason;
  if (scans.status === "rejected") throw scans.reason;
  const typed = resolveTypedKeys(scans.value, {
    root,
    // As the compilers name them: absolute, with forward slashes on Windows too.
    catalogFiles:
      root === undefined
        ? undefined
        : new Set([...catalogFiles].map((file) => path.resolve(root, file).replaceAll("\\", "/"))),
    enabled: config.keyTypes,
    tsconfig: config.tsconfig,
    session: options.keyTypeSession,
    onDebug: options.onDebug,
    onNotice: options.onNotice,
  });
  // Awaited by the check; a run that stops first must not leave it rejected unhandled.
  typed.catch(() => undefined);
  return { unsupported, catalogFiles, codeFiles, loaded: loaded.value, typed };
}

/**
 * The inputs of a check: its catalogs and scans ({@link scanProjectInputs}, or those of
 * `options.scanned`), the keys built from variables resolved by their types, then the namespaces
 * the files import, and those of other projects loaded in this project's locales. The project's
 * TypeScript project opens from the start, while the files are listed and scanned.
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
  options: InputRunOptions,
  parseCache: CatalogParseCache | undefined,
): Promise<ProjectInputs> {
  const root = sources.kind === "disk" ? sources.root : undefined;
  const ownSession =
    options.scanned === undefined &&
    options.keyTypeSession === undefined &&
    config.keyTypes &&
    root !== undefined
      ? createKeyTypeSession()
      : undefined;
  try {
    let { scanned } = options;
    if (scanned === undefined) {
      const session = options.keyTypeSession ?? ownSession;
      if (session !== undefined) {
        prepareKeyTypes(
          session,
          [{ root, enabled: config.keyTypes, tsconfig: config.tsconfig }],
          options.onDebug,
        );
      }
      scanned = scanProjectInputs(
        sources,
        config,
        { ...options, keyTypeSession: session },
        parseCache,
      );
    }
    return await linkProjectInputs(sources, config, { ...options, parseCache }, await scanned);
  } finally {
    await ownSession?.close();
  }
}

async function linkProjectInputs(
  sources: SourceProvider,
  config: CliConfig,
  options: InputRunOptions & { readonly parseCache: CatalogParseCache | undefined },
  scanned: ScannedInputs,
): Promise<ProjectInputs> {
  const { unsupported, catalogFiles, codeFiles, loaded } = scanned;
  const typed = await scanned.typed;
  const link = await linkNamespaces({
    sources,
    config,
    loaded,
    scans: typed.scans,
    workspace: options.workspace ?? diskWorkspace(sources),
  });
  const foreign = link.foreign.map((file) => file.file);
  const merged = await loadMoreCatalogs(sources, loaded, link.foreign, options.parseCache);
  return {
    unsupported,
    loaded: merged,
    catalogFiles,
    readCatalogFiles: foreign.length === 0 ? catalogFiles : new Set([...catalogFiles, ...foreign]),
    codeFiles,
    scans: link.scans,
    keyTypesRead: typed.read,
    ...(typed.unread === undefined ? {} : { keyTypesUnread: typed.unread }),
    namespaceFindings: link.findings,
    catalogIndex: indexCatalogs({
      modules: [...loaded.modules, ...link.foreign],
      locales: new Set(merged.catalogs.keys()),
      defaultLocale: config.defaultLocale,
      foreignLocales: link.foreignLocales,
      reportsForeignUnused: options.wholeWorkspace === true,
    }),
  };
}
