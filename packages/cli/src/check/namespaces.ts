import path from "node:path";
import { isObj } from "@typedintl/shared";
import {
  catalogFilesInMergeOrder,
  isNamespaceModuleSource,
  type ListedCatalogFile,
  type LoadedCatalogs,
} from "../catalog/catalog.js";
import type { CliConfig } from "../project/config.js";
import {
  entryTarget,
  exportedLocaleSpecifier,
  LOCALE_EXPORTS_KEY,
  LOCALE_IMPORTS_KEY,
  LOCALE_IMPORTS_PREFIX,
  localeImportsTarget,
} from "../project/locale-imports.js";
import {
  NO_WORKSPACE,
  type CheckWorkspace,
  type WorkspaceProject,
} from "../project/workspace-packages.js";
import type { CheckRuleId, Diagnostic, SourceProvider } from "../types.js";
import {
  dependencyLocaleCoverage,
  foreignLocaleExports,
  languageFileForms,
  orphanLanguageFiles,
  languageFileImports,
  ownLocaleImports,
  undetectedNamespaces,
  type ForeignImport,
} from "./locale-rules.js";
import { hasNamespaceToken, joinNamespaceKey, parseNamespaceToken } from "./namespace-token.js";
import type { FileScanResult, NamespaceArgument } from "./scanner.js";

/** Who a catalog module belongs to: the checked project, or another project of the workspace. */
export interface CatalogOwner {
  readonly project: WorkspaceProject | undefined;
  readonly defaultLocale: string;
  /** Key prefix of the owner's namespace `namespace` in the checked project's merged catalog. */
  readonly prefixOf: (namespace: string) => string;
}

/** A catalog module an import resolves to: its file relative to the checked project. */
export interface ResolvedCatalog {
  readonly file: string;
  readonly locale: string;
  readonly namespace: string;
  readonly owner: CatalogOwner;
}

const MODULE_EXT_RE = /\.(?:[cm]?[jt]sx?|json)$/u;
const INDEX = "/index";
const ALIAS_HEAD_RE = /^\W/u;
/** `@scope/name…`: a scoped package, not an `@/…` alias. */
const SCOPED_PACKAGE_RE = /^@[^/]+\//u;
const DOT_RE = /\./gu;
/** A folder above the checked project (`..`, `../..`). */
const ONLY_UP_RE = /^\.\.(?:\/\.\.)*$/u;

const stemOf = (file: string): string => file.replace(MODULE_EXT_RE, "");

const isRelative = (spec: string): boolean =>
  spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../");

/** `@scope/name` and the `./sub/path` after it, or `name` and `.`. */
function splitPackageSpecifier(spec: string): { name: string; subpath: string } {
  const parts = spec.split("/");
  const count = spec.startsWith("@") ? 2 : 1;
  const rest = parts.slice(count).join("/");
  return { name: parts.slice(0, count).join("/"), subpath: rest.length > 0 ? `./${rest}` : "." };
}

/** Every path an `exports` value may point at, conditions in their written order. */
function exportLeaves(value: unknown, star: string | undefined): string[] {
  if (typeof value === "string") return [star === undefined ? value : value.replaceAll("*", star)];
  if (Array.isArray(value)) return value.flatMap((item) => exportLeaves(item, star));
  if (isObj(value)) return Object.values(value).flatMap((item) => exportLeaves(item, star));
  return [];
}

/**
 * The entry of an `exports` or `imports` map that `request` matches, as Node picks it: the exact
 * key, else the `*` pattern with the longest lead, with what `*` stands for.
 */
function matchEntry(
  map: Record<string, unknown>,
  request: string,
): { key: string; value: unknown; star: string | undefined } | undefined {
  const exact = map[request];
  if (exact !== undefined) return { key: request, value: exact, star: undefined };
  let best: { key: string; star: string } | undefined;
  for (const key of Object.keys(map)) {
    const at = key.indexOf("*");
    if (at === -1) continue;
    const lead = key.slice(0, at);
    const tail = key.slice(at + 1);
    if (!request.startsWith(lead) || !request.endsWith(tail)) continue;
    if (request.length < lead.length + tail.length) continue;
    if (best !== undefined && best.key.indexOf("*") >= lead.length) continue;
    best = { key, star: request.slice(lead.length, request.length - tail.length) };
  }
  return best === undefined ? undefined : { key: best.key, value: map[best.key], star: best.star };
}

/**
 * Whether `map` closes `subpath` on purpose: its entry is `null` under every condition.
 * `"./*": null` closes nothing by name: it is what a package without the entry has.
 */
function closesSubpath(map: Record<string, unknown>, subpath: string): boolean {
  const found = matchEntry(map, subpath);
  return found !== undefined && found.key !== "./*" && exportLeaves(found.value, "").length === 0;
}

const EXTENSION_RE = /(?:\.d)?\.[^./]+$/u;

/**
 * The subpaths under `./locales/` a file in a `locales` folder has by its place: whole, without its
 * extension, and as its folder's index.
 */
