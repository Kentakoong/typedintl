import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  isNamespaceSource as isNamespaceModuleSource,
  namespaceKind,
  type NamespaceKind,
} from "../catalog/namespace-module.js";
import type { BuildSetup } from "../precompile/setup.js";
import { cleanModuleId } from "../precompile/transform.js";
import { type CatalogModule, listCatalogModules } from "./catalog-modules.js";

/**
 * The resolution every bundler integration shares (Vite, webpack, Turbopack, Node's module hooks):
 * an import of a default-locale catalog module that default-exports `defineMessages(...)`, from
 * code that is not a catalog, becomes a namespace handle built in memory. The import resolves to a
 * USE module (`startNamespace(definition)`), which imports the DEF module
 * (`defineNamespace(id, { locale: () => import(file) })`). Each integration names the two modules
 * its own way (Vite: `\0` ids; webpack, Turbopack and Node: a query on the catalog file).
 */

/** Vite's id of the module a catalog import resolves to: the namespace, marked as used. */
export const USE_PREFIX = "\0typedintl-ns:";
/**
 * The suffix of a USE module's id naming the module that imports it: each importer gets a USE
 * module of its own, so a bundler keeps it in the importer's chunk. Shared by two lazy chunks, it
 * would be a chunk of its own (a few bytes, and one more request for each page).
 */
const FROM_SEPARATOR = "?typedintl-from=";

/**
 * Vite's id of the module an import of `file` from `importer` resolves to.
 *
 * @param file - The namespace's default-locale catalog module.
 * @param importer - The importing module's id.
 * @returns The USE module's id.
 */
export const moduleIdOfUse = (file: string, importer: string): string =>
  `${USE_PREFIX}${file}${FROM_SEPARATOR}${createHash("sha256").update(importer).digest("hex").slice(0, 8)}`;

/**
 * The catalog file of a USE module's id (see {@link moduleIdOfUse}), or `undefined` for another id.
 *
 * @param id - A module id.
 * @returns The file.
 */
export function fileOfUseModule(id: string): string | undefined {
  if (!id.startsWith(USE_PREFIX)) return undefined;
  const rest = id.slice(USE_PREFIX.length);
  const at = rest.lastIndexOf(FROM_SEPARATOR);
  return at === -1 ? rest : rest.slice(0, at);
}

/** Vite's id of the namespace's definition: its id and a loader per locale. */
export const DEFINE_PREFIX = "\0typedintl-def:";
/** The query naming the USE module of a catalog file (webpack, Turbopack, Node). */
export const USE_QUERY = "?typedintl-ns";
/** The query naming the DEF module of a catalog file (webpack, Turbopack, Node). */
export const DEFINE_QUERY = "?typedintl-def";
/**
 * The query on the definition's import of each locale's words (Vite). The default locale's file is
 * also the namespace module an app imports: under the same URL, a server that resolves it again
 * with no importer of its own (Vitest's module runner, a dev server asked for the URL) would answer
 * the namespace, and the default locale would load the handle instead of its words. Every
 * locale's words carry it, so the words modules can be rewritten to import nothing (see
 * vite-words.ts).
 */
export const WORDS_QUERY = "?typedintl-words";
/** Matches a request or URL carrying either query. */
export const NAMESPACE_QUERY_RE = /[?&]typedintl-(?:ns|def)(?:&|$)/u;

export const NAMESPACE_SPECIFIER = "@typedintl/core/namespace";
/** Internal runtime of the plugins' code (not public API, exempt from semver). */
export const INTERNAL_SPECIFIER = "@typedintl/core/internal";

const DOT_RE = /\./gu;
const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;

/** What the namespace index reads of the build: the setup, once loaded. */
export interface NamespaceHost {
  readonly ready: () => Promise<BuildSetup>;
}

/** A namespace: its id and its catalog module per locale. */
export interface NamespaceFiles {
  readonly id: string;
  readonly locales: ReadonlyMap<string, string>;
  /** Every locale its words are read in: its project's and the app's, the main language first. */
  readonly known: readonly string[];
}

/**
 * The id of a namespace: its dotted name as a path, after the project's path from the workspace
 * root (two packages may both have a `common`). Ids hold no `.`: they are top-level keys of the
 * instance's store.
 *
 * @param setup - The project's root and workspace root.
 * @param namespace - The dotted namespace.
 * @returns The id.
 */
