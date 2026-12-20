import path from "node:path";
import {
  catalogFilesInMergeOrder,
  inferLocaleAndNamespace,
  type ListedCatalogFile,
} from "../catalog/catalog.js";
import { matchCatalogFile } from "../catalog/patterns.js";
import type { CliConfig } from "../project/config.js";
import { compileGlobs } from "../project/source-provider.js";
import type { CheckResult, SourceProvider } from "../types.js";
import type { KeyReference } from "./checker.js";

/**
 * Helpers of the `check` flags that change what a run reports: `--files` and `--print-inputs`.
 */

/** `file` as the report names it: relative to `root`, POSIX separators. */
function reported(root: string | undefined, file: string): string {
  const posix = file.split(path.sep).join("/");
  const relative =
    root !== undefined && path.isAbsolute(file)
      ? path.relative(root, file).split(path.sep).join("/")
      : posix;
  return path.posix.normalize(relative.replace(/^\.\//u, ""));
}

/** A project of a run: its directory from the report's root (`""` for a single project). */
export interface FilesProject {
  readonly dir: string;
  readonly sources: SourceProvider;
  readonly config: CliConfig;
}

/** What `--files` makes of the paths it was given. */
export interface FilesPlan {
  /** The files whose findings are reported, relative to the report's root. */
  readonly files: ReadonlySet<string>;
  /** Paths that match no file and no catalog of a project (deleted, renamed or mistyped). */
  readonly unmatched: readonly string[];
  /** Paths outside the project, which are ignored. */
  readonly outside: readonly string[];
}

/** The locale and namespace a path has as a catalog of `config`, whether or not the file exists. */
function catalogEntryOf(
  config: CliConfig,
  file: string,
): { readonly locale: string; readonly namespace: string } | undefined {
  if (!Array.isArray(config.catalogs)) return undefined;
  if (config.catalogPatterns !== undefined) {
    return matchCatalogFile(file, config.catalogPatterns, undefined);
  }
  if (!compileGlobs(config.catalogs).some((glob) => glob.test(file))) return undefined;
  return inferLocaleAndNamespace(file, config.catalogs, config.locales);
}

/** Whether `key` is read from the namespace `namespace` ("" holds a whole locale). */
const inNamespace = (namespace: string, key: string): boolean =>
  namespace === "" || key === namespace || key.startsWith(`${namespace}.`);

const joined = (dir: string, file: string): string =>
  dir === "" ? file : path.posix.normalize(`${dir}/${file}`);

/** What {@link planFiles} gathers while it reads the paths. */
interface PlanState {
  readonly projects: readonly FilesProject[];
  readonly references: readonly KeyReference[];
  readonly root: SourceProvider;
  readonly files: Set<string>;
  readonly unmatched: string[];
  readonly outside: string[];
  /** Namespaces whose catalogs are added (a named source reads them), by project directory. */
  readonly read: Map<string, Set<string>>;
  /** Namespaces of a named catalog: their catalogs and readers are added, by project directory. */
  readonly changed: Map<string, Set<string>>;
  /** Projects with a named source that reads no key: every catalog they load is added. */
  readonly everything: Set<string>;
  /** Each project's catalogs, as the project loads them: files relative to the report's root. */
  readonly listings: Map<string, readonly ListedCatalogFile[]>;
}

const addNamespace = (map: Map<string, Set<string>>, dir: string, namespace: string): void => {
  map.set(dir, (map.get(dir) ?? new Set<string>()).add(namespace));
};

/** The catalogs `project` loads, which may sit in other packages (`../web/locales/**`). */
async function listCatalogs(project: FilesProject): Promise<ListedCatalogFile[]> {
  const found = await catalogFilesInMergeOrder(project.sources, project.config).catch(() => []);
  return found.map((entry) => ({
    file: joined(project.dir, entry.file),
    locale: entry.locale,
    namespace: entry.namespace,
  }));
}

/** The project whose directory holds `file` (the deepest one), if any. */
const ownerOf = (projects: readonly FilesProject[], file: string): FilesProject | undefined =>
  projects
    .filter((project) => project.dir === "" || file.startsWith(`${project.dir}/`))
    .toSorted((left, right) => right.dir.length - left.dir.length)[0];

/** `file` (relative to the report's root) as `project` names it. */
const within = (project: FilesProject, file: string): string =>
  project.dir === "" ? file : path.posix.relative(project.dir, file);

/**
 * Notes `file` as a catalog of each project that loads it, existing or not (a deleted catalog still
 * matches the project's `catalogs`). A catalog of a package other projects load is a catalog of
 * each of them: their readers are affected too.
 *
 * @returns Whether some project takes it for a catalog.
 */
function noteCatalog(state: PlanState, file: string, exists: boolean): boolean {
  let claimed = false;
  for (const project of state.projects) {
    const listed = state.listings.get(project.dir) ?? [];
    const entry =
      listed.find((candidate) => candidate.file === file) ??
      (exists ? undefined : catalogEntryOf(project.config, within(project, file)));
    if (entry === undefined) continue;
    addNamespace(state.changed, project.dir, entry.namespace);
    claimed = true;
  }
  return claimed;
}

/**
 * Notes the namespaces the source `file` reads, in each project that reads through it, for their
 * catalogs (which may be another package's) to be added.
 *
 * @returns Whether the file reads any key.
 */
function noteReads(state: PlanState, file: string): boolean {
  let reads = false;
  for (const reference of state.references) {
    const dir = reference.project ?? "";
    if (joined(dir, reference.file) !== file) continue;
    reads = true;
    for (const listing of state.listings.get(dir) ?? []) {
      if (inNamespace(listing.namespace, reference.key))
        addNamespace(state.read, dir, listing.namespace);
    }
  }
  return reads;
}

/** Reads one `--files` path into `state`. */
async function planPath(state: PlanState, given: string): Promise<void> {
  const file = reported(state.root.root, given);
  if (file === ".." || file.startsWith("../") || path.isAbsolute(file)) {
    state.outside.push(given);
    return;
  }
  state.files.add(file);
  const owner = ownerOf(state.projects, file);
  const dir = owner?.dir ?? "";
  const local = dir === "" ? file : file.slice(dir.length + 1);
  const found = (await (owner?.sources ?? state.root).listFiles([local, `${local}/**`])).map(
    (entry) => joined(dir, entry),
  );
  for (const entry of found) state.files.add(entry);
  let matched = found.length > 0;
  // A path that no longer exists may have been a catalog or a source file.
  for (const target of found.length > 0 ? found : [file]) {
    matched = noteTarget(state, owner, target, found.length > 0) || matched;
  }
  if (!matched) state.unmatched.push(given);
}

/** Notes one file `--files` names: as a catalog, or a source file. Whether it is either. */
function noteTarget(
  state: PlanState,
  owner: FilesProject | undefined,
  target: string,
  exists: boolean,
): boolean {
  const catalog = noteCatalog(state, target, exists);
  const reads = noteReads(state, target);
  // A source file that reads no key may have read some before: its project's catalogs are checked.
  const source =
    owner !== undefined &&
    !catalog &&
    compileGlobs(owner.config.include).some((glob) => glob.test(within(owner, target)));
  if (source && !reads) state.everything.add(owner.dir);
  return catalog || source;
}

/** Adds the catalogs, and the readers, of the namespaces the paths touched. */
function expandNamespaces(state: PlanState): void {
  for (const project of state.projects) {
    const changed = state.changed.get(project.dir);
    const read = state.read.get(project.dir);
    const all = state.everything.has(project.dir);
    for (const entry of state.listings.get(project.dir) ?? []) {
      if (all || read?.has(entry.namespace) === true || changed?.has(entry.namespace) === true) {
        state.files.add(entry.file);
      }
    }
    if (changed === undefined) continue;
    for (const reference of state.references) {
      if ((reference.project ?? "") !== project.dir) continue;
      if ([...changed].some((namespace) => inNamespace(namespace, reference.key))) {
        state.files.add(joined(project.dir, reference.file));
      }
    }
  }
}

/**
 * What `--files` reports for the paths it names: each path, a directory's files, and what the
 * paths change elsewhere:
 *
 * - a catalog: its namespace's file in every other language (a changed English file puts missing
 *   keys in them), and the source files that read the namespace (a removed key is undefined there);
 * - a source file: the catalogs of the namespaces it reads (a key it stopped reading is unused),
 *   or, when it reads no key (it may have read some before), every catalog its project loads;
 * - catalogs another package loads count for each package that loads them, readers included;
 * - a catalog path that no longer exists: as a catalog, so its sibling languages are checked.
 *
 * @param projects - The run's projects: one, or each package of a workspace.
 * @param named - The `--files` values.
 * @param references - The keys the run's sources read.
 * @param root - Provider of the report's root, which holds a path no project owns.
 * @returns The files to report, and the paths that matched nothing.
 */
export async function planFiles(
  projects: readonly FilesProject[],
  named: readonly string[],
  references: readonly KeyReference[],
  root: SourceProvider,
): Promise<FilesPlan> {
  const state: PlanState = {
    projects,
    references,
    root,
    files: new Set(),
    unmatched: [],
    outside: [],
    read: new Map(),
    changed: new Map(),
    everything: new Set(),
    listings: new Map(),
  };
  await Promise.all(
    projects.map(async (project) => {
      state.listings.set(project.dir, await listCatalogs(project));
    }),
  );
  // One path at a time: warnings keep the order of the paths.
  for (const given of named) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- as above
    await planPath(state, given);
  }
  expandNamespaces(state);
  return { files: state.files, unmatched: state.unmatched, outside: state.outside };
}

/**
 * `result` with only the findings in `files`. What a git hook wants: the whole project is still
 * read (a key is unused only if nothing else reads it), but it reports, and fails on, only the
 * files that changed. A finding without a file (a project-level one) is not in any file, so it is
 * left out.
 *
 * @param result - The full result.
 * @param files - Files whose findings are kept, relative to the report's root.
 * @param failOnWarnings - Whether a warning in a file fails the run, by the file's path.
 * @returns The restricted result.
 */
export function restrictToFiles<TResult extends CheckResult>(
  result: TResult,
  files: ReadonlySet<string>,
  failOnWarnings: (file: string) => boolean,
): TResult {
  const diagnostics = result.diagnostics.filter(
    (diagnostic) => diagnostic.file !== undefined && files.has(diagnostic.file),
  );
  const counts = countsOf(diagnostics, failOnWarnings);
  const packages = packagesOf(result);
  return {
    ...result,
    diagnostics,
    ...counts,
    // A workspace result's packages count what is left in their directories, as the whole does.
    ...(packages === undefined
      ? {}
      : {
          packages: packages.map((pkg) =>
            Object.assign(
              {},
              pkg,
              countsOf(
                diagnostics.filter(
                  (diagnostic) =>
                    pkg.dir === "." || diagnostic.file?.startsWith(`${pkg.dir}/`) === true,
                ),
                failOnWarnings,
              ),
            ),
          ),
        }),
  };
}

/** The per-package summaries of a workspace result, if `result` is one. */
function packagesOf(
  result: CheckResult,
): readonly { readonly dir: string; readonly [key: string]: unknown }[] | undefined {
  const packages: unknown = Reflect.get(result, "packages");
  if (!Array.isArray(packages)) return undefined;
  return packages.filter(
    (pkg): pkg is { readonly dir: string } =>
      typeof pkg === "object" && pkg !== null && typeof Reflect.get(pkg, "dir") === "string",
  );
}

/** The counts of `diagnostics`, and whether the run they are from passed. */
function countsOf(
  diagnostics: readonly CheckResult["diagnostics"][number][],
  failOnWarnings: (file: string) => boolean,
): Pick<CheckResult, "errors" | "warnings" | "infos" | "passed"> {
  const count = (severity: string): number =>
    diagnostics.filter((diagnostic) => diagnostic.severity === severity).length;
  const errors = count("error");
  const warned = diagnostics.some(
    (diagnostic) => diagnostic.severity === "warning" && failOnWarnings(diagnostic.file ?? ""),
  );
  return {
    errors,
    warnings: count("warning"),
    infos: count("info"),
    passed: errors === 0 && !warned,
  };
}

/** Declaration files: the default `exclude` leaves them out of the scan, key types read them. */
const DECLARATION_GLOB = "**/*.d.ts";

/** The tsconfig files the key types read: the named one, else the nearest and the ones it names. */
function tsconfigGlobs(named: string | undefined): string[] {
  return named === undefined ? ["tsconfig.json", "tsconfig.*.json", "jsconfig.json"] : [named];
}

/** The globs a project's check reads, relative to its root: what a task cache must key on. */
export function projectInputs(
  config: CliConfig,
  configFiles: readonly string[],
  prefix = "",
  more: readonly string[] = [],
): { readonly include: string[]; readonly exclude: string[] } {
  const catalogs = Array.isArray(config.catalogs)
    ? config.catalogs
    : Object.values(config.catalogs).flat();
  const own = [
    ...configFiles,
    "package.json",
    ...catalogs,
    ...config.include,
    ...[config.errors ?? []].flat().flatMap((entry) => entry.registry ?? []),
    // The `customRules` module is code the check runs.
    ...(config.customRules === undefined ? [] : [config.customRules]),
    // Key types come from the compiler: its tsconfig files, and the declaration files it reads.
    ...(config.keyTypes ? [...tsconfigGlobs(config.tsconfig), DECLARATION_GLOB] : []),
    // What those files read: a registry's parents, the rules module's imports, a tsconfig's bases.
    ...more,
  ];
  // `./typedintl.rules.ts` is `typedintl.rules.ts`.
  const at = (glob: string): string =>
    path.posix.normalize(prefix === "" ? glob : path.posix.join(prefix, glob));
  // A config file a package brought (`node_modules/@acme/i18n/typedintl.json`) is an input, so an
  // exclusion that would drop it (`**/node_modules/**`) is left out.
  const kept = [...configFiles, ...more].filter((file) => file.split("/").includes("node_modules"));
  const dropsKept = (glob: string): boolean =>
    kept.some((file) => {
      const plain = file.replace(/^(?:\.\.\/)+/u, "");
      return compileGlobs([at(glob)]).some((re) => re.test(at(file)) || re.test(plain));
    });
  return {
    include: [...new Set(own.map((glob) => at(glob)))],
    exclude: [
      ...new Set(
        config.exclude
          .filter((glob) => !dropsKept(glob) && !(config.keyTypes && glob === DECLARATION_GLOB))
          .map((glob) => `!${at(glob)}`),
      ),
    ],
  };
}
