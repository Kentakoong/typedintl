import path from "node:path";
import {
  loadCliConfig,
  parseCliConfig,
  type CliConfig,
  type CliConfigInput,
} from "../project/config.js";
import { createDiskSourceProvider, normalizePosixPath } from "../project/source-provider.js";
import {
  cleanGlob,
  configPaths,
  findWorkspacePackages,
  parseWorkspaceYaml,
  type WorkspaceProject,
} from "../project/workspace-packages.js";
import type { CheckResult, Diagnostic, SourceProvider } from "../types.js";
import {
  checkProjectCached,
  type CachedCheck,
  type PrefixCandidate,
  type CheckCache,
  type CheckOptions,
  type CheckRunOptions,
} from "./checker.js";
import { scanProjectInputs, type ScannedInputs } from "./project-inputs.js";

export { cleanGlob, findWorkspacePackages, parseWorkspaceYaml };
import { createKeyTypeSession, prepareKeyTypes, type KeyTypeProject } from "./key-types.js";
import { createScanPool } from "./scan-worker.js";

/** One package's share of a {@link WorkspaceCheckResult}. */
export interface WorkspacePackageResult {
  /** Package directory, relative to the workspace root (POSIX separators). */
  readonly dir: string;
  /** Config file the package was checked with, relative to the workspace root. */
  readonly configFile: string;
  /** `false` when the package has errors (or warnings, with its `failOnWarnings`). */
  readonly passed: boolean;
  /**
   * The workspace's `error` diagnostics that are the package's: each finding counts once, for the
   * package whose file it is in, when that package reports it too. A finding the workspace drops (a
   * shared key another package uses) counts for none.
   */
  readonly errors: number;
  /** The workspace's `warning` diagnostics that are the package's, counted as `errors` are. */
  readonly warnings: number;
  /** The workspace's `info` diagnostics that are the package's, counted as `errors` are. */
  readonly infos: number;
  /** What the package's check scanned. */
  readonly stats: CheckResult["stats"];
}

/**
 * Result of {@link checkWorkspace}: every package's findings in one {@link CheckResult}, with file
 * paths relative to the workspace root, plus a summary per package.
 */
export interface WorkspaceCheckResult extends CheckResult {
  /** Checked packages, in directory order. */
  readonly packages: readonly WorkspacePackageResult[];
}

/** Options for {@link checkWorkspace}. */
export interface WorkspaceCheckOptions extends Omit<
  CheckOptions,
  "pool" | "workspace" | "scanned"
> {
  /** Package directories to check, relative to the root. @default every workspace package with a config */
  readonly packages?: readonly string[] | undefined;
  /** Adjusts each package's loaded config before its check (the CLI's flag overrides). */
  readonly configure?: ((config: CliConfig, dir: string) => CliConfigInput) | undefined;
  /**
   * Source provider of one package. Defaults to a disk provider at that directory (the same as
   * `typedintl check --cwd <dir>`), or for in-memory sources a view of that directory.
   */
  readonly providerFor?: ((dir: string) => SourceProvider) | undefined;
}

/**
 * The sources of one workspace package: a disk provider at its directory (keeping the root's
 * `allowOutsideRoot`), or for in-memory sources a view of that directory.
 */
export function packageProvider(sources: SourceProvider, dir: string): SourceProvider {
  return sources.root === undefined
    ? memoryView(sources, dir)
    : createDiskSourceProvider(path.join(sources.root, dir), {
        allowOutsideRoot: sources.allowOutsideRoot,
      });
}

/** In-memory sources seen from `dir`: paths relative to it, nothing outside it. */
export function memoryView(sources: SourceProvider, dir: string): SourceProvider {
  const inside = (file: string): string => path.posix.join(dir, file);
  const prefix = `${dir}/`;
  const scope = (glob: string): string =>
    glob.startsWith("!") ? `!${inside(glob.slice(1))}` : inside(normalizePosixPath(glob));
  return {
    kind: sources.kind,
    listFiles: async (patterns, ignore) =>
      (
        await sources.listFiles(
          patterns.map((glob) => scope(glob)),
          ignore?.map((glob) => scope(glob)),
        )
      )
        .filter((file) => file.startsWith(prefix))
        .map((file) => file.slice(prefix.length)),
    readFile: (file) => sources.readFile(inside(file)),
    writeFile: (file, content) => sources.writeFile(inside(file), content),
  };
}

