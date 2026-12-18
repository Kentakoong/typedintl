import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import MagicString from "magic-string";
import { parseSync } from "oxc-parser";
import type { Plugin } from "vite";
import type { BuildSetup } from "../precompile/setup.js";
import { cleanModuleId } from "../precompile/transform.js";
import { escapeControls } from "../terminal-text.js";
import { type CatalogModule, listCatalogModules } from "./catalog-modules.js";

/** What a module importing a default-locale catalog gets: the namespace, marked as used. */
export const USE_PREFIX = "\0typedintl-ns:";
/** The namespace's definition: its id and a loader per locale (imported alone when hoisted). */
export const DEFINE_PREFIX = "\0typedintl-def:";
const NAMESPACE_SPECIFIER = "@typedintl/core/namespace";

export { chunksPlugin } from "./vite-chunks.js";

const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const VIRTUAL_RE = /^\0typedintl-(?:ns|def):/u;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(/u;
const DOT_RE = /\./gu;

/** Rollup's `isExternal` (Rolldown's module info has none: its ids are absolute anyway). */
const isExternalModule = (info: object | null): boolean =>
  info !== null && Reflect.get(info, "isExternal") === true;

/** What the namespace plugins read of the main plugin. */
export interface NamespaceHost {
  readonly ready: () => Promise<BuildSetup>;
}

/** A namespace: its id and its catalog module per locale. */
interface NamespaceFiles {
  readonly id: string;
  readonly locales: Map<string, string>;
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
  return (project === "" ? name : `${project}:${name}`).replace(DOT_RE, "~");
}

const DEFINE_MESSAGES_RE = /\bexport\s+default\s+defineMessages\s*\(/u;
const DEFINE_MESSAGES_IMPORT_RE = /\bimport\s*\{[^}]*\bdefineMessages\b[^}]*\}\s*from\s*["']@typedintl\/core/u;

/**
 * Whether a default-locale catalog module is a namespace: its default export is
 * `defineMessages({ ... })`. A catalog without it (an app with a whole catalog, a JSON file)
 * resolves as it always did.
 */
async function isNamespaceModule(file: string): Promise<boolean> {
  let code: string;
  try {
    code = await readFile(file, "utf8");
  } catch {
    return false;
  }
  return DEFINE_MESSAGES_RE.test(code) && DEFINE_MESSAGES_IMPORT_RE.test(code);
}

/** A catalog module, with its namespace's id and its project's default locale. */
interface IndexedModule {
  readonly module: CatalogModule;
  readonly id: string;
  readonly defaultLocale: string | undefined;
}

/** Every project's catalog modules, by file and by namespace id. */
interface Indexed {
  readonly byFile: ReadonlyMap<string, IndexedModule>;
  readonly byId: ReadonlyMap<string, NamespaceFiles>;
  /** Projects whose catalogs could not be listed (left out). */
  readonly problems: readonly string[];
}

type Project = Pick<BuildSetup, "root" | "workspaceRoot" | "config">;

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

  async load(): Promise<Indexed> {
    this.listing ??= this.host.ready().then(async (setup) => {
      const byFile = new Map<string, IndexedModule>();
      const byId = new Map<string, NamespaceFiles>();
      const problems: string[] = [];
      const projects: Project[] = [setup, ...setup.projects];
      for (const [at, project] of projects.entries()) {
        let modules: CatalogModule[];
        try {
          modules = await listCatalogModules(project);
        } catch (error) {
          // The app's own catalogs must list; another project's problem only leaves it out.
          if (at === 0) throw error;
          problems.push(error instanceof Error ? error.message : String(error));
          continue;
        }
        const defaultLocale = defaultLocaleOf(project);
        for (const module of modules) {
          // A file two projects list belongs to the first (the app).
          if (byFile.has(module.file)) continue;
          const id = namespaceId(project, module.namespace);
          byFile.set(module.file, { module, id, defaultLocale });
          let entry = byId.get(id);
          if (entry === undefined) {
            entry = { id, locales: new Map() };
            byId.set(id, entry);
          }
          entry.locales.set(module.locale, module.file);
        }
      }
      const indexed = { byFile, byId, problems };
      this.indexed = indexed;
      return indexed;
    });
    return this.listing;
  }

  /** The catalog module at `file`, if it is one. */
  async moduleAt(file: string): Promise<IndexedModule | undefined> {
    return (await this.load()).byFile.get(file);
  }

  /** Files read for {@link isNamespace}, until they change. */
  private readonly namespaceFiles = new Map<string, Promise<boolean>>();

  /** Whether `file` (a default-locale catalog module) default-exports `defineMessages(...)`. */
  isNamespace(file: string): Promise<boolean> {
    let found = this.namespaceFiles.get(file);
    if (found === undefined) {
      found = isNamespaceModule(file);
      this.namespaceFiles.set(file, found);
    }
    return found;
  }

  /** Forgets what was read of `file` (it changed). */
  changed(file: string): void {
    this.namespaceFiles.delete(file);
  }

  /** The namespace module of a module id, once loaded (for the chunk map). */
  catalogOf = (moduleId: string): { readonly locale: string; readonly id: string } | undefined => {
    const found = this.indexed?.byFile.get(cleanModuleId(moduleId));
    return found === undefined ? undefined : { locale: found.module.locale, id: found.id };
  };

  /** The id of the namespace a module uses: the module an import of its catalog resolved to. */
  usedBy = (moduleId: string): string | undefined =>
    moduleId.startsWith(USE_PREFIX)
      ? this.indexed?.byFile.get(moduleId.slice(USE_PREFIX.length))?.id
      : undefined;
}