export function namespaceId(
  setup: Pick<BuildSetup, "root" | "workspaceRoot">,
  namespace: string,
): string {
  const project = path.relative(setup.workspaceRoot, setup.root).replaceAll("\\", "/");
  const name = namespace === "" ? "~" : namespace.replaceAll(".", "/");
  return (project === "" ? name : `${project}:${name}`).replaceAll(DOT_RE, "~");
}

/**
 * Whether a default-locale catalog module's source makes it a namespace: its default export is
 * `defineMessages({ ... })` from `@typedintl/core` (read from its syntax). A catalog module without
 * it (an app with a whole catalog) resolves as it always did. JSON files are never listed: the
 * catalog listing leaves them out.
 *
 * @param code - The module's source.
 * @param file - Its file name.
 * @returns `true` for a namespace module.
 */
export const isNamespaceSource = (code: string, file?: string): boolean =>
  isNamespaceModuleSource(code, file);

async function kindOf(file: string): Promise<NamespaceKind> {
  try {
    return namespaceKind(await readFile(file, "utf8"), file);
  } catch {
    return undefined;
  }
}

/** A catalog module, with its namespace's id and its project's default locale. */
export interface IndexedModule {
  readonly module: CatalogModule;
  readonly id: string;
  readonly defaultLocale: string | undefined;
}

/** Every project's catalog modules, by file and by namespace id. */
export interface Indexed {
  readonly byFile: ReadonlyMap<string, IndexedModule>;
  readonly byId: ReadonlyMap<string, NamespaceFiles>;
  /** Projects whose catalogs could not be listed (left out). */
  readonly problems: readonly string[];
  /**
   * How many namespaces the app can import: its own, and those of the workspace packages its
   * `package.json` depends on (through other workspace packages too). Not those of a package
   * that merely shares the workspace.
   */
  readonly usable: number;
}

type Project = Pick<BuildSetup, "root" | "workspaceRoot" | "config">;

/** The fewest namespaces an app can import for its client build to name words files (see `namesFiles`). */
export const MIN_NAMED = 100;

/** A package's name and the names of the packages it depends on, from its `package.json`. */
async function packageOf(root: string): Promise<{ name: string | undefined; needs: string[] }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  } catch {
    return { name: undefined, needs: [] };
  }
  if (typeof parsed !== "object" || parsed === null) return { name: undefined, needs: [] };
  const needs = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
    .map((field): unknown => Reflect.get(parsed, field))
    .flatMap((listed) =>
      typeof listed === "object" && listed !== null ? Object.keys(listed) : [],
    );
  const name: unknown = Reflect.get(parsed, "name");
  return { name: typeof name === "string" ? name : undefined, needs };
}

/**
 * Which of `projects` the first one (the app) can import from: itself, and each whose package
 * its `package.json` depends on, directly or through another of them.
 */
async function reachableFrom(projects: readonly Pick<BuildSetup, "root">[]): Promise<boolean[]> {
  const packages = await Promise.all(projects.map((project) => packageOf(project.root)));
  const reached = projects.map((_, at) => at === 0);
  const queue = [0];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const name of packages[next]?.needs ?? []) {
      const at = packages.findIndex((found) => found.name === name);
      if (at === -1 || reached[at] === true) continue;
      reached[at] = true;
      queue.push(at);
    }
  }
  return reached;
}

const defaultLocaleOf = (project: Pick<BuildSetup, "config">): string | undefined =>
  project.config.defaultLocale ?? project.config.locales?.[0];

/**
 * The catalog modules of the app and of the workspace's other projects (each named by its own
 * config), listed once until a catalog file is added or removed.
 */
export class NamespaceIndex {
  private listing: Promise<Indexed> | undefined;
  private indexed: Indexed | undefined;

  constructor(private readonly host: NamespaceHost) {}

  reset(): void {
    this.listing = undefined;
  }