/** `onReferences` for the package at `dir`: its references say which package they are from. */
const scopedReferences = (
  onReferences: CheckRunOptions["onReferences"],
  dir: string,
): CheckRunOptions["onReferences"] =>
  onReferences === undefined
    ? undefined
    : (references) => {
        onReferences(references.map((ref) => ({ ...ref, project: dir === "." ? "" : dir })));
      };

/** `file` of a package, relative to the workspace root. */
const fromRoot = (dir: string, file: string): string => path.posix.normalize(`${dir}/${file}`);

/** The package's findings with workspace-relative paths; findings without a file name its config. */
function rebase(dir: string, configFile: string, diagnostics: readonly Diagnostic[]): Diagnostic[] {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    file: diagnostic.file === undefined ? configFile : fromRoot(dir, diagnostic.file),
  }));
}

/** First config file present in `dir`, relative to the workspace root. */
export async function configFileOf(sources: SourceProvider, dir: string): Promise<string> {
  const found = await sources.listFiles(configPaths(dir));
  return configPaths(dir).find((file) => found.includes(file)) ?? `${dir}/package.json`;
}

/** One package's rebased findings and the catalog files it loaded (workspace-relative). */
interface PackageFindings {
  readonly dir: string;
  readonly diagnostics: readonly Diagnostic[];
  readonly catalogFiles: ReadonlySet<string>;
  readonly failOnWarnings: boolean;
}

const positionKey = (diagnostic: Diagnostic): string =>
  `${diagnostic.file ?? ""}:${diagnostic.line ?? ""}:${diagnostic.column ?? ""}`;

/**
 * Identity of a finding across packages. A finding at a line in a file (a catalog several packages
 * import) is the same finding whichever package reports it, even under another key prefix; one
 * without a line also needs the same message.
 */
const findingKey = (diagnostic: Diagnostic): string =>
  [
    diagnostic.rule,
    positionKey(diagnostic),
    diagnostic.locale ?? "",
    diagnostic.line === undefined ? diagnostic.message : "",
  ].join("\u0000");

/**
 * Findings about what nothing uses: a package reports them for a shared catalog's keys (or its
 * namespace modules) that another package may use (or import).
 */
const UNUSED_RULES: ReadonlySet<string> = new Set(["unused-key", "unused-namespace"]);

/**
 * The `dynamicPrefixes` entries of package `index` that the others make redundant: each key under
 * one that the package does not read is read by another package that loads its file (that package
 * reports it not unused), so the merged run reports none of them unused without the entry.
 */
function redundantInWorkspace(
  findings: readonly PackageFindings[],
  index: number,
  setup: Pick<PackageSetup, "dir" | "configFile">,
  candidates: readonly PrefixCandidate[],
): Diagnostic[] {
  const { dir, configFile } = setup;
  const unusedAt = new Map<number, ReadonlySet<string>>();
  const unusedOf = (other: number): ReadonlySet<string> => {
    let found = unusedAt.get(other);
    if (found === undefined) {
      found = new Set(
        (findings[other]?.diagnostics ?? [])
          .filter((diagnostic) => diagnostic.rule === "unused-key")
          .map((diagnostic) => positionKey(diagnostic)),
      );
      unusedAt.set(other, found);
    }
    return found;
  };
  const readElsewhere = (position: { file: string; line: number; column: number }): boolean => {
    const file = fromRoot(dir, position.file);
    const at = `${file}:${position.line}:${position.column}`;
    return findings.some(
      (other, otherIndex) =>
        otherIndex !== index && other.catalogFiles.has(file) && !unusedOf(otherIndex).has(at),
    );
  };
  return candidates
    .filter((candidate) => candidate.unread.every((position) => readElsewhere(position)))
    .flatMap((candidate) => rebase(dir, configFile, [candidate.diagnostic]));
}