/** The definition module: `defineNamespace(id, { locale: () => import(file) })`. */
function defineCode(files: NamespaceFiles): string {
  const loaders = [...files.locales]
    .map(([locale, file]) => `  ${JSON.stringify(locale)}: () => import(${JSON.stringify(file)}),`)
    .join("\n");
  return [
    `import { defineNamespace } from ${JSON.stringify(NAMESPACE_SPECIFIER)};`,
    `export default /*#__PURE__*/ defineNamespace(${JSON.stringify(files.id)}, {`,
    loaders,
    "});",
  ].join("\n");
}

/** The module a catalog import resolves to: the definition, marked as used when it evaluates. */
const useCode = (file: string): string =>
  [
    `import { startNamespace } from ${JSON.stringify(NAMESPACE_SPECIFIER)};`,
    `import namespace from ${JSON.stringify(`${DEFINE_PREFIX}${file}`)};`,
    "export default /*#__PURE__*/ startNamespace(namespace);",
  ].join("\n");

/**
 * Resolves each import of a default-locale catalog module (from code that is not a catalog) to a
 * namespace handle built in memory: the module's id and a loader per locale. Nothing is written.
 */
export function namespacesPlugin(index: NamespaceIndex): Plugin {
  return {
    name: "typedintl:namespaces",
    enforce: "pre",

    async buildStart() {
      for (const problem of (await index.load()).problems) this.warn(escapeControls(problem));
    },

    configureServer(server) {
      const changed = (): void => {
        index.reset();
      };
      server.watcher.on("add", changed);
      server.watcher.on("unlink", changed);
      server.watcher.on("change", (file) => {
        index.changed(path.resolve(file));
      });
    },

    resolveId: {
      filter: { id: { exclude: [/^\0(?!typedintl-)/u, /^node:/u] } },
      async handler(source, importer, options) {
        if (VIRTUAL_RE.test(source)) return source;
        if (importer === undefined || VIRTUAL_RE.test(importer)) return null;
        if (NODE_MODULES_RE.test(importer)) return null;
        // Only a catalog import is answered: everything else resolves as if this hook were not
        // here (Vite decides SSR externals in its own resolution).
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (resolved?.external !== false) return null;
        const file = resolved.id;
        if (cleanModuleId(file) !== file) return null;
        const found = await index.moduleAt(file);
        if (found === undefined) return null;
        // Another locale's file, or a catalog importing one (a type import of the default): as is.
        if (found.module.locale !== found.defaultLocale) return null;
        // A catalog of a whole-catalog app: imported as itself.
        if (!(await index.isNamespace(file))) return null;
        if ((await index.moduleAt(cleanModuleId(importer))) !== undefined) return null;
        return `${USE_PREFIX}${file}`;
      },
    },

    load: {
      filter: { id: VIRTUAL_RE },
      async handler(id) {
        if (id.startsWith(USE_PREFIX)) return useCode(id.slice(USE_PREFIX.length));
        if (!id.startsWith(DEFINE_PREFIX)) return null;
        const file = id.slice(DEFINE_PREFIX.length);
        const found = await index.moduleAt(file);
        const files = found === undefined ? undefined : (await index.load()).byId.get(found.id);
        if (files === undefined) {
          return this.error(
            escapeControls(`[typedintl] ${file} is no longer a catalog module of the config`),
          );
        }
        this.addWatchFile(file);
        return defineCode(files);
      },
    },
  };
}