function placesOf(file: string): string[] {
  const at = file.indexOf(LOCALE_EXPORTS_KEY.slice(1, -1));
  if (at === -1) return [];
  const place = `.${file.slice(at)}`;
  const bare = place.replace(EXTENSION_RE, "");
  return [place, bare, bare.replace(/\/index$/u, "")];
}

/**
 * The files a package's `exports` maps `subpath` to (package-relative), exact keys first, then
 * the `*` pattern with the longest lead. Without `exports`, the subpath is a path in the package.
 */
function exportTargets(exportsField: unknown, subpath: string): string[] {
  if (exportsField === undefined) return subpath === "." ? [] : [subpath];
  const isSubpathMap =
    isObj(exportsField) && Object.keys(exportsField).some((key) => key.startsWith("."));
  const map: Record<string, unknown> = isSubpathMap ? exportsField : { ".": exportsField };
  const found = matchEntry(map, subpath);
  return found === undefined ? [] : exportLeaves(found.value, found.star);
}

/**
 * The file a package's `imports` maps `#specifier` to (package-relative): its `import` or
 * `default` target, `*` replaced.
 */
function importTarget(importsField: unknown, specifier: string): string | undefined {
  if (!isObj(importsField)) return undefined;
  const found = matchEntry(importsField, specifier);
  const target = found === undefined ? undefined : entryTarget(found.value);
  if (target === undefined || found === undefined) return undefined;
  return found.star === undefined ? target : target.replaceAll("*", found.star);
}

/** An alias (`@/…`, `~/…`, `#…`) rather than a package name (`react`, `@scope/name`). */
const isAlias = (spec: string): boolean =>
  ALIAS_HEAD_RE.test(spec) && !SCOPED_PACKAGE_RE.test(spec);

/** What an alias specifier names below its folder; a plain name is all path. */
function aliasTail(spec: string): string {
  if (!ALIAS_HEAD_RE.test(spec)) return spec;
  const slash = spec.indexOf("/");
  return slash === -1 ? "" : spec.slice(slash + 1);
}

/** A package's `name`, `exports` and `imports`, from its `package.json`, and the file's text. */
export interface Manifest {
  readonly name: string | undefined;
  readonly exports: unknown;
  readonly imports: unknown;
  /** The parsed file; `undefined` when there is none (or it does not parse). */
  readonly raw: unknown;
  readonly text: string | undefined;
}

const NO_MANIFEST: Manifest = {
  name: undefined,
  exports: undefined,
  imports: undefined,
  raw: undefined,
  text: undefined,
};

/** The `package.json` in `dir` (relative to the provider's root). */
export async function readManifest(sources: SourceProvider, dir = "."): Promise<Manifest> {
  const file = dir === "." ? "package.json" : `${dir}/package.json`;
  let text: string;
  try {
    text = await sources.readFile(file);
  } catch {
    return NO_MANIFEST;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isObj(parsed)) return { ...NO_MANIFEST, text };
    const { name } = parsed;
    return {
      name: typeof name === "string" ? name : undefined,
      exports: parsed["exports"],
      imports: parsed["imports"],
      raw: parsed,
      text,
    };
  } catch {
    return { ...NO_MANIFEST, text };
  }
}

/** A project's catalog modules and manifest, read once per run (projects are made per run). */
const listings = new WeakMap<WorkspaceProject, Promise<ListedCatalogFile[] | undefined>>();
const manifests = new WeakMap<WorkspaceProject, Promise<Manifest>>();

function listingOf(project: WorkspaceProject): Promise<ListedCatalogFile[] | undefined> {
  let found = listings.get(project);
  if (found === undefined) {
    found = catalogFilesInMergeOrder(project.sources, project.config).catch(() => undefined);
    listings.set(project, found);
  }
  return found;
}

function manifestOf(project: WorkspaceProject): Promise<Manifest> {
  let found = manifests.get(project);
  if (found === undefined) {
    found = readManifest(project.sources);
    manifests.set(project, found);
  }
  return found;
}

/** Catalog modules by path stem (relative to the checked project), and by every path suffix. */
class StemIndex {
  private readonly byStem = new Map<string, ResolvedCatalog[]>();
  private readonly bySuffix = new Map<string, Set<string>>();

  add(entry: ResolvedCatalog): void {
    const stem = stemOf(entry.file);
    const list = this.byStem.get(stem);
    if (list === undefined) this.byStem.set(stem, [entry]);
    else if (!list.some((other) => other.file === entry.file)) list.push(entry);
    let at = stem.indexOf("/");
    while (at !== -1) {
      const suffix = stem.slice(at + 1);
      const stems = this.bySuffix.get(suffix) ?? new Set();
      stems.add(stem);
      this.bySuffix.set(suffix, stems);
      at = stem.indexOf("/", at + 1);
    }
  }

  /** The module at `target` (a path, with or without its extension, or its folder's `index`). */
  at(target: string): ResolvedCatalog | undefined {
    const stem = stemOf(target);
    return this.byStem.get(stem)?.[0] ?? this.byStem.get(`${stem}${INDEX}`)?.[0];
  }