/** Each package's `dynamicPrefixes` entries the others make redundant, into its findings. */
function addRedundantPrefixes(
  findings: PackageFindings[],
  checked: readonly { readonly setup: PackageSetup; readonly check: CachedCheck }[],
): void {
  for (const [index, { setup, check }] of checked.entries()) {
    const redundant = redundantInWorkspace(findings, index, setup, check.prefixCandidates);
    const own = findings[index];
    if (own !== undefined && redundant.length > 0) {
      findings[index] = { ...own, diagnostics: [...own.diagnostics, ...redundant] };
    }
  }
}

/** A finding of the workspace, and the package it counts for. */
interface MergedFinding {
  readonly diagnostic: Diagnostic;
  readonly dir: string;
}

/** A {@link MergedFinding} among the packages that report it: the one with the highest rank. */
interface RankedFinding extends MergedFinding {
  readonly rank: number;
}

const SEVERITY_RANK: Readonly<Record<Diagnostic["severity"], number>> = {
  info: 0,
  warning: 2,
  error: 4,
};
/** Above every severity: what a file's own package reports. */
const OWNER_RANK = 8;

/** The package a file is in: the deepest of `dirs` that holds it. */
const packageOf = (dirs: readonly string[], file: string | undefined): string | undefined =>
  dirs
    .filter((dir) => dir === "." || file?.startsWith(`${dir}/`) === true)
    .toSorted((left, right) => right.length - left.length)[0];

/**
 * The packages' findings as one list: a shared catalog's findings once, and its keys (and
 * namespace modules) unused only when no other package that loads the catalog uses them. A finding
 * several packages report is written as the first one does, and counts for the package its file is in,
 * at that package's severity. Where that package does not report it (no config, or its rule is off),
 * it counts for the strictest that does: the highest severity, then `failOnWarnings`. So the order of
 * the packages never decides whether the run passes.
 */
function mergeFindings(findings: readonly PackageFindings[]): MergedFinding[] {
  const dirs = findings.map(({ dir }) => dir);
  const unusedAt = findings.map(
    (pkg) =>
      new Set(
        pkg.diagnostics
          .filter((item) => UNUSED_RULES.has(item.rule))
          .map((item) => `${item.rule}\0${positionKey(item)}`),
      ),
  );
  const usedElsewhere = (index: number, diagnostic: Diagnostic): boolean =>
    findings.some(
      (other, otherIndex) =>
        otherIndex !== index &&
        diagnostic.file !== undefined &&
        other.catalogFiles.has(diagnostic.file) &&
        unusedAt[otherIndex]?.has(`${diagnostic.rule}\0${positionKey(diagnostic)}`) !== true,
    );
  // In the order first reported.
  const merged = new Map<string, RankedFinding>();
  for (const [index, { dir, diagnostics, failOnWarnings }] of findings.entries()) {
    for (const diagnostic of diagnostics) {
      if (UNUSED_RULES.has(diagnostic.rule) && usedElsewhere(index, diagnostic)) continue;
      const key = findingKey(diagnostic);
      const known = merged.get(key);
      const { severity } = diagnostic;
      const rank =
        SEVERITY_RANK[severity] +
        Number(failOnWarnings) +
        (packageOf(dirs, diagnostic.file) === dir ? OWNER_RANK : 0);
      if (known === undefined) merged.set(key, { diagnostic, dir, rank });
      // As first written (a key under its package's name), with the severity that counts.
      else if (rank > known.rank) {
        merged.set(key, { diagnostic: { ...known.diagnostic, severity }, dir, rank });
      }
    }
  }
  return [...merged.values()];
}

/** How many of `findings` are of each severity. */
function countsOf(
  findings: readonly MergedFinding[],
): Pick<CheckResult, "errors" | "warnings" | "infos"> {
  const count = (severity: Diagnostic["severity"]): number =>
    findings.reduce(
      (total, { diagnostic }) => total + (diagnostic.severity === severity ? 1 : 0),
      0,
    );
  return { errors: count("error"), warnings: count("warning"), infos: count("info") };
}

/** A checked package, before the workspace's findings are counted. */
interface CheckedPackage extends Pick<WorkspacePackageResult, "dir" | "configFile" | "stats"> {
  readonly failOnWarnings: boolean;
}

/**
 * Every package's results folded into one {@link CheckResult}. What passes and every count are of
 * the merged findings, the ones reported: a package's own check does not know what another uses.
 */