/** Ids of the namespaces a module reaches through static imports (not through `import()`). */
async function reachedNamespaces(
  context: {
    load: (options: { id: string; resolveDependencies: true }) => Promise<{
      readonly importedIds: readonly string[];
    }>;
    getModuleInfo: (id: string) => object | null;
  },
  root: string,
  busy: ReadonlySet<string>,
): Promise<string[]> {
  const found = new Set<string>();
  const seen = new Set<string>([root]);
  const queue = [root];
  while (queue.length > 0) {
    const id = queue.pop() ?? "";
    // A module transforming now waits on its own walk: loading it here would never settle.
    if (busy.has(id)) continue;
    const info = await context.load({ id, resolveDependencies: true });
    for (const imported of info.importedIds) {
      if (imported.startsWith(USE_PREFIX)) {
        found.add(imported.slice(USE_PREFIX.length));
      } else if (
        !seen.has(imported) &&
        // Externals (SSR's bare `react`, `node:` built-ins) are ids, not files: never load them.
        path.isAbsolute(imported) &&
        !isExternalModule(context.getModuleInfo(imported)) &&
        !NODE_MODULES_RE.test(imported)
      ) {
        seen.add(imported);
        queue.push(imported);
      }
    }
  }
  return [...found].toSorted();
}

/**
 * Hoists namespaces across `import()` (builds only): each dynamic import with a literal specifier
 * starts loading, in the browser's locale, the namespaces of the module graph it imports, so the
 * words request leaves with the chunk request instead of after it ran. Computed from the module
 * graph on every build; nothing is stored.
 */
export function hoistPlugin(host: NamespaceHost): Plugin {
  /** Modules whose transform is walking the graph now. */
  const busy = new Set<string>();
  return {
    name: "typedintl:hoist-namespaces",
    enforce: "post",
    apply: "build",

    transform: {
      filter: { code: DYNAMIC_IMPORT_RE, id: { exclude: [NODE_MODULES_RE, /^\0/u] } },
      async handler(code, id) {
        await host.ready();
        const result = parseSync(`${cleanModuleId(id)}.js`, code, { lang: "js" });
        const requests = result.module.dynamicImports.filter((entry) => {
          const quote = code[entry.moduleRequest.start];
          return quote === '"' || quote === "'";
        });
        if (requests.length === 0) return null;
        busy.add(id);
        try {
          const output = new MagicString(code);
          const handles = new Map<string, string>();
          let hoisted = false;
          for (const entry of requests) {
            const specifier = code.slice(entry.moduleRequest.start + 1, entry.moduleRequest.end - 1);
            const resolved = await this.resolve(specifier, id);
            if (resolved === null || resolved.external === true) continue;
            const files = await reachedNamespaces(this, resolved.id, busy);
            if (files.length === 0) continue;
            const names = files.map((file) => {
              let name = handles.get(file);
              if (name === undefined) {
                name = `__typedintl_ns${handles.size}`;
                handles.set(file, name);
              }
              return name;
            });
            output.prependLeft(entry.start, `(__typedintl_preload([${names.join(", ")}]), `);
            output.appendRight(entry.end, ")");
            hoisted = true;
          }
          if (!hoisted) return null;
          const imports = [...handles].map(
            ([file, name]) => `import ${name} from ${JSON.stringify(`${DEFINE_PREFIX}${file}`)};\n`,
          );
          output.prepend(
            `import { preloadNamespaces as __typedintl_preload } from ${JSON.stringify(NAMESPACE_SPECIFIER)};\n${imports.join("")}`,
          );
          return { code: output.toString(), map: output.generateMap({ hires: "boundary" }) };
        } finally {
          busy.delete(id);
        }
      },
    },
  };
}

/** What the chunk grouping reads of a module. */
interface ChunkModuleInfo {
  readonly isEntry: boolean;
  readonly importers: readonly string[];
  readonly dynamicImporters: readonly string[];
}