  /** The one module whose path ends with `tail` (a path alias); `undefined` when none or several. */
  endingWith(tail: string): ResolvedCatalog | undefined {
    const stem = stemOf(tail);
    const direct = this.byStem.get(stem)?.[0];
    if (direct !== undefined) return direct;
    const stems = this.bySuffix.get(stem) ?? this.bySuffix.get(`${stem}${INDEX}`);
    if (stems?.size !== 1) return undefined;
    const [only] = stems;
    return only === undefined ? undefined : this.byStem.get(only)?.[0];
  }
}

/** The input of {@link NamespaceResolver}. */
interface ResolverInput {
  readonly sources: SourceProvider;
  readonly config: CliConfig;
  readonly loaded: Pick<LoadedCatalogs, "modules" | "handles">;
  readonly workspace: CheckWorkspace | undefined;
}

/** A workspace project and its `package.json`. */
interface WorkspaceManifest {
  readonly project: WorkspaceProject;
  /** Its directory relative to the checked project. */
  readonly relativeDir: string;
  readonly manifest: Manifest;
}

/** A workspace project with its catalog modules listed. */
export interface IndexedProject extends WorkspaceManifest {
  readonly owner: CatalogOwner;
  readonly entries: readonly ResolvedCatalog[];
}

/**
 * Resolves an import's module specifier to a catalog module: of the checked project's own config
 * first, else of the workspace project whose own config lists it. Relative specifiers are paths;
 * `#…` goes through the `imports` of the importer's nearest `package.json`; a bare one names a
 * workspace package (its `exports`, or a path in it); anything else is read as a path alias and
 * matched against the end of the catalog modules' paths, when one alone matches. Only a specifier
 * that can name another project's module (relative, `#…`, a workspace package's name, an alias)
 * lists the workspace's catalogs.
 */
export class NamespaceResolver {
  private readonly own = new StemIndex();
  private readonly ownOwner: CatalogOwner;
  private readonly manifests = new Map<string, Promise<Manifest>>();
  private view: Promise<{ dir: string; packages: WorkspaceManifest[] }> | undefined;
  private projects: Promise<IndexedProject[]> | undefined;
  private readonly all = new StemIndex();
  private readonly cache = new Map<string, Promise<ResolvedCatalog | undefined>>();
  private readonly handleFiles = new Map<string, Promise<boolean>>();

  constructor(private readonly input: ResolverInput) {
    this.ownOwner = {
      project: undefined,
      defaultLocale: input.config.defaultLocale,
      prefixOf: (namespace) => namespace,
    };
    for (const module of input.loaded.modules) {
      const entry = { ...module, owner: this.ownOwner };
      this.own.add(entry);
      this.all.add(entry);
    }
  }

  /** The checked project's own modules' owner. */
  get projectOwner(): CatalogOwner {
    return this.ownOwner;
  }

  /** The catalog module `spec`, imported by `from` (relative to the project), may be. */
  resolve(from: string, spec: string): Promise<ResolvedCatalog | undefined> {
    const key =
      isRelative(spec) || spec.startsWith("#") ? `${path.posix.dirname(from)}\0${spec}` : spec;
    let found = this.cache.get(key);
    if (found === undefined) {
      found = this.lookup(from, spec);
      this.cache.set(key, found);
    }
    return found;
  }

  /** Whether the module is a namespace handle: its default export is `defineMessages(…)`. */
  isHandle(entry: ResolvedCatalog): Promise<boolean> {
    if (entry.owner.project === undefined) {
      return Promise.resolve(this.input.loaded.handles.has(entry.file));
    }
    let found = this.handleFiles.get(entry.file);
    if (found === undefined) {
      found = entry.file.endsWith(".json")
        ? Promise.resolve(false)
        : this.input.sources.readFile(entry.file).then(
            (code) => isNamespaceModuleSource(code, entry.file),
            () => false,
          );
      this.handleFiles.set(entry.file, found);
    }
    return found;
  }

  /** The default locale's module of an entry's namespace, in the same project. */
  async mainOf(entry: ResolvedCatalog): Promise<ResolvedCatalog | undefined> {
    const { namespace, owner } = entry;
    const same = (other: { namespace: string; locale: string }): boolean =>
      other.namespace === namespace && other.locale === owner.defaultLocale;
    if (owner.project === undefined) {
      const found = this.input.loaded.modules.find(same);
      return found === undefined ? undefined : { ...found, owner };
    }
    return (await this.projectOf(owner))?.entries.find(same);
  }

  /** The `package.json` in `dir` of the checked project (read once). */
  manifestAt(dir: string): Promise<Manifest> {
    let found = this.manifests.get(dir);
    if (found === undefined) {
      found = readManifest(this.input.sources, dir);
      this.manifests.set(dir, found);
    }
    return found;
  }