function combine(
  findings: readonly MergedFinding[],
  checked: readonly CheckedPackage[],
): WorkspaceCheckResult {
  const byPackage = Map.groupBy(findings, ({ dir }) => dir);
  const packages = checked.map(
    ({ dir, configFile, stats, failOnWarnings }): WorkspacePackageResult => {
      const counts = countsOf(byPackage.get(dir) ?? []);
      const passed = counts.errors === 0 && (!failOnWarnings || counts.warnings === 0);
      return { dir, configFile, passed, ...counts, stats };
    },
  );
  const sum = (pick: (result: WorkspacePackageResult) => number): number =>
    packages.reduce((total, result) => total + pick(result), 0);
  return {
    diagnostics: findings.map(({ diagnostic }) => diagnostic),
    ...countsOf(findings),
    passed: packages.every((result) => result.passed),
    stats: {
      filesScanned: sum((result) => result.stats.filesScanned),
      locales: [...new Set(packages.flatMap((result) => result.stats.locales))].toSorted(),
      totalKeys: sum((result) => result.stats.totalKeys),
      usedKeys: sum((result) => result.stats.usedKeys),
    },
    packages,
  };
}

/**
 * Check every package of a monorepo and report one result (`typedintl check --workspace`). Each
 * package is checked with its own config exactly as `typedintl check --cwd <dir>` would, one after
 * another, scanning source files on one shared worker pool.
 *
 * @param sources - Provider rooted at the workspace root.
 * @param options - Packages to check, per-package config overrides and check options.
 * @returns The combined result, file paths relative to the workspace root, plus a summary per package.
 * @throws When a package's config is invalid (the message names the package).
 * @example
 * ```ts
 * const result = await checkWorkspace(createDiskSourceProvider("."));
 * for (const pkg of result.packages) console.log(pkg.dir, pkg.errors);
 * ```
 */
export function checkWorkspace(
  sources: SourceProvider,
  options: WorkspaceCheckOptions = {},
): Promise<WorkspaceCheckResult> {
  return checkWorkspaceRun(sources, options);
}

/** {@link WorkspaceCheckOptions} and what only the CLI uses (internal). */
export interface WorkspaceRunOptions extends WorkspaceCheckOptions {
  readonly onReferences?: CheckRunOptions["onReferences"];
}

/** {@link checkWorkspace} with the options only the CLI uses (internal). */
export async function checkWorkspaceRun(
  sources: SourceProvider,
  options: WorkspaceRunOptions = {},
): Promise<WorkspaceCheckResult> {
  const found = await findWorkspacePackages(sources);
  const dirs = (options.packages ?? found).map((dir) => cleanGlob(dir));
  // Another project's keys are reported unused only when every project that may read them is here.
  const wholeWorkspace = found.every((dir) => dirs.includes(cleanGlob(dir)));
  const providerFor =
    options.providerFor ?? ((dir: string): SourceProvider => packageProvider(sources, dir));
  const projects = workspaceProjects(sources, dirs, providerFor);
  const pool = createScanPool();
  // Packages that share a tsconfig, or a compiler, load it once per run.
  const keyTypeSession = options.keyTypeSession ?? createKeyTypeSession();
  // Packages that import one shared catalog parse it, and its messages, once per run.
  const cache = runCache();
  const packages: CheckedPackage[] = [];
  const findings: PackageFindings[] = [];
  let ahead: ScanAhead | undefined;
  try {
    const setups = await loadSetups(sources, dirs, providerFor, options.configure);
    // Every package's TypeScript project opens while the packages before it are checked.
    prepareKeyTypes(
      keyTypeSession,
      setups.flatMap((setup) => (setup.status === "rejected" ? [] : [keyTypeProject(setup.value)])),
      options.onDebug,
    );
    // A package's notices come out at its turn, as its references do: none of a package after
    // the one that fails the run.
    const notices = inOrder(setups.length, options.onNotice);
    const optionsOf = (dir: string, index: number): CheckOptions => ({
      ...options,
      onNotice: notices.collect(index),
      pool,
      workspace: async () => ({
        dir,
        projects: (await projects()).filter((project) => project.dir !== dir),
      }),
      wholeWorkspace,
      keyTypeSession,
    });
    // The packages' files are listed and scanned in order, ahead of their checks: a check waiting
    // for its package's types leaves the main thread to the next package's catalogs and scan.
    ahead = scanAhead(setups, (setup, index) =>
      scanProjectInputs(
        setup.provider,
        parseCliConfig(setup.config),
        optionsOf(setup.dir, index),
        cache.catalogs,
      ),
    );
    const { scanned } = ahead;
    const references = inOrder(setups.length, options.onReferences);
    const checked = await checkPackages(
      setups,
      (setup, index) =>
        checkProjectCached(
          setup.provider,
          setup.config,
          {
            ...optionsOf(setup.dir, index),
            scanned: scanned[index],
            onReferences: references.collect(index),
          },
          cache,
        ),
      notices.pass,
    );
    for (const [index, { setup, check }] of checked.entries()) {
      const [{ dir, configFile, config }, { result, catalogFiles }] = [setup, check];
      references.pass(index, scopedReferences(options.onReferences, dir));
      const failOnWarnings = config.failOnWarnings === true;
      findings.push({
        dir,
        failOnWarnings,
        diagnostics: rebase(dir, configFile, result.diagnostics),
        catalogFiles: new Set([...catalogFiles].map((file) => fromRoot(dir, file))),
      });
      packages.push({ dir, configFile, stats: result.stats, failOnWarnings });
    }
    if (wholeWorkspace) addRedundantPrefixes(findings, checked);
  } finally {
    // A scan still under way when a check failed stops before the pool and compilers do.
    await ahead?.stop();
    if (options.keyTypeSession === undefined) await keyTypeSession.close();
    await pool.close();
  }
  return combine(mergeFindings(findings), packages);
}