/**
 * The entry points (entries and `import()` targets) whose static graph uses the namespace defined
 * by `define` (through the modules an import of its catalog resolves to; a hoisting importer
 * imports the definition, never those, so it does not count). Unlike code, a namespace the entry
 * also uses is not moved into the entry's group: a file-routed app's entry holds every route's
 * loader, so that would put every page's words in one chunk. An extra request costs less than
 * another page's words.
 */
function entryPointsOf(
  define: string,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): string[] {
  const users = (getModuleInfo(define)?.importers ?? []).filter((id) => id.startsWith(USE_PREFIX));
  const out = new Set<string>();
  const seen = new Set<string>();
  const queue = [...users];
  while (queue.length > 0) {
    const id = queue.pop() ?? "";
    if (seen.has(id)) continue;
    seen.add(id);
    const info = getModuleInfo(id);
    if (info === null) continue;
    if (info.isEntry || info.dynamicImporters.length > 0) out.add(id);
    queue.push(...info.importers);
  }
  return [...out].toSorted();
}

/**
 * The chunk group of a catalog module: one chunk per locale for the namespaces used by the same
 * set of entry points (`typedintl-<locale>-<hash>`), so a page's words arrive in one request per
 * locale without configuration. `null` for any other module.
 */
export function createWordsGrouping(
  index: Pick<NamespaceIndex, "catalogOf">,
): (id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null) => string | null {
  return (id, getModuleInfo) => {
    if (id.startsWith("\0")) return null;
    const module = index.catalogOf(id);
    if (module === undefined) return null;
    const defines = (getModuleInfo(id)?.dynamicImporters ?? []).filter((importer) =>
      importer.startsWith(DEFINE_PREFIX),
    );
    const points = new Set(defines.flatMap((define) => entryPointsOf(define, getModuleInfo)));
    if (points.size === 0) return null;
    const hash = createHash("sha256")
      .update([...points].toSorted().join("\n"))
      .digest("hex")
      .slice(0, 8);
    return `typedintl-${module.locale}-${hash}`;
  };
}

type ManualChunks = (
  id: string,
  meta: { getModuleInfo: (id: string) => ChunkModuleInfo | null },
) => string | null | undefined | void;

/**
 * Puts each catalog module in its words chunk (see {@link createWordsGrouping}), in builds: a
 * Rolldown `codeSplitting` group (Vite 8), else `manualChunks` (Rollup, Vite 6 and 7). An app's
 * own function `manualChunks` still decides every other module (and words it names first are
 * left where it put them only when ours has no group for them). An object `manualChunks`
 * (Rollup) is left alone, without words grouping: each words module is then its own chunk.
 */
export function groupingPlugin(index: NamespaceIndex): Plugin {
  const group = createWordsGrouping(index);
  /** A library build keeps its entries' exports exactly: no group may move modules around it. */
  let strict = false;
  return {
    name: "typedintl:group-words",
    apply: "build",

    options(options) {
      strict = Reflect.get(options, "preserveEntrySignatures") === "strict";
      return null;
    },

    async buildStart() {
      await index.load();
    },

    outputOptions(options) {
      if (strict) return null;
      const theirs: unknown = Reflect.get(options, "manualChunks");
      const rolldown = this.meta.rolldownVersion !== undefined;
      if (theirs !== undefined || !rolldown) {
        if (theirs !== undefined && typeof theirs !== "function") {
          this.warn(
            "[typedintl] output.manualChunks is an object: the words of each namespace stay in " +
              "a chunk of their own (use a function to keep them grouped by page).",
          );
          return null;
        }
        const user = theirs;
        const manualChunks: ManualChunks = (id, meta) =>
          group(id, meta.getModuleInfo) ??
          (typeof user === "function" ? Reflect.apply(user, undefined, [id, meta]) : undefined);
        // Rollup's option (Vite 6 and 7), and an app's own on Rolldown, where it is deprecated.
        return { ...options, ["manualChunks" as string]: manualChunks };
      }
      const current = options.codeSplitting;
      if (current === false) return null;
      const groups = typeof current === "object" ? (current.groups ?? []) : [];
      return {
        ...options,
        codeSplitting: {
          ...(typeof current === "object" ? current : {}),
          groups: [
            {
              debugName: "typedintl words",
              // Only the catalog modules: what they import (typedintl) stays with the code.
              includeDependenciesRecursively: false,
              name: (id, context) => group(id, (module) => context.getModuleInfo(module)),
              priority: Number.MAX_SAFE_INTEGER,
            },
            ...groups,
          ],
        },
      };
    },
  };
}