  /**
   * Whether a client build names the words files of its lazy pages in place of their namespaces
   * (see `WordFilesPlugin.listed`): the app can import at least {@link MIN_NAMED} namespaces
   * (see {@link Indexed.usable}). Counted from the catalogs the configs list, since the plugin
   * decides as it transforms, before the build knows which namespaces are imported. A smaller
   * app's entry holds its few definitions for less than the names and the code that reads them,
   * and a namespace its pages share stays in the entry, not in a chunk of its own.
   */
  async namesFiles(): Promise<boolean> {
    return (await this.load()).usable >= MIN_NAMED;
  }

  /** {@link namesFiles} of the last listing (`false` before the first). */
  namedFiles(): boolean {
    return (this.indexed?.usable ?? 0) >= MIN_NAMED;
  }

  load(): Promise<Indexed> {
    this.listing ??= this.host.ready().then(async (setup) => {
      const byFile = new Map<string, IndexedModule>();
      const byId = new Map<
        string,
        { id: string; locales: Map<string, string>; known: readonly string[] }
      >();
      const problems: string[] = [];
      const projects: Project[] = [setup, ...setup.projects];
      const [listed, reached] = await Promise.all([
        Promise.allSettled(projects.map((project) => listCatalogModules(project))),
        reachableFrom(projects),
      ]);
      const usable = new Set<string>();
      for (const [at, project] of projects.entries()) {
        const result = listed[at];
        if (result === undefined) continue;
        if (result.status === "rejected") {
          // The app's own catalogs must list; another project's problem only leaves it out.
          const reason: unknown = result.reason;
          if (at === 0) throw reason;
          problems.push(reason instanceof Error ? reason.message : String(reason));
          continue;
        }
        const modules: CatalogModule[] = result.value;
        const defaultLocale = defaultLocaleOf(project);
        for (const module of modules) {
          // A file two projects list belongs to the first (the app).
          const file = fileKey(module.file);
          if (byFile.has(file)) continue;
          const id = namespaceId(project, module.namespace);
          if (reached[at] === true) usable.add(id);
          byFile.set(file, { module: { ...module, file }, id, defaultLocale });
          let entry = byId.get(id);
          if (entry === undefined) {
            entry = {
              id,
              locales: new Map(),
              known: [
                ...new Set([
                  ...(defaultLocale === undefined ? [] : [defaultLocale]),
                  ...(project.config.locales ?? []),
                  ...(setup.config.locales ?? []),
                ]),
              ],
            };
            byId.set(id, entry);
          }
          entry.locales.set(module.locale, file);
          if (!entry.known.includes(module.locale)) entry.known = [...entry.known, module.locale];
        }
      }
      const indexed = { byFile, byId, problems, usable: usable.size };
      this.indexed = indexed;
      return indexed;
    });
    return this.listing;
  }

  /**
   * The catalog module at `file` in the last listing, if it was one: what a file was, read after it
   * changed (a removed file is in no new listing).
   */
  listedAt(file: string): IndexedModule | undefined {
    return this.indexed?.byFile.get(fileKey(file));
  }

  /** The catalog module at `file`, if it is one. */
  async moduleAt(file: string): Promise<IndexedModule | undefined> {
    return (await this.load()).byFile.get(fileKey(file));
  }

  /** Files read for {@link isNamespace}, until they change. */
  private readonly namespaceFiles = new Map<string, Promise<NamespaceKind>>();

  /** What `file` (a default-locale catalog module) is. */
  private kindAt(file: string): Promise<NamespaceKind> {
    const key = fileKey(file);
    let found = this.namespaceFiles.get(key);
    if (found === undefined) {
      found = kindOf(file);
      this.namespaceFiles.set(key, found);
    }
    return found;
  }

  /** Whether `file` (a default-locale catalog module) default-exports `defineMessages(...)`. */
  async isNamespace(file: string): Promise<boolean> {
    return (await this.kindAt(file)) !== undefined;
  }

  /**
   * Whether `file` (a default-locale catalog module) default-exports
   * `defineMessages({ ... }, { bundled: true })`: its words are in the code that imports it, so
   * nothing loads, preloads or sends them.
   */
  async isBundled(file: string): Promise<boolean> {
    return (await this.kindAt(file)) === "bundled";
  }

  /** What was read of `file`, if it was. */
  known(file: string): Promise<NamespaceKind> | undefined {
    return this.namespaceFiles.get(fileKey(file));
  }