/** A package to check: its sources, and its config as the run checks it. */
interface PackageSetup {
  readonly dir: string;
  readonly provider: SourceProvider;
  readonly configFile: string;
  readonly config: CliConfigInput;
}

/**
 * The config of every package to check, loaded up front so each package's TypeScript project can
 * open early. A config that does not load still fails the run when its package's turn comes; the
 * packages after it are left out, so nothing of theirs is opened or scanned.
 */
async function loadSetups(
  sources: SourceProvider,
  dirs: readonly string[],
  providerFor: (dir: string) => SourceProvider,
  configure: WorkspaceCheckOptions["configure"],
): Promise<PromiseSettledResult<PackageSetup>[]> {
  const setups = await Promise.allSettled(
    dirs.map(async (dir) => {
      const provider = providerFor(dir);
      const [loaded, configFile] = await Promise.all([
        loadCliConfig(provider).catch((error: unknown) => {
          throw new Error(`${dir}: ${error instanceof Error ? error.message : String(error)}`, {
            cause: error,
          });
        }),
        configFileOf(sources, dir),
      ]);
      const config = withoutNested(configure?.(loaded, dir) ?? loaded, dir, dirs);
      return { dir, provider, configFile, config };
    }),
  );
  const failed = setups.findIndex((setup) => setup.status === "rejected");
  return failed === -1 ? setups : setups.slice(0, failed + 1);
}

/**
 * What the packages' checks give out (references, notices), passed on in package order: the
 * checks may end in any order.
 */
function inOrder<TItem>(
  count: number,
  sink: ((item: TItem) => void) | undefined,
): {
  collect(index: number): ((item: TItem) => void) | undefined;
  pass: (index: number, to?: (item: TItem) => void) => void;
} {
  const held: TItem[][] = Array.from({ length: count }, () => []);
  return {
    collect: (index) =>
      sink === undefined
        ? undefined
        : (item) => {
            held[index]?.push(item);
          },
    pass: (index, to = sink) => {
      for (const item of held[index] ?? []) to?.(item);
      held[index] = [];
    },
  };
}

/** What the packages of one run share: parsed catalog files and messages. */
function runCache(): CheckCache {
  return {
    catalogs: {
      keyOf: (provider, file) =>
        provider.root === undefined ? undefined : path.resolve(provider.root, file),
      entries: new Map(),
    },
    icu: new Map(),
  };
}