  /**
   * The nearest `package.json` at or above the directory of `file`, up to the project's root; for a
   * file outside the project (`include: ["../../packages/ui/src/**"]`), up to the folder that holds
   * both (`../..`).
   */
  async nearestManifest(file: string): Promise<{ dir: string; manifest: Manifest } | undefined> {
    let dir = path.posix.dirname(file);
    for (;;) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one directory after another, cached
      const manifest = await this.manifestAt(dir);
      if (manifest.text !== undefined) return { dir, manifest };
      if (dir === "." || dir === "/" || ONLY_UP_RE.test(dir)) return undefined;
      dir = path.posix.dirname(dir);
    }
  }

  /** The indexed workspace project an entry of another project belongs to. */
  async projectOf(owner: CatalogOwner): Promise<IndexedProject | undefined> {
    if (owner.project === undefined) return undefined;
    return (await this.indexedProjects()).find((candidate) => candidate.owner === owner);
  }

  /**
   * Whether the package of another project's namespace keeps it to itself, as `typedintl migrate`
   * reads its `exports`: no entry opens the namespace's subpath, and a `null` entry closes that
   * subpath (`"./locales/secret": null`) or the folder its file is in. No name of the package then
   * reaches the namespace: the path `migrate` keeps is the only way in.
   */
  async closedToOthers(found: ResolvedCatalog): Promise<boolean> {
    const indexed = await this.projectOf(found.owner);
    const map = indexed?.manifest.exports;
    if (indexed === undefined || !isObj(map)) return false;
    const subpath = exportedLocaleSpecifier(".", found.namespace);
    if (exportTargets(map, subpath).length > 0) return false;
    const file = path.posix.relative(indexed.relativeDir, found.file);
    return [subpath, ...placesOf(`./${file}`)].some((name) => closesSubpath(map, name));
  }

  /**
   * The files of a module's namespace in the checked project's locales, under the key prefix the
   * namespace gets there: what to merge for a namespace of another project.
   */
  async filesOf(
    entry: ResolvedCatalog,
    locales: ReadonlySet<string>,
  ): Promise<ListedCatalogFile[]> {
    const indexed = await this.projectOf(entry.owner);
    if (indexed === undefined) return [];
    const prefix = entry.owner.prefixOf(entry.namespace);
    return indexed.entries
      .filter((other) => other.namespace === entry.namespace && locales.has(other.locale))
      .map((other) => ({ file: other.file, locale: other.locale, namespace: prefix }));
  }

  private async lookup(from: string, spec: string): Promise<ResolvedCatalog | undefined> {
    if (isRelative(spec)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
      const own = this.own.at(target);
      if (own !== undefined) return own;
      await this.indexedProjects();
      return this.all.at(target);
    }
    const direct = spec.startsWith("#")
      ? await this.throughImports(from, spec)
      : await this.inPackage(spec);
    if (direct !== undefined) return direct;
    // `@/locales/en/checkout`, `~/…`, `#app/…`: an alias stands for a folder, so its first segment
    // goes. A plain name is a package (`date-fns/locale/en`), or a path from a base URL.
    const tail = aliasTail(spec);
    if (tail.length === 0) return undefined;
    const own = this.own.endingWith(tail);
    if (own !== undefined) return own;
    if (!isAlias(spec)) return undefined;
    await this.indexedProjects();
    return this.all.endingWith(tail);
  }

  /**
   * `#locales/checkout`: through the `imports` of the importer's nearest `package.json`. Without a
   * `#locales/*` entry there, as the entry would map it (`locale-imports-entry` reports the entry).
   */
  private async throughImports(from: string, spec: string): Promise<ResolvedCatalog | undefined> {
    const nearest = await this.nearestManifest(from);
    // A file outside the project without a package.json of its own: `#` means nothing there.
    if (nearest === undefined && from.startsWith("../")) return undefined;
    const dir = nearest?.dir ?? ".";
    const target =
      importTarget(nearest?.manifest.imports, spec) ?? this.conventionalImport(nearest, spec);
    if (target === undefined) return undefined;
    const file = path.posix.normalize(path.posix.join(dir, target));
    const own = this.own.at(file);
    if (own !== undefined) return own;
    // Another project's module: outside this one, or a project nested in it (`apps/web/admin`).
    await this.indexedProjects();
    return this.all.at(file);
  }

  /**
   * Where `#locales/<namespace>` leads by the config, when the project's own package.json has no
   * such entry (a nested package.json is another package: nothing is assumed of it).
   */
  private conventionalImport(
    nearest: { dir: string; manifest: Manifest } | undefined,
    spec: string,
  ): string | undefined {
    if (!spec.startsWith(LOCALE_IMPORTS_PREFIX) || (nearest !== undefined && nearest.dir !== ".")) {
      return undefined;
    }
    const imports = nearest?.manifest.imports;
    if (isObj(imports) && imports[LOCALE_IMPORTS_KEY] !== undefined) return undefined;
    const { target } = localeImportsTarget(this.input.config, ".", ".");
    return target?.replaceAll("*", spec.slice(LOCALE_IMPORTS_PREFIX.length));
  }

  /** `@acme/ui/locales/button`: a module of the workspace package (or this one) so named. */
  private async inPackage(spec: string): Promise<ResolvedCatalog | undefined> {
    const { name, subpath } = splitPackageSpecifier(spec);
    const ownManifest = await this.manifestAt(".");
    if (ownManifest.name === name) {
      for (const target of exportTargets(ownManifest.exports, subpath)) {
        const found = this.all.at(path.posix.normalize(target));
        if (found !== undefined) return found;
      }
      return undefined;
    }
    const { packages } = await this.workspaceView();
    if (!packages.some((pkg) => pkg.manifest.name === name)) return undefined;
    for (const indexed of await this.indexedProjects()) {
      if (indexed.manifest.name !== name) continue;
      for (const target of exportTargets(indexed.manifest.exports, subpath)) {
        const found = this.all.at(
          path.posix.normalize(path.posix.join(indexed.relativeDir, target)),
        );
        if (found !== undefined) return found;
      }
      // A package that lacks its `./locales/*` export: resolved as the entry would, so the
      // namespace is still checked (`locale-imports-entry` reports the entry).
      const conventional = conventionalExport(indexed, subpath);
      if (conventional !== undefined) {
        const found = this.all.at(conventional);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  }

  /** The workspace's other projects and their `package.json`s (no catalogs listed). */
  private workspaceView(): Promise<{ dir: string; packages: WorkspaceManifest[] }> {
    this.view ??= (async () => {
      const view = (await this.input.workspace?.().catch(() => undefined)) ?? NO_WORKSPACE;
      const packages = await Promise.all(
        view.projects.map(async (project) => ({
          project,
          relativeDir: path.posix.relative(view.dir, project.dir) || ".",
          manifest: await manifestOf(project),
        })),
      );
      return { dir: view.dir, packages };
    })();
    return this.view;
  }

  /** The workspace's other projects with their catalog modules, listed once. */
  indexedProjects(): Promise<IndexedProject[]> {
    this.projects ??= this.indexProjects();
    return this.projects;
  }

  private async indexProjects(): Promise<IndexedProject[]> {
    const { packages } = await this.workspaceView();
    const indexed = await Promise.all(
      packages.map(async (pkg): Promise<IndexedProject | undefined> => {
        const { project, relativeDir } = pkg;
        const listed = await listingOf(project);
        if (listed === undefined) return undefined;
        const label = project.dir.replaceAll(DOT_RE, "~");
        const owner: CatalogOwner = {
          project,
          defaultLocale: project.config.defaultLocale,
          prefixOf: (namespace) => (namespace.length === 0 ? label : `${label}:${namespace}`),
        };
        const entries = listed.map((module) => ({
          file: path.posix.normalize(path.posix.join(relativeDir, module.file)),
          locale: module.locale,
          namespace: module.namespace,
          owner,
        }));
        return { project, relativeDir, manifest: pkg.manifest, owner, entries };
      }),
    );
    const projects = indexed.filter((project) => project !== undefined);
    // A file the checked project's own config lists stays its own.
    for (const project of projects) for (const entry of project.entries) this.all.add(entry);
    return projects;
  }
}

const LOCALES_SUBPATH = "./locales/";

/** Where `<package>/locales/<namespace>` leads by the package's config (relative to the project). */
function conventionalExport(indexed: IndexedProject, subpath: string): string | undefined {
  if (!subpath.startsWith(LOCALES_SUBPATH)) return undefined;
  const { target } = localeImportsTarget(indexed.project.config, ".", ".");
  if (target === undefined) return undefined;
  const file = target.replaceAll("*", subpath.slice(LOCALES_SUBPATH.length));
  return path.posix.normalize(path.posix.join(indexed.relativeDir, file));
}

/** What a rule finding needs: the rule, its default severity and the diagnostic. */
export interface NamespaceFinding {
  readonly rule: CheckRuleId;
  /** `off` for a rule that is off unless the config turns it on. */
  readonly severity: "error" | "warning" | "info" | "off";
  readonly diagnostic: Omit<Diagnostic, "rule" | "severity">;
}

/** The scans with imported namespaces resolved, and what the namespace rules found. */
export interface NamespaceLink {
  /** The scans, with keys read through an imported namespace under its prefix. */
  readonly scans: readonly FileScanResult[];
  /** Files of other projects' namespaces the project imports, to merge into its catalogs. */
  readonly foreign: readonly ListedCatalogFile[];
  /**
   * The locales of each of those namespaces (by its prefix here): its own project's. It is
   * compared across those only, whatever locales the checking project has.
   */
  readonly foreignLocales: ReadonlyMap<string, ReadonlySet<string>>;
  readonly findings: readonly NamespaceFinding[];
}

/** Input of {@link linkNamespaces}. */
export interface LinkInput extends ResolverInput {
  readonly loaded: LoadedCatalogs;
  readonly scans: readonly FileScanResult[];
}

const fileKey = (file: string, source: string): string => `${file}\0${source}`;

/** Every import the scans need resolved: through tokens, namespace arguments, reads and imports. */
async function resolveAll(
  resolver: NamespaceResolver,
  pairs: Iterable<readonly [string, string]>,
): Promise<Map<string, ResolvedCatalog | undefined>> {
  const out = new Map<string, ResolvedCatalog | undefined>();
  const pending: Promise<void>[] = [];
  for (const [file, source] of pairs) {
    const key = fileKey(file, source);
    if (out.has(key)) continue;
    out.set(key, undefined);
    pending.push(
      resolver.resolve(file, source).then((found) => {
        out.set(key, found);
        return undefined;
      }),
    );
  }
  await Promise.all(pending);
  return out;
}

/** The (file, source) pairs of the tokens in a scan's keys and of its namespace arguments. */
function* namespaceImports(scan: FileScanResult): Generator<readonly [string, string]> {
  const keys = [
    ...scan.references.map((ref) => ref.key),
    ...scan.dynamicPrefixes,
    ...scan.dynamicPatterns,
    ...(scan.narrowedPrefixes ?? []),
    ...(scan.narrowedPatterns ?? []),
  ];
  for (const key of keys) {
    const token = parseNamespaceToken(key);
    if (token !== undefined) yield [token.file, token.source];
  }
  for (const arg of scan.namespaceArguments) {
    if (arg.kind === "import" && arg.source !== undefined) yield [arg.file, arg.source];
  }
}

/** Rewrites token-prefixed keys; `undefined` for a key whose import is no catalog module. */
function keyRewriter(
  resolved: ReadonlyMap<string, ResolvedCatalog | undefined>,
): (key: string) => string | undefined {
  return (key) => {
    const token = parseNamespaceToken(key);
    if (token === undefined) return key;
    const found = resolved.get(fileKey(token.file, token.source));
    return found === undefined
      ? undefined
      : joinNamespaceKey(found.owner.prefixOf(found.namespace), token.rest);
  };
}

/** `scan` with token-prefixed keys rewritten (dropped when unresolved). */
function rewriteScan(
  scan: FileScanResult,
  rewrite: (key: string) => string | undefined,
  namespaceMode: boolean,
): FileScanResult {
  const keep = (keys: readonly string[]): string[] =>
    keys.flatMap((key) => {
      const out = rewrite(key);
      return out === undefined ? [] : [out];
    });
  const references = scan.references.some((ref) => hasNamespaceToken(ref.key))
    ? scan.references.flatMap((ref) => {
        const key = rewrite(ref.key);
        return key === undefined ? [] : [key === ref.key ? ref : { ...ref, key }];
      })
    : scan.references;
  // With namespaces, a namespace argument that is not static is `indirect-namespace`.
  const dynamicKeys = namespaceMode
    ? scan.dynamicKeys.filter((finding) => finding.reason !== "namespace")
    : scan.dynamicKeys;
  return {
    ...scan,
    references,
    dynamicPrefixes: keep(scan.dynamicPrefixes),
    dynamicPatterns: keep(scan.dynamicPatterns),
    ...(scan.narrowedPrefixes === undefined
      ? {}
      : { narrowedPrefixes: keep(scan.narrowedPrefixes) }),
    ...(scan.narrowedPatterns === undefined
      ? {}
      : { narrowedPatterns: keep(scan.narrowedPatterns) }),
    dynamicKeys,
  };
}

const position = (at: { file: string; line: number; column: number }) => ({
  file: at.file,
  line: at.line,
  column: at.column,
});

const DIRECT_IMPORT_HINT =
  "Import the namespace's default-locale catalog module and pass that default import itself.";

/** `indirect-namespace` for one namespace argument, or `undefined` when it is a direct import. */
async function indirectNamespace(
  resolver: NamespaceResolver,
  resolved: ReadonlyMap<string, ResolvedCatalog | undefined>,
  arg: NamespaceArgument,
): Promise<string | undefined> {
  if (arg.kind === "string") {
    return `The namespace ${arg.expression} is a string: namespaces are catalog modules here. ${DIRECT_IMPORT_HINT}`;
  }
  if (arg.kind === "parameter") {
    return `\`${arg.expression}\` is a parameter: the namespace each caller passes is not followed, so the keys read through it are not checked. A function that forwards its namespace to useTranslations is a translation hook: add its name to translationHooks, and its callers' namespaces are checked.`;
  }
  if (arg.kind === "other" || arg.source === undefined) {
    return `\`${arg.expression}\` is not a default import of a catalog module (a re-export from a barrel, a variable or an expression is not followed). ${DIRECT_IMPORT_HINT}`;
  }
  const found = resolved.get(fileKey(arg.file, arg.source));
  if (found === undefined) {
    return `\`${arg.expression}\` (imported from "${arg.source}") is not a catalog module of this project or of a workspace package. ${DIRECT_IMPORT_HINT}`;
  }
  if (found.locale !== found.owner.defaultLocale) {
    return `\`${arg.expression}\` is the "${found.locale}" catalog of its namespace: pass the default-locale ("${found.owner.defaultLocale}") module.`;
  }
  return (await resolver.isHandle(found))
    ? undefined
    : `\`${arg.expression}\` (imported from "${arg.source}") is a catalog module but not a namespace: its default export must be defineMessages({ … }) from @typedintl/core.`;
}

/**
 * Whether any namespace argument resolves to a namespace: a handle, or another language's file of
 * a namespace whose main language's file is one (an import that resolves to the wrong file).
 */
async function importsHandles(
  resolver: NamespaceResolver,
  resolved: ReadonlyMap<string, ResolvedCatalog | undefined>,
): Promise<boolean> {
  const checks = [...resolved.values()].map(async (found) => {
    if (found === undefined) return false;
    if (await resolver.isHandle(found)) return true;
    const main = await resolver.mainOf(found);
    return main !== undefined && main.file !== found.file && resolver.isHandle(main);
  });
  return (await Promise.all(checks)).some(Boolean);
}

/**
 * `language-file-form`: default-locale modules that mention `defineMessages` unread (a project
 * without own handles), and, when a file of any locale defines a namespace, every language file's
 * form (also when the default locale changed and its own files define none yet: the files to swap).
 */
async function formFindings(input: LinkInput, ownHandles: boolean): Promise<NamespaceFinding[]> {
  const { config, loaded, sources } = input;
  const findings = ownHandles ? [] : await undetectedNamespaces(sources, config, loaded);
  if (loaded.modules.some((module) => loaded.handles.has(module.file))) {
    findings.push(...(await languageFileForms(sources, config, loaded)));
  }
  findings.push(...(await orphanLanguageFiles(sources, config, loaded)));
  return findings;
}

/**
 * Resolve the namespaces the scanned files import (`useTranslations(checkout)` with `checkout` a
 * default import of a catalog module) and apply the namespace rules: `indirect-namespace`,
 * `unused-namespace` and `namespace-member-read`. A project that neither has namespace modules
 * nor passes one checks as before: its string namespaces are its catalog's prefixes.
 *
 * @param input - The project's sources, config, loaded catalogs, scans and workspace.
 * @returns The rewritten scans, the other projects' catalog files to merge, and the findings.
 */
export async function linkNamespaces(input: LinkInput): Promise<NamespaceLink> {
  const { config, loaded, scans } = input;
  const resolver = new NamespaceResolver(input);
  const resolved = await resolveAll(
    resolver,
    scans.flatMap((scan) => [...namespaceImports(scan)]),
  );
  const ownHandles = loaded.modules.filter(
    (module) => module.locale === config.defaultLocale && loaded.handles.has(module.file),
  );
  const namespaceMode = ownHandles.length > 0 || (await importsHandles(resolver, resolved));
  const rewrite = keyRewriter(resolved);
  const rewritten = scans.map((scan) => rewriteScan(scan, rewrite, namespaceMode));
  const findings: NamespaceFinding[] = await formFindings(input, ownHandles.length > 0);
  if (!namespaceMode) {
    // As before namespaces: an imported value that is no catalog is a namespace not checked.
    for (const scan of scans) {
      for (const arg of scan.namespaceArguments) {
        if (arg.kind !== "import" || arg.source === undefined) continue;
        if (resolved.get(fileKey(arg.file, arg.source)) !== undefined) continue;
        findings.push(dynamicNamespace(arg));
      }
    }
    return { scans: rewritten, ...(await foreignFiles(input, resolver, resolved)), findings };
  }
  if (ownHandles.length > 0) {
    const entry = await ownLocaleImports(resolver, config);
    if (entry !== undefined) findings.push(entry);
  }

  for (const scan of scans) {
    for (const arg of scan.namespaceArguments) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- resolved above; reads are cached
      const message = await indirectNamespace(resolver, resolved, arg);
      if (message !== undefined) {
        findings.push({
          rule: "indirect-namespace",
          severity: "error",
          diagnostic: { ...position(arg), message },
        });
      }
    }
  }
  const imported = await resolveAll(
    resolver,
    scans.flatMap((scan) => [
      ...scan.imports.map((site) => [scan.file, site.source] as const),
      ...scan.importReads.map((read) => [read.file, read.source] as const),
    ]),
  );
  for (const [key, found] of imported) resolved.set(key, found);
  await reportImportReads(resolver, resolved, scans, findings);
  reportUnusedNamespaces(ownHandles, resolved, findings);
  const resolvedOf = (file: string, source: string): ResolvedCatalog | undefined =>
    resolved.get(fileKey(file, source));
  const [fileImports, foreign] = await Promise.all([
    languageFileImports(resolver, scans, resolvedOf),
    foreignImports(resolver, scans, resolvedOf),
  ]);
  findings.push(...fileImports, ...(await foreignLocaleExports(resolver, foreign)));
  const link = await foreignFiles(input, resolver, resolved);
  findings.push(
    ...(await dependencyLocaleCoverage(
      resolver,
      foreign,
      new Set(input.config.locales ?? input.loaded.catalogs.keys()),
    )),
  );
  return { scans: rewritten, ...link, findings };
}