  /** Forgets what was read of `file` (it changed). */
  changed(file: string): void {
    this.namespaceFiles.delete(fileKey(file));
  }

  /**
   * The namespace an import of `file` from `importer` resolves to: `file` is a default-locale
   * catalog module that default-exports `defineMessages(...)`, and `importer` is neither a catalog
   * (a type import of the default locale) nor a dependency. Every other import resolves as is.
   *
   * @param file - The imported file (absolute, no query).
   * @param importer - The importing file (absolute, no query).
   * @returns The namespace's files, or `undefined`.
   */
  async namespaceOf(file: string, importer: string): Promise<NamespaceFiles | undefined> {
    if (NODE_MODULES_RE.test(importer)) return undefined;
    const indexed = await this.load();
    const found = indexed.byFile.get(fileKey(file));
    // Another locale's file, or a catalog of a whole-catalog app: imported as itself.
    if (found === undefined || found.module.locale !== found.defaultLocale) return undefined;
    if (!(await this.isNamespace(file))) return undefined;
    if (indexed.byFile.has(fileKey(importer))) return undefined;
    await this.used(file, found.id);
    return indexed.byId.get(found.id);
  }

  /**
   * Notes that code imports the namespace `id` of `file`, as the kind it is now: see
   * {@link resolved}. A rebuild of Rollup resolves no import of an unchanged module again, so its
   * definition, which is loaded each time, says it too.
   */
  async used(file: string, id: string): Promise<void> {
    if (await this.isBundled(file)) {
      this.resolved.delete(id);
      this.bundledIds.add(id);
    } else {
      this.resolved.add(id);
      this.bundledIds.delete(id);
    }
  }

  /** Ids of the bundled namespaces an import resolved to. */
  private readonly bundledIds = new Set<string>();

  /** The namespace module of a module id that holds a bundled namespace's words, if it is one. */
  bundledIn = (moduleId: string): { readonly locale: string; readonly id: string } | undefined => {
    const found = this.indexed?.byFile.get(fileKey(cleanModuleId(moduleId)));
    return found !== undefined && this.bundledIds.has(found.id)
      ? { locale: found.module.locale, id: found.id }
      : undefined;
  };

  /**
   * Ids of the namespaces an import resolved to, whose words load. The chunk map and the words
   * grouping name only these: a whole catalog (no `defineMessages`) is a catalog module, not a
   * namespace, and a bundled namespace's words are code.
   */
  private readonly resolved = new Set<string>();

  /** {@link candidateNames}, per listing. */
  private candidates: { readonly of: Indexed; readonly names: ReadonlySet<string> } | undefined;

  /**
   * Every last segment an import of a default-locale catalog module can end with: its file name
   * without the extension, its folder's name, and its namespace's last segment. Read from the
   * listing alone (no file is read), so a resolver skips every other import before resolving it.
   */
  async candidateNames(): Promise<ReadonlySet<string>> {
    const indexed = await this.load();
    if (this.candidates?.of === indexed) return this.candidates.names;
    const names = new Set<string>();
    for (const { module, defaultLocale } of indexed.byFile.values()) {
      if (module.locale !== defaultLocale) continue;
      names.add(path.basename(module.file).replace(/\.[^.]+$/u, ""));
      names.add(path.basename(path.dirname(module.file)));
      names.add(module.namespace.split(".").at(-1) ?? module.namespace);
    }
    this.candidates = { of: indexed, names };
    return names;
  }

  /**
   * The last segment an import specifier of each namespace module ends with (its file name without
   * the extension, or its folder's name for an `index` file): a cheap filter before resolving.
   * Empty for an app without namespaces.
   */
  async specifierNames(): Promise<ReadonlySet<string>> {
    const modules = [...(await this.load()).byFile.values()]
      .filter(({ module, defaultLocale }) => module.locale === defaultLocale)
      .map(({ module }) => module.file);
    const namespaces = await Promise.all(modules.map((file) => this.isNamespace(file)));
    const found = await Promise.all(modules.map((file) => this.moduleAt(file)));
    const names = new Set<string>();
    for (const [at, file] of modules.entries()) {
      if (namespaces[at] !== true) continue;
      const base = path.basename(file).replace(/\.[^.]+$/u, "");
      names.add(base === "index" ? path.basename(path.dirname(file)) : base);
      const namespace = found[at]?.module.namespace;
      if (namespace !== undefined) names.add(namespace.split(".").at(-1) ?? namespace);
    }
    return names;
  }