/**
 * Each package's check, going on once its scan and types are in, whichever package's come first.
 * The results are in package order, and the first package's failure (its config's, or its
 * check's) is the run's: it is thrown once every package before it has passed, without waiting
 * for the packages after it. `onTurn` is called with each package's index as its turn passes.
 */
async function checkPackages(
  setups: readonly PromiseSettledResult<PackageSetup>[],
  check: (setup: PackageSetup, index: number) => Promise<CachedCheck>,
  onTurn: (index: number) => void,
): Promise<{ readonly setup: PackageSetup; readonly check: CachedCheck }[]> {
  const checks = setups.map(async (setup, index) => {
    if (setup.status === "rejected") throw setup.reason;
    return { setup: setup.value, check: await check(setup.value, index) };
  });
  // The checks after a failed one are not awaited.
  for (const running of checks) running.catch(() => undefined);
  const out: { readonly setup: PackageSetup; readonly check: CachedCheck }[] = [];
  for (const [index, running] of checks.entries()) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each package in turn
      out.push(await running);
    } finally {
      onTurn(index);
    }
  }
  return out;
}

/** The packages' scans, run one after another ahead of their checks. */
interface ScanAhead {
  /** Each package's scan, by index; a rejected setup's rejects, and is not awaited. */
  readonly scanned: readonly Promise<ScannedInputs>[];
  /** Start no more scans, and wait for the one under way. */
  stop(): Promise<void>;
}

function scanAhead(
  setups: readonly PromiseSettledResult<PackageSetup>[],
  scan: (setup: PackageSetup, index: number) => Promise<ScannedInputs>,
): ScanAhead {
  let stopped = false;
  let last: Promise<unknown> = Promise.resolve();
  const scanned = setups.map((setup, index) => {
    // One scan at a time: the packages share the scan threads.
    const next = last.then(() => {
      if (stopped) throw new Error("The workspace check stopped.");
      if (setup.status === "rejected") throw new Error("The package's config did not load.");
      return scan(setup.value, index);
    });
    last = next.catch(() => undefined);
    // Each is awaited at its package's turn, which a failed check may never reach.
    next.catch(() => undefined);
    return next;
  });
  return {
    scanned,
    async stop() {
      stopped = true;
      await last;
    },
  };
}

/** Where a package's TypeScript types are read, as its config says. */
const keyTypeProject = ({ provider, config }: PackageSetup): KeyTypeProject => ({
  root: provider.kind === "disk" ? provider.root : undefined,
  // The config's default.
  enabled: config.keyTypes ?? true,
  tsconfig: config.tsconfig,
});

/**
 * Every workspace package with a typedintl config (the checked ones and any other), loaded once on
 * first need: a package may import the namespaces of another. A config that does not load leaves
 * its package out here (its own check reports it).
 */
function workspaceProjects(
  sources: SourceProvider,
  checked: readonly string[],
  providerFor: (dir: string) => SourceProvider,
): () => Promise<readonly WorkspaceProject[]> {
  let found: Promise<WorkspaceProject[]> | undefined;
  return () => {
    found ??= (async () => {
      const discovered = await findWorkspacePackages(sources).catch(() => []);
      const dirs = [...new Set([...checked, ...discovered.map((dir) => cleanGlob(dir))])];
      const loaded = await Promise.all(
        dirs.map(async (dir): Promise<WorkspaceProject | undefined> => {
          const provider = providerFor(dir);
          const config = await loadCliConfig(provider).catch(() => undefined);
          return config === undefined ? undefined : { dir, sources: provider, config };
        }),
      );
      return loaded.filter((project) => project !== undefined);
    })();
    return found;
  };
}

/**
 * `config` with the packages nested in `dir` excluded: each is checked on its own, so the outer
 * package does not scan (and report) its files again.
 */
export function withoutNested(
  config: CliConfigInput,
  dir: string,
  dirs: readonly string[],
): CliConfigInput {
  const prefix = dir === "." ? "" : `${dir}/`;
  const nested = dirs
    .filter((other) => other !== dir && other.startsWith(prefix))
    .map((other) => `${other.slice(prefix.length)}/**`);
  if (nested.length === 0) return config;
  return { ...config, exclude: [...(config.exclude ?? parseCliConfig({}).exclude), ...nested] };
}
