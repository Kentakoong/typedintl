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
  NO_WORKSPACE,
  type CheckWorkspace,
  type WorkspaceProject,
} from "../project/workspace-packages.js";
import type { CheckRuleId, Diagnostic, SourceProvider } from "../types.js";
import { hasNamespaceToken, joinNamespaceKey, parseNamespaceToken } from "./namespace-token.js";
import type { FileScanResult, NamespaceArgument } from "./scanner.js";

/** Who a catalog module belongs to: the checked project, or another project of the workspace. */
interface CatalogOwner {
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
const DOT_RE = /\./gu;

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
 * The files a package's `exports` maps `subpath` to (package-relative), exact keys first, then
 * the `*` pattern with the longest lead. Without `exports`, the subpath is a path in the package.
 */
function exportTargets(exportsField: unknown, subpath: string): string[] {
  if (exportsField === undefined) return subpath === "." ? [] : [subpath];
  const isSubpathMap =
    isObj(exportsField) && Object.keys(exportsField).some((key) => key.startsWith("."));
  const map: Record<string, unknown> = isSubpathMap ? exportsField : { ".": exportsField };
  const exact = map[subpath];
  if (exact !== undefined) return exportLeaves(exact, undefined);
  let best: { key: string; star: string } | undefined;
  for (const key of Object.keys(map)) {
    const at = key.indexOf("*");
    if (at === -1) continue;
    const lead = key.slice(0, at);
    const tail = key.slice(at + 1);
    if (!subpath.startsWith(lead) || !subpath.endsWith(tail)) continue;
    if (subpath.length < lead.length + tail.length) continue;
    if (best !== undefined && best.key.indexOf("*") >= lead.length) continue;
    best = { key, star: subpath.slice(lead.length, subpath.length - tail.length) };
  }
  return best === undefined ? [] : exportLeaves(map[best.key], best.star);
}

/** What an alias specifier names below its folder; a plain name is all path. */
function aliasTail(spec: string): string {
  if (!ALIAS_HEAD_RE.test(spec)) return spec;
  const slash = spec.indexOf("/");
  return slash === -1 ? "" : spec.slice(slash + 1);
}

/** A package's `name` and `exports`, from its `package.json`. */
interface Manifest {
  readonly name: string | undefined;
  readonly exports: unknown;
}

async function readManifest(sources: SourceProvider): Promise<Manifest> {
  try {
    const parsed: unknown = JSON.parse(await sources.readFile("package.json"));
    if (!isObj(parsed)) return { name: undefined, exports: undefined };
    const { name } = parsed;
    return { name: typeof name === "string" ? name : undefined, exports: parsed["exports"] };
  } catch {
    return { name: undefined, exports: undefined };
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
  readonly loaded: LoadedCatalogs;
  readonly workspace: CheckWorkspace | undefined;
}

/** A workspace project with its catalog modules listed. */
interface IndexedProject {
  readonly project: WorkspaceProject;
  /** Its directory relative to the checked project. */
  readonly relativeDir: string;
  readonly manifest: Manifest;
  readonly owner: CatalogOwner;
  readonly entries: readonly ResolvedCatalog[];
}

/**
 * Resolves an import's module specifier to a catalog module: of the checked project's own config
 * first, else of the workspace project whose own config lists it. Relative specifiers are paths;
 * a bare one names a workspace package (its `exports`, or a path in it); anything else is read as
 * a path alias and matched against the end of the catalog modules' paths, when one alone matches.
 */
export class NamespaceResolver {
  private readonly own = new StemIndex();
  private readonly ownOwner: CatalogOwner;
  private ownManifest: Promise<Manifest> | undefined;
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

  /** The catalog module `spec`, imported by `from` (relative to the project), may be. */
  resolve(from: string, spec: string): Promise<ResolvedCatalog | undefined> {
    const key = isRelative(spec) ? `${path.posix.dirname(from)}\0${spec}` : spec;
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
        : this.input.sources.readFile(entry.file).then((code) => isNamespaceModuleSource(code, entry.file), () => false);
      this.handleFiles.set(entry.file, found);
    }
    return found;
  }

  /**
   * The files of a module's namespace in the checked project's locales, under the key prefix the
   * namespace gets there: what to merge for a namespace of another project.
   */
  async filesOf(
    entry: ResolvedCatalog,
    locales: ReadonlySet<string>,
  ): Promise<ListedCatalogFile[]> {
    const indexed = (await this.indexedProjects()).find(
      (candidate) => candidate.owner === entry.owner,
    );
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
    const packaged = await this.inPackage(spec);
    if (packaged !== undefined) return packaged;
    // `@/locales/en/checkout`, `~/…`, `#app/…`: an alias stands for a folder, so its first segment
    // goes. A plain name is a package (`date-fns/locale/en`), or a path from a base URL.
    const tail = aliasTail(spec);
    if (tail.length === 0) return undefined;
    const own = this.own.endingWith(tail);
    if (own !== undefined) return own;
    await this.indexedProjects();
    return this.all.endingWith(tail);
  }

  /** `@acme/ui/locales/button/en`: a module of the workspace package (or this one) so named. */
  private async inPackage(spec: string): Promise<ResolvedCatalog | undefined> {
    const { name, subpath } = splitPackageSpecifier(spec);
    this.ownManifest ??= readManifest(this.input.sources);
    const packages: { manifest: Manifest; relativeDir: string }[] = [
      { manifest: await this.ownManifest, relativeDir: "." },
    ];
    if ((await this.ownManifest).name !== name) {
      for (const indexed of await this.indexedProjects()) {
        if (indexed.manifest.name === name) packages.push(indexed);
      }
    }
    for (const { manifest, relativeDir } of packages) {
      if (manifest.name !== name) continue;
      for (const target of exportTargets(manifest.exports, subpath)) {
        const found = this.all.at(path.posix.normalize(path.posix.join(relativeDir, target)));
        if (found !== undefined) return found;
      }
    }
    return undefined;
  }

  /** The workspace's other projects with their catalog modules, listed once. */
  private indexedProjects(): Promise<IndexedProject[]> {
    this.projects ??= this.indexProjects();
    return this.projects;
  }

  private async indexProjects(): Promise<IndexedProject[]> {
    const view = (await this.input.workspace?.().catch(() => undefined)) ?? NO_WORKSPACE;
    const indexed = await Promise.all(
      view.projects.map(async (project): Promise<IndexedProject | undefined> => {
        const [listed, manifest] = await Promise.all([listingOf(project), manifestOf(project)]);
        if (listed === undefined) return undefined;
        const relativeDir = path.posix.relative(view.dir, project.dir) || ".";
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
        return { project, relativeDir, manifest, owner, entries };
      }),
    );
    const projects = indexed.filter((project) => project !== undefined);
    // A file the checked project's own config lists stays its own.
    for (const project of projects) for (const entry of project.entries) this.all.add(entry);
    return projects;
  }
}

/** What a rule finding needs: the rule, its default severity and the diagnostic. */
export interface NamespaceFinding {
  readonly rule: CheckRuleId;
  readonly severity: "error" | "warning" | "info";
  readonly diagnostic: Omit<Diagnostic, "rule" | "severity">;
}

/** The scans with imported namespaces resolved, and what the namespace rules found. */
export interface NamespaceLink {
  /** The scans, with keys read through an imported namespace under its prefix. */
  readonly scans: readonly FileScanResult[];
  /** Files of other projects' namespaces the project imports, to merge into its catalogs. */
  readonly foreign: readonly ListedCatalogFile[];
  readonly findings: readonly NamespaceFinding[];
}

/** Input of {@link linkNamespaces}. */
export interface LinkInput extends ResolverInput {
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

/** Whether any namespace argument resolves to a namespace handle. */
async function importsHandles(
  resolver: NamespaceResolver,
  resolved: ReadonlyMap<string, ResolvedCatalog | undefined>,
): Promise<boolean> {
  const checks = [...resolved.values()].map((found) =>
    found === undefined ? Promise.resolve(false) : resolver.isHandle(found),
  );
  return (await Promise.all(checks)).some(Boolean);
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
  const findings: NamespaceFinding[] = [];

  if (!namespaceMode) {
    // As before namespaces: an imported value that is no catalog is a namespace not checked.
    for (const scan of scans) {
      for (const arg of scan.namespaceArguments) {
        if (arg.kind !== "import" || arg.source === undefined) continue;
        if (resolved.get(fileKey(arg.file, arg.source)) !== undefined) continue;
        findings.push(dynamicNamespace(arg));
      }
    }
    return { scans: rewritten, foreign: await foreignFiles(input, resolver, resolved), findings };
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
      ...scan.imports.map((source) => [scan.file, source] as const),
      ...scan.importReads.map((read) => [read.file, read.source] as const),
    ]),
  );
  for (const [key, found] of imported) resolved.set(key, found);
  await reportImportReads(resolver, resolved, scans, findings);
  reportUnusedNamespaces(ownHandles, resolved, findings);
  return { scans: rewritten, foreign: await foreignFiles(input, resolver, resolved), findings };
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
): Promise<ListedCatalogFile[]> {
  const locales = new Set(input.config.locales ?? input.loaded.catalogs.keys());
  const seen = new Set<string>();
  const out: ListedCatalogFile[] = [];
  for (const found of resolved.values()) {
    if (found?.owner.project === undefined) continue;
    const prefix = found.owner.prefixOf(found.namespace);
    if (seen.has(prefix)) continue;
    seen.add(prefix);
    // oxlint-disable-next-line eslint/no-await-in-loop -- the projects are listed once
    out.push(...(await resolver.filesOf(found, locales)));
  }
  return out;
}
