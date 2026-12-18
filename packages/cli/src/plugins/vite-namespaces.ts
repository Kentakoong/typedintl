import { createHash } from "node:crypto";
import path from "node:path";
import { MagicString } from "magic-string";
import { parseSync } from "oxc-parser";
import type { Plugin, ViteDevServer } from "vite";
import { cleanModuleId } from "../precompile/transform.js";
import { escapeControls } from "../terminal-text.js";
import {
  DEFINE_PREFIX,
  NAMESPACE_SPECIFIER,
  USE_PREFIX,
  defineCode,
  startCode,
  type NamespaceHost,
  type NamespaceIndex,
} from "./namespace-index.js";

export {
  DEFINE_PREFIX,
  USE_PREFIX,
  NamespaceIndex,
  namespaceId,
  type NamespaceHost,
} from "./namespace-index.js";
export { chunksPlugin } from "./vite-chunks.js";

const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const VIRTUAL_RE = /^\0typedintl-(?:ns|def):/u;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(/u;

/** Rollup's `isExternal` (Rolldown's module info has none: its ids are absolute anyway). */
const isExternalModule = (info: object | null): boolean =>
  info !== null && Reflect.get(info, "isExternal") === true;

/**
 * A file added or removed while serving: the catalog listing is read again, and when the file is
 * (or was) a catalog module, every namespace definition is built again and the page reloads, as
 * its loaders changed.
 */
async function relist(index: NamespaceIndex, server: ViteDevServer, file: string): Promise<void> {
  const before = await index.moduleAt(file);
  index.reset();
  const after = await index.moduleAt(file);
  if (before === undefined && after === undefined) return;
  for (const module of server.moduleGraph.idToModuleMap.values()) {
    if (module.id?.startsWith(DEFINE_PREFIX) === true) server.moduleGraph.invalidateModule(module);
  }
  server.ws.send({ type: "full-reload" });
}

/**
 * Resolves each import of a default-locale catalog module (from code that is not a catalog) to a
 * namespace handle built in memory: the module's id and a loader per locale. Nothing is written.
 */
export function namespacesPlugin(index: NamespaceIndex): Plugin {
  let serving = false;
  return {
    name: "typedintl:namespaces",
    enforce: "pre",

    configResolved(config) {
      serving = config.command === "serve";
    },

    async buildStart() {
      for (const problem of (await index.load()).problems) this.warn(escapeControls(problem));
    },

    configureServer(server) {
      const listed = (file: string): void => {
        void relist(index, server, path.resolve(file));
      };
      server.watcher.on("add", listed);
      server.watcher.on("unlink", listed);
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
        if ((await index.namespaceOf(file, cleanModuleId(importer))) === undefined) return null;
        return `${USE_PREFIX}${file}`;
      },
    },

    load: {
      filter: { id: VIRTUAL_RE },
      async handler(id) {
        if (id.startsWith(USE_PREFIX)) {
          return startCode(`${DEFINE_PREFIX}${id.slice(USE_PREFIX.length)}`);
        }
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
        // An edited locale file updates this module: defined again, its namespace reloads in
        // place where it had loaded (no page reload, no state lost).
        return serving
          ? `${defineCode(files)}\nif (import.meta.hot) import.meta.hot.accept();`
          : defineCode(files);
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
    // oxlint-disable-next-line no-await-in-loop -- The walk loads one module at a time, so a cycle cannot load twice.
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
            const specifier = code.slice(
              entry.moduleRequest.start + 1,
              entry.moduleRequest.end - 1,
            );
            // oxlint-disable-next-line no-await-in-loop -- Handle names are numbered in import order.
            const resolved = await this.resolve(specifier, id);
            if (resolved === null || resolved.external === true) continue;
            // oxlint-disable-next-line no-await-in-loop -- Each walk may share modules with the one before.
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
 * own function `manualChunks` still decides every other module; ours wins for the namespace
 * catalog modules it has a group for, even when theirs names them. An object `manualChunks`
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
        const manualChunks: ManualChunks = (id, meta) => {
          const ours = group(id, meta.getModuleInfo);
          if (typeof ours === "string" || typeof user !== "function") return ours;
          const theirChunk: unknown = Reflect.apply(user, undefined, [id, meta]);
          return typeof theirChunk === "string" ? theirChunk : undefined;
        };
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