  /** The namespace module of a module id, once an import resolved to it (for the chunk map). */
  catalogOf = (moduleId: string): { readonly locale: string; readonly id: string } | undefined => {
    const found = this.indexed?.byFile.get(fileKey(cleanModuleId(moduleId)));
    return found === undefined || !this.resolved.has(found.id)
      ? undefined
      : { locale: found.module.locale, id: found.id };
  };

  /**
   * Whether a file is a catalog module of the config, and of its namespace's main language: for
   * a warning of the bundler's that names one (see `ownImportWarning`). `undefined` for any
   * other file.
   */
  catalogFile = (file: string): { readonly main: boolean } | undefined => {
    const found = this.indexed?.byFile.get(fileKey(cleanModuleId(file)));
    return found && { main: found.module.locale === found.defaultLocale };
  };

  /**
   * The namespaces an import resolved to, each with its definition module's id and its catalog
   * files with their sizes: what the chunk grouping plans from. Empty before the listing.
   */
  resolvedNamespaces = (): readonly {
    readonly id: string;
    readonly define: string;
    readonly files: readonly {
      readonly file: string;
      readonly locale: string;
      readonly bytes: number;
    }[];
  }[] => {
    const out: {
      id: string;
      define: string;
      files: { file: string; locale: string; bytes: number }[];
    }[] = [];
    for (const [id, namespace] of this.indexed?.byId ?? []) {
      if (!this.resolved.has(id)) continue;
      const defaultFile = [...namespace.locales.values()].find(
        (file) =>
          this.indexed?.byFile.get(fileKey(file))?.defaultLocale ===
          this.indexed?.byFile.get(fileKey(file))?.module.locale,
      );
      if (defaultFile === undefined) continue;
      const files = [...namespace.locales].map(([locale, file]) => {
        let bytes = 0;
        try {
          bytes = statSync(file).size;
        } catch {
          // A file that is gone counts for nothing: the build reports it.
        }
        return { file, locale, bytes };
      });
      out.push({ id, define: `${DEFINE_PREFIX}${defaultFile}`, files });
    }
    return out;
  };

  /** The id of the namespace a module uses: the module an import of its catalog resolved to. */
  usedBy = (moduleId: string): string | undefined => {
    const file = fileOfUseModule(moduleId);
    const id = file === undefined ? undefined : this.indexed?.byFile.get(fileKey(file))?.id;
    return id !== undefined && this.resolved.has(id) ? id : undefined;
  };
}

/**
 * The one form of a file path the index keys on: Vite names files with `/` on Windows too, webpack
 * and Node with `\\`, so a lookup by either finds the same module.
 *
 * @param file - An absolute path.
 * @returns The path with `/` separators on Windows, as it is elsewhere.
 */
export const fileKey = (file: string): string =>
  path.sep === "\\" ? file.replaceAll("\\", "/") : file;

/**
 * A hash of a namespace's catalog files: the same in every module graph of one build, new when a
 * file changes (so a second definition of the same files is not taken for a hot update).
 *
 * @param files - The namespace.
 * @param imported - The modules those files read words from, in an order that does not change.
 * @returns The revision.
 */