/** The imports of other projects' namespace modules, in scan order. */
async function foreignImports(
  resolver: NamespaceResolver,
  scans: readonly FileScanResult[],
  resolvedOf: (file: string, source: string) => ResolvedCatalog | undefined,
): Promise<ForeignImport[]> {
  const candidates = scans.flatMap((scan) =>
    scan.imports.flatMap((site): ForeignImport[] => {
      // `#locales/…` of another project is that project's file importing its own namespace.
      if (site.source.startsWith("#")) return [];
      const found = resolvedOf(scan.file, site.source);
      return found?.owner.project === undefined
        ? []
        : [{ file: scan.file, source: site.source, line: site.line, column: site.column, found }];
    }),
  );
  const namespaces = await Promise.all(
    candidates.map(async ({ found }) => {
      const main =
        found.locale === found.owner.defaultLocale ? found : await resolver.mainOf(found);
      return main !== undefined && (await resolver.isHandle(main));
    }),
  );
  return candidates.filter((_, index) => namespaces[index] === true);
}

/** `dynamic-key` for an imported value that is no catalog module (as before namespaces). */
function dynamicNamespace(arg: NamespaceArgument): NamespaceFinding {
  return {
    rule: "dynamic-key",
    severity: "info",
    diagnostic: {
      ...position(arg),
      message: `The namespace \`${arg.expression}\` (imported from "${arg.source ?? ""}") is not a catalog module, so calls through its translator are not checked.`,
    },
  };
}