export async function namespaceRevision(
  files: NamespaceFiles,
  imported: readonly string[] = [],
): Promise<string> {
  const entries = [
    ...[...files.locales].toSorted(([left], [right]) => (left < right ? -1 : 1)),
    ...imported.map((file) => ["", file] as const),
  ];
  const contents = await Promise.all(entries.map(([, file]) => readFile(file).catch(() => "")));
  const hash = createHash("sha256");
  for (const [at, [locale]] of entries.entries()) {
    hash.update(`${locale}\0`);
    hash.update(contents[at] ?? "");
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * The definition module: `defineNamespace(id, { locale: () => import(file) })`.
 *
 * @param files - The namespace.
 * @param specifierOf - The import specifier of a catalog file, as the module will be resolved.
 * @param revision - See {@link namespaceRevision}; Vite leaves it out.
 * @param loaded - A module whose default export wraps the loaders (Vite: each loaded words module
 *   then registers what it hands over).
 * @returns The module's code.
 */
export function defineCode(
  files: NamespaceFiles,
  specifierOf: (file: string) => string = (file) => file,
  revision?: string,
  loaded?: string,
): string {
  const loaders = [...files.locales]
    .map(
      ([locale, file]) =>
        `  ${JSON.stringify(locale)}: () => import(${JSON.stringify(specifierOf(file))}),`,
    )
    .join("\n");
  // The loaders, through `loaded` when given: one call for the table, not one per locale.
  const open = loaded === undefined ? "{" : "/*#__PURE__*/ __typedintl_loaded({";
  const close = loaded === undefined ? "}" : "})";
  const tail = revision === undefined ? `${close})` : `${close}, ${JSON.stringify(revision)})`;
  return [
    ...(loaded === undefined ? [] : [`import __typedintl_loaded from ${JSON.stringify(loaded)};`]),
    `import { defineNamespace } from ${JSON.stringify(NAMESPACE_SPECIFIER)};`,
    `export default /*#__PURE__*/ defineNamespace(${JSON.stringify(files.id)}, ${open}`,
    loaders,
    `${tail};`,
  ].join("\n");
}

/**
 * The definition module of a bundled namespace: `defineBundled(id, locales, { locale: words })`, each
 * locale's words imported statically. With `lazy` (an app's browser build), the main language's
 * alone: `defineBundled(id, locales, { en: words }, { de: () => import(...) })`, each other
 * locale a chunk the browser loads in the page's locale, where the page did not carry its words
 * (`NamespaceSet.dehydrate()`), so it holds one locale's, not all.
 *
 * @param files - The namespace.
 * @param options - As for {@link defineCode}.
 * @returns The module's code.
 */
export function bundledCode(
  files: NamespaceFiles,
  options: {
    readonly specifierOf: (file: string) => string;
    /** A module whose `bundled` export registers what the words modules hand over (Vite). */
    readonly loaded?: string | undefined;
    /** Whether the locales other than the main language load (needs a file of the main one). */
    readonly lazy?: boolean | undefined;
  },
): string {
  const { specifierOf, loaded } = options;
  const [main] = files.known;
  const lazy = options.lazy === true && main !== undefined && files.locales.has(main);
  const entries = [...files.locales].filter(([locale]) => !lazy || locale === main);
  const later = lazy ? [...files.locales].filter(([locale]) => locale !== main) : [];
  const modules = `{ ${entries.map(([locale], at) => `${JSON.stringify(locale)}: __typedintl_words${at}`).join(", ")} }`;
  const loaders = `{ ${later.map(([locale, file]) => `${JSON.stringify(locale)}: () => import(${JSON.stringify(specifierOf(file))})`).join(", ")} }`;
  const args = [
    JSON.stringify(files.id),
    JSON.stringify(files.known),
    loaded === undefined ? modules : `/*#__PURE__*/ __typedintl_loaded(${modules})`,
    ...(lazy
      ? [loaded === undefined ? loaders : `/*#__PURE__*/ __typedintl_later(${loaders})`]
      : []),
  ];
  return [
    ...(loaded === undefined
      ? []
      : [
          `import { bundled as __typedintl_loaded${lazy ? ", later as __typedintl_later" : ""} } from ${JSON.stringify(loaded)};`,
        ]),
    `import { defineBundled } from ${JSON.stringify(NAMESPACE_SPECIFIER)};`,
    ...entries.map(
      ([, file], at) =>
        `import * as __typedintl_words${at} from ${JSON.stringify(specifierOf(file))};`,
    ),
    `export default /*#__PURE__*/ defineBundled(${args.join(", ")});`,
  ].join("\n");
}

/**
 * The module a catalog import resolves to: the definition, marked as used when it evaluates.
 *
 * @param definition - The import specifier of the DEF module.
 * @returns The module's code.
 */
export const startCode = (definition: string): string =>
  [
    `import { startNamespace } from ${JSON.stringify(NAMESPACE_SPECIFIER)};`,
    `import namespace from ${JSON.stringify(definition)};`,
    "export default /*#__PURE__*/ startNamespace(namespace);",
  ].join("\n");