/** `namespace-member-read`: words read off a namespace handle (`checkout.title`). */
async function reportImportReads(
  resolver: NamespaceResolver,
  resolved: ReadonlyMap<string, ResolvedCatalog | undefined>,
  scans: readonly FileScanResult[],
  findings: NamespaceFinding[],
): Promise<void> {
  for (const scan of scans) {
    for (const read of scan.importReads) {
      const found = resolved.get(fileKey(read.file, read.source));
      // oxlint-disable-next-line eslint/no-await-in-loop -- cached per file
      if (found === undefined || !(await resolver.isHandle(found))) continue;
      const name = read.expression.split(/[.[]/u)[0] ?? read.expression;
      findings.push({
        rule: "namespace-member-read",
        severity: "error",
        diagnostic: {
          ...position(read),
          message: `\`${read.expression}\` reads a namespace's words directly: \`${name}\` is a handle, not its messages. Read them through a translator (const t = useTranslations(${name}); t("…")).`,
        },
      });
    }
  }
}

/** `unused-namespace`: a default-locale namespace module of the project that no file imports. */
function reportUnusedNamespaces(
  ownHandles: readonly ListedCatalogFile[],
  resolved: ReadonlyMap<string, ResolvedCatalog | undefined>,
  findings: NamespaceFinding[],
): void {
  const imported = new Set<string>();
  for (const found of resolved.values()) if (found !== undefined) imported.add(found.file);
  for (const module of ownHandles) {
    if (imported.has(module.file)) continue;
    const name = module.namespace.length > 0 ? `namespace "${module.namespace}"` : "the namespace";
    findings.push({
      rule: "unused-namespace",
      severity: "warning",
      diagnostic: {
        file: module.file,
        line: 1,
        column: 1,
        message: `No checked source file imports ${name} (${module.file}): delete the module, or import it where its words are shown.`,
      },
    });
  }
}

/** The catalog files of the other projects' namespaces the project imports, in its locales. */
async function foreignFiles(
  input: LinkInput,
  resolver: NamespaceResolver,
  resolved: ReadonlyMap<string, ResolvedCatalog | undefined>,
): Promise<Pick<NamespaceLink, "foreign" | "foreignLocales">> {
  const locales = new Set(input.config.locales ?? input.loaded.catalogs.keys());
  const foreignLocales = new Map<string, ReadonlySet<string>>();
  const foreign: ListedCatalogFile[] = [];
  for (const found of resolved.values()) {
    if (found?.owner.project === undefined) continue;
    const prefix = found.owner.prefixOf(found.namespace);
    if (foreignLocales.has(prefix)) continue;
    // oxlint-disable-next-line eslint/no-await-in-loop -- the projects are listed once
    const indexed = await resolver.projectOf(found.owner);
    foreignLocales.set(prefix, ownLocales(indexed, found.owner));
    // oxlint-disable-next-line eslint/no-await-in-loop -- the projects are listed once
    foreign.push(...(await resolver.filesOf(found, locales)));
  }
  return { foreign, foreignLocales };
}

/** A project's locales: its config's, else those its catalog modules are in. */
function ownLocales(indexed: IndexedProject | undefined, owner: CatalogOwner): Set<string> {
  const configured = owner.project?.config.locales;
  if (configured !== undefined) return new Set(configured);
  return new Set([owner.defaultLocale, ...(indexed?.entries.map((entry) => entry.locale) ?? [])]);
}
