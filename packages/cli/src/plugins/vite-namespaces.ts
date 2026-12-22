import { createHash } from "node:crypto";
import path from "node:path";
import { parseSync } from "oxc-parser";
import type { Environment, Plugin, Rolldown, ViteDevServer } from "vite";
import { cleanModuleId } from "../precompile/transform.js";
import { escapeControls } from "../terminal-text.js";
import {
  DEFINE_PREFIX,
  USE_PREFIX,
  WORDS_QUERY,
  bundledCode,
  defineCode,
  fileOfUseModule,
  moduleIdOfUse,
  startCode,
  type IndexedModule,
  type NamespaceFiles,
  type NamespaceIndex,
} from "./namespace-index.js";
import { inlineRuntimeIntoWords } from "./vite-runtime.js";
import { FILES_LOADER_ID, FILES_LOADER_RE } from "./vite-word-files.js";
import { COMPILED_WORDS_LOADER_ID, WORDS_LOADER_ID, WORDS_LOADER_RE } from "./vite-words.js";

export {
  DEFINE_PREFIX,
  USE_PREFIX,
  NamespaceIndex,
  namespaceId,
  type NamespaceHost,
} from "./namespace-index.js";
export { hoistPlugin } from "./vite-hoist.js";
export { chunksPlugin, wordFilesPlugin } from "./vite-word-files.js";
export { wordsPlugin } from "./vite-words.js";
export { WORDS_QUERY } from "./namespace-index.js";

/** Writes the definitions whose words are files: `wordFilesPlugin` (vite-word-files.ts). */
export interface FiledDefinitions {
  readonly definition: (
    context: {
      readonly environment: Environment;
      load(options: { id: string }): Promise<{ readonly code: string | null }>;
      addWatchFile(file: string): void;
      warn(message: string): void;
      error(message: string): never;
    },
    define: string,
    files: NamespaceFiles,
    loaded: string,
  ) => Promise<string | undefined>;
  /** A definition is written as code after all (its namespace is a bundled one). */
  readonly forget: (define: string) => void;
}

const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const VIRTUAL_RE = /^\0typedintl-(?:ns|def):/u;

const HTML_RE = /\.html?$/u;

/** Marks an id that names a catalog file itself, never its namespace (see relatedPlugin). */
const WATCH_QUERY = "?typedintl-watch";

/**
 * A file added or removed while serving: the catalog listing is read again, and when the file is
 * (or was) a catalog module, every namespace definition is built again and the page reloads, as
 * its loaders changed.
 */
async function relist(index: NamespaceIndex, server: ViteDevServer, file: string): Promise<void> {
  // The listing before may be one that failed: this change may be what mends it.
  let failed = false;
  const before = await index.moduleAt(file).catch(() => {
    failed = true;
    return undefined;
  });
  index.reset();
  const after = await index.moduleAt(file);
  if (!failed && before === undefined && after === undefined) return;
  for (const module of server.moduleGraph.idToModuleMap.values()) {
    if (module.id?.startsWith(DEFINE_PREFIX) === true) server.moduleGraph.invalidateModule(module);
  }
  server.ws.send({ type: "full-reload" });
}

/**
 * A file edited while serving: what was read of it is forgotten. When `{ bundled: true }` was written
 * or removed, the namespace becomes another kind of module, so the page reloads.
 */
async function edited(index: NamespaceIndex, server: ViteDevServer, file: string): Promise<void> {
  const before = index.known(file);
  index.changed(file);
  if (before === undefined) return;
  const [was, is] = await Promise.all([before, index.isBundled(file)]);
  if ((was === "bundled") === is) return;
  for (const module of server.moduleGraph.idToModuleMap.values()) {
    if (module.id?.startsWith(DEFINE_PREFIX) === true) server.moduleGraph.invalidateModule(module);
  }
  server.ws.send({ type: "full-reload" });
}

/**
 * The language files `vite build --watch` saw removed, until they are back. No module imports one
 * then, so Rollup stops watching it (Vite 6 and 7): each build watches it again, so writing it back
 * starts a build, and says which language it lacks.
 */
function removedFiles(index: Pick<NamespaceIndex, "listedAt">): {
  readonly changed: (file: string, event: string) => void;
  readonly watch: (build: { addWatchFile(id: string): void; warn(message: string): void }) => void;
} {
  const removed = new Map<string, IndexedModule>();
  return {
    changed: (file, event) => {
      const listed = event === "delete" ? index.listedAt(file) : undefined;
      if (listed === undefined) removed.delete(file);
      else removed.set(file, listed);
    },
    watch: (build) => {
      for (const [file, { module }] of removed) {
        build.addWatchFile(file);
        build.warn(
          escapeControls(
            `[typedintl] ${module.rel} was removed: this build has no "${module.locale}" words of namespace "${module.namespace}" until it is back.`,
          ),
        );
      }
    },
  };
}

/**
 * A dev server lists the catalogs again when a file comes or goes, and reloads an edited one. A
 * listing that fails is logged: nothing awaits a watcher's callback, and Node ends a process on a
 * rejection nothing handles.
 */
function watchLanguageFiles(index: NamespaceIndex, server: ViteDevServer): void {
  const logged = (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    server.config.logger.error(
      escapeControls(message.startsWith("[typedintl]") ? message : `[typedintl] ${message}`),
    );
  };
  const listed = (file: string): void => {
    relist(index, server, path.resolve(file)).catch(logged);
  };
  server.watcher.on("add", listed);
  server.watcher.on("unlink", listed);
  server.watcher.on("change", (file) => {
    edited(index, server, path.resolve(file)).catch(logged);
  });
}

/**
 * Resolves each import of a default-locale catalog module (from code that is not a catalog) to a
 * namespace handle built in memory: the module's id and a loader per locale. Nothing is written.
 */
export function namespacesPlugin(
  index: NamespaceIndex,
  registers: (environment: Pick<Environment, "config">, file: string) => Promise<boolean> = () =>
    Promise.resolve(false),
  inFiles?: FiledDefinitions,
): Plugin {
  let serving = false;
  const removed = removedFiles(index);
  return {
    name: "typedintl:namespaces",
    enforce: "pre",

    configResolved(config) {
      serving = config.command === "serve";
    },

    async buildStart() {
      for (const problem of (await index.load()).problems) this.warn(escapeControls(problem));
      removed.watch(this);
    },

    // `vite build --watch`: what was read of the file is read again, and the listing with it (a
    // file that is gone, or one written since). A dev server's own watcher does this below.
    watchChange(id, { event }) {
      if (serving) return;
      const file = path.resolve(cleanModuleId(id));
      removed.changed(file, event);
      index.changed(file);
      index.reset();
    },

    configureServer(server) {
      watchLanguageFiles(index, server);
    },

    resolveId: {
      filter: { id: { exclude: [/^\0(?!typedintl-)/u, /^node:/u] } },
      async handler(source, importer, options) {
        if (VIRTUAL_RE.test(source) || WORDS_LOADER_RE.test(source)) return source;
        // A dependency on the file itself (see relatedPlugin), not on its namespace.
        if (source.endsWith(WATCH_QUERY)) return source.slice(0, -WATCH_QUERY.length);
        if (importer === undefined || VIRTUAL_RE.test(importer)) return null;
        if (NODE_MODULES_RE.test(importer)) return null;
        // A page's own import, or a server asked for a module with no importer (Vite then names
        // `<root>/index.html`): a URL or file, never a component's import of its words.
        if (HTML_RE.test(cleanModuleId(importer))) return null;
        // Only an import that can name a namespace is resolved here: every other one resolves once,
        // as if this hook were not here (Vite decides SSR externals in its own resolution).
        if (!(await index.candidateNames()).has(specifierTail(source))) return null;
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        // Under `vite dev` a resolution carries no `external` field: only a set one (`true`,
        // "absolute", "relative") is external.
        if (resolved === null || Boolean(resolved.external)) return null;
        const file = resolved.id;
        if (cleanModuleId(file) !== file) return null;
        if ((await index.namespaceOf(file, cleanModuleId(importer))) === undefined) return null;
        return moduleIdOfUse(file, cleanModuleId(importer));
      },
    },

    load: {
      filter: { id: VIRTUAL_RE },
      async handler(id) {
        const used = fileOfUseModule(id);
        if (used !== undefined) return startCode(`${DEFINE_PREFIX}${used}`);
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
        await index.used(file, files.id);
        // Each locale's words under a URL of their own (see WORDS_QUERY): for the default
        // locale that file is also the namespace, and the words modules import nothing (see
        // vite-words.ts).
        const loaded = (await registers(this.environment, file))
          ? COMPILED_WORDS_LOADER_ID
          : WORDS_LOADER_ID;
        // An edited file of a bundled namespace updates the modules that import it, like code: one
        // may have read the words (`bundledWords`) as it evaluated.
        if (await index.isBundled(file)) {
          inFiles?.forget(id);
          // An app's browser build downloads the page's locale, not every locale's words.
          const { config } = this.environment;
          const lazy = !serving && config.consumer === "client" && config.build.lib === false;
          return bundledCode(files, { specifierOf: wordsOf, loaded, lazy });
        }
        // A build writes the words into files, where it can (see vite-word-files.ts).
        const filed = serving ? undefined : await inFiles?.definition(this, id, files, loaded);
        if (filed !== undefined) return filed;
        const code = defineCode(files, wordsOf, undefined, loaded);
        // An edited locale file updates this module: defined again, its namespace reloads in
        // place where it had loaded (no page reload, no state lost).
        return serving ? `${code}\nif (import.meta.hot) import.meta.hot.accept();` : code;
      },
    },
  };
}

/** A locale's words under a URL of their own. */
const wordsOf = (file: string): string => `${file}${WORDS_QUERY}`;

/**
 * The last path segment of an import specifier, without its query or extension: what
 * {@link NamespaceIndex.candidateNames} holds of a namespace's specifiers.
 */
function specifierTail(source: string): string {
  const bare = source.replace(/[?].*$/su, "");
  const last = bare.slice(bare.lastIndexOf("/") + 1);
  return last.replace(/\.[cm]?[jt]sx?$/u, "");
}

/** What the chunk grouping reads of a module. */
interface ChunkModuleInfo {
  readonly isEntry: boolean;
  readonly importers: readonly string[];
  readonly dynamicImporters: readonly string[];
  readonly importedIds?: readonly string[];
  readonly dynamicallyImportedIds?: readonly string[];
}

/**
 * The entry points (entries and `import()` targets) whose static graph uses the namespace defined
 * by `define` (through the modules an import of its catalog resolves to; a hoisting importer
 * imports the definition, never those, so it does not count). Unlike code, a namespace the entry
 * also uses is not moved into the entry's group: a file-routed app's entry holds every route's
 * loader, so that would put every page's words in one chunk. An extra request costs less than
 * another page's words.
 */
export function entryPointsOf(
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

/** A group of namespaces whose catalog files are this large (bytes of source) or more has a chunk of its own. */
const SOLO_BYTES = 6 * 1024;
/** The bytes of source the small groups of one kind share a chunk up to. */
const BUCKET_BYTES = 12 * 1024;

const hashOf = (text: string, length: number): string =>
  createHash("sha256").update(text).digest("hex").slice(0, length);

/** What the words grouping reads of the index: its catalog modules, and the namespaces it plans. */
export type GroupingIndex = Pick<NamespaceIndex, "catalogOf"> &
  Partial<Pick<NamespaceIndex, "resolvedNamespaces" | "namedFiles">>;

/**
 * The shared chunks of the small groups of one module graph: a file-routed app has a group per
 * page, each a few hundred bytes of words, and one chunk per group and locale is more requests,
 * files and `import()`s in the entry than words. The groups below {@link SOLO_BYTES} that only
 * lazy pages use share chunks of at most {@link BUCKET_BYTES} of source, packed in the order of
 * their entry points; those only entries use (words loaded when the app starts) are packed among
 * themselves. A group an entry and a page both use is loaded with the entry, so it is never
 * packed with a page's own words. Only the namespaces whose words are chunks count (words files
 * are not), so a chunk's name is the hash of the groups it holds: it changes when they do.
 * The same groups share in every locale.
 *
 * @returns The chunk hash of each shared group, by its entry points (joined).
 */
function sharedGroups(
  index: GroupingIndex,
  pointsOf: (define: string) => readonly string[],
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): ReadonlyMap<string, string> {
  const bytes = bytesByKey(index, pointsOf, getModuleInfo);
  const kinds = new Map<"startup" | "lazy", [key: string, bytes: number][]>();
  for (const [key, size] of bytes) {
    const kind = size < SOLO_BYTES ? kindOf(key, getModuleInfo) : undefined;
    if (kind !== undefined) kinds.set(kind, [...(kinds.get(kind) ?? []), [key, size]]);
  }
  const shared = new Map<string, string>();
  for (const groups of kinds.values()) {
    const sorted = groups.toSorted(([left], [right]) => (left < right ? -1 : Number(left > right)));
    for (const bucket of packed(sorted)) {
      // One group alone keeps the name it has without sharing.
      if (bucket.length < 2) continue;
      const hash = hashOf(bucket.join("\0"), 6);
      for (const key of bucket) shared.set(key, hash);
    }
  }
  return shared;
}

/** The bytes of the words that are chunks, by the entry points of the namespaces that hold them. */
function bytesByKey(
  index: GroupingIndex,
  pointsOf: (define: string) => readonly string[],
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): Map<string, number> {
  const bytes = new Map<string, number>();
  for (const { define, files } of index.resolvedNamespaces?.() ?? []) {
    const size = codeBytes(define, files, getModuleInfo);
    const points = size === undefined ? [] : pointsOf(define);
    if (size === undefined || points.length === 0) continue;
    const key = points.join("\n");
    bytes.set(key, (bytes.get(key) ?? 0) + size);
  }
  return bytes;
}

/** The bytes of a namespace's words that are chunks (its definition imports them); `undefined` if none. */
function codeBytes(
  define: string,
  files: readonly { readonly file: string; readonly bytes: number }[],
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): number | undefined {
  if (getModuleInfo(define) === null) return undefined;
  // The words a definition loads as code are modules it imports; words files are not.
  const chunks = files.filter(({ file }) =>
    [`${file}${WORDS_QUERY}`, file].some((id) =>
      (getModuleInfo(id)?.dynamicImporters ?? []).includes(define),
    ),
  );
  return chunks.length === 0 ? undefined : Math.max(...chunks.map(({ bytes }) => bytes));
}

/** Which chunks a group may share: those only entries use, those only lazy pages use, or none. */
function kindOf(
  key: string,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): "startup" | "lazy" | undefined {
  const infos = key.split("\n").map((point) => getModuleInfo(point));
  if (infos.every((info) => info?.isEntry === true)) return "startup";
  return infos.every((info) => info !== null && !info.isEntry) ? "lazy" : undefined;
}

/** `groups`, in order, in runs of at most {@link BUCKET_BYTES}. */
function packed(groups: readonly (readonly [key: string, bytes: number])[]): string[][] {
  const buckets: string[][] = [];
  let filled = 0;
  for (const [key, size] of groups) {
    if (buckets.length === 0 || filled + size > BUCKET_BYTES) {
      buckets.push([]);
      filled = 0;
    }
    buckets.at(-1)?.push(key);
    filled += size;
  }
  return buckets;
}

/**
 * The chunk group of a catalog module: one chunk per locale for the namespaces used by the same
 * set of entry points (`typedintl-<locale>-<hash>`), so a page's words arrive in one request per
 * locale without configuration; small sets share chunks (see {@link sharedGroups}). `null` for
 * any other module. For one module graph (one output): the entry points of each namespace
 * definition are read once, for all of its locales. The hash is short (6 hex digits): every
 * loader in the entry names its chunk, so each digit costs the entry bytes, and two sets of entry
 * points that share one only share a chunk.
 */
export function createWordsGrouping(
  index: GroupingIndex,
): (id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null) => string | null {
  const pointsOf = new Map<string, readonly string[]>();
  const pointsFor =
    (getModuleInfo: (id: string) => ChunkModuleInfo | null) =>
    (define: string): readonly string[] => {
      let found = pointsOf.get(define);
      if (found === undefined) pointsOf.set(define, (found = entryPointsOf(define, getModuleInfo)));
      return found;
    };
  let shared: ReadonlyMap<string, string> | undefined;
  let startup: ReadonlyMap<string, string> | undefined;
  return (id, getModuleInfo) => {
    if (id.startsWith("\0")) return null;
    const module = index.catalogOf(id);
    if (module === undefined) return null;
    // Reached statically from an entry: it loads with the entry, so it is packed only with the
    // other words the entry loads (a lazy chunk holding it would be imported by the entry too).
    if (reachesEntry(id, getModuleInfo)) {
      startup ??= startupGroups(index, getModuleInfo);
      const key = `${module.locale}\0${module.id}`;
      return `typedintl-${module.locale}-${startup.get(key) ?? hashOf(key, 6)}`;
    }
    const defines = (getModuleInfo(id)?.dynamicImporters ?? []).filter((importer) =>
      importer.startsWith(DEFINE_PREFIX),
    );
    const read = pointsFor(getModuleInfo);
    const points = [...new Set(defines.flatMap((define) => read(define)))].toSorted();
    if (points.length === 0) return null;
    shared ??= sharedGroups(index, read, getModuleInfo);
    const key = points.join("\n");
    return `typedintl-${module.locale}-${shared.get(key) ?? hashOf(key, 6)}`;
  };
}

/**
 * A words grouping for a build whose app chunks its own modules (a `manualChunks` function, its
 * own `codeSplitting` groups): only the words nothing imports statically, which a definition
 * loads with `import()`. Words the entry imports (or another catalog, or a bundled namespace)
 * load with their importer, and import the runtime: an app's chunk may hold both the importer
 * and the runtime (a group of everything the entry reaches does), and a chunk of the words alone
 * would then import the chunk that imports it. Left to the app's chunking, they go where their
 * importer goes. A chunk no chunk imports statically is in no import cycle.
 */
export function onlyLoadedWords(
  group: (id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null) => string | null,
): (id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null) => string | null {
  return (id, getModuleInfo) =>
    (getModuleInfo(id)?.importers ?? []).length > 0 ? null : group(id, getModuleInfo);
}

/**
 * A words grouping that also takes the modules only one words chunk imports (Rolldown). A group
 * names the catalog modules alone, and Rolldown leaves a module that nothing else reaches in the
 * chunk of the `import()` that leads to it: the words' own, emptied by the group. That chunk
 * then imports the words back from the group's chunk, which imports the module from it, and the
 * words run before what they import (a catalog that imports a bundled namespace's would read it
 * before it is defined). So such a module goes where its importers go: every one of them, through
 * static imports alone, is in the same words chunk. A module anything else imports stays with
 * the code.
 *
 * Read forward from the words the group names (`catalogs`: every module that may be one), once
 * per module graph and without recursion: a module is taken when the last of its importers is,
 * so the work is one step per import of a taken module, however long the app's import chains
 * are, and none in a build whose words are all files. Modules that import each other are never
 * taken (each waits for the other), whichever is read first.
 */
export function withOwnImports(
  group: (id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null) => string | null,
  catalogs: () => Iterable<string>,
): (id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null) => string | null {
  let own: ReadonlyMap<string, string> | undefined;
  return (id, getModuleInfo) => {
    const name = group(id, getModuleInfo);
    if (name !== null) return name;
    own ??= ownImports(group, catalogs(), getModuleInfo);
    return own.get(id) ?? null;
  };
}

/** The chunk of each module that only the words of one chunk import (see {@link withOwnImports}). */
function ownImports(
  group: (id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null) => string | null,
  catalogs: Iterable<string>,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): ReadonlyMap<string, string> {
  const taken = new Map<string, string>();
  const queue: [id: string, name: string][] = [];
  for (const id of new Set(catalogs)) {
    const name = getModuleInfo(id) === null ? null : group(id, getModuleInfo);
    if (name !== null) queue.push([id, name]);
  }
  const named = new Set(queue.map(([id]) => id));
  /** The importers of a module that are in a words chunk so far, or `false` once two chunks are. */
  const waiting = new Map<string, { name: string; left: number } | false>();
  /** Whether a module may go with its importers: no catalog of a group's, no entry, never loaded. */
  const free = (id: string, info: ChunkModuleInfo | null): info is ChunkModuleInfo =>
    info !== null &&
    !info.isEntry &&
    info.dynamicImporters.length === 0 &&
    group(id, getModuleInfo) === null;
  const reach = (id: string, name: string): void => {
    let state = waiting.get(id);
    if (state === undefined) {
      const info = getModuleInfo(id);
      state = free(id, info) ? { name, left: new Set(info.importers).size } : false;
    } else if (state !== false && state.name !== name) {
      state = false;
    }
    waiting.set(id, state);
    if (state === false || --state.left > 0) return;
    taken.set(id, name);
    queue.push([id, name]);
  };
  for (let at = 0; at < queue.length; at++) {
    const [from, name] = queue[at] ?? ["", ""];
    for (const id of new Set(getModuleInfo(from)?.importedIds ?? [])) {
      if (!named.has(id) && !taken.has(id)) reach(id, name);
    }
  }
  return taken;
}

/**
 * The chunk of the namespace descriptors an entry reaches (each a few hundred bytes: the
 * namespace's id and where its words are), and of the small loaders they call. The entry hoists a namespace beside each `import()`
 * that needs it, so the entry reaches the descriptors of every lazy page, and each is shared with
 * the lazy chunks that read it. Rolldown stops merging modules shared with an entry into the
 * entry as soon as any group matches a module (the words group does, for words that stay code),
 * and then each descriptor becomes a chunk of its own in the entry's static imports: hundreds of
 * requests for a few bytes each. Named, they share one. A descriptor only lazy pages reach stays
 * with its pages.
 */
export const DESCRIPTORS_CHUNK = "typedintl-descriptors";

/**
 * The fewest descriptors an entry reaches for them to share a chunk (the fewest of the whole
 * build, when its entry names words files). Fewer are a few requests the entry's own chunk holds
 * as well, and a small app's entry keeps its descriptors (and its runtime) as it always has.
 */
const MIN_DESCRIPTORS = 24;

/**
 * The chunk of the runtime the descriptors import (`defineNamespace` and what it imports): named
 * with every module of it, so it is a leaf chunk that imports nothing of the app. The chunk of
 * the descriptors imports it, and never the entry that imports the chunk, whether the bundler
 * would have merged the runtime into the entry or not. It holds no words, so an edit to the
 * words does not rename it.
 */
export const DESCRIPTOR_RUNTIME_CHUNK = "typedintl-descriptor-runtime";

/** The modules a descriptor imports to define its namespace: small, and not the runtime. */
const DESCRIPTOR_LOADERS = [FILES_LOADER_ID, WORDS_LOADER_ID, COMPILED_WORDS_LOADER_ID];
const isDescriptorLoader = (id: string): boolean =>
  WORDS_LOADER_RE.test(id) || FILES_LOADER_RE.test(id);
const isDescriptorModule = (id: string): boolean =>
  id.startsWith(DEFINE_PREFIX) || id.startsWith(USE_PREFIX) || isDescriptorLoader(id);

/**
 * The chunk of each namespace descriptor an entry reaches (see {@link DESCRIPTORS_CHUNK}), and of
 * the runtime they import (see {@link DESCRIPTOR_RUNTIME_CHUNK}), for one module graph of a
 * client build, when the entry reaches at least {@link MIN_DESCRIPTORS}; `null` for any other
 * module.
 */
export function createDescriptorsGrouping(
  index: Partial<Pick<GroupingIndex, "resolvedNamespaces" | "catalogOf" | "namedFiles">>,
  client = true,
): (id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null) => string | null {
  let enough: boolean | undefined;
  let runtime: ReadonlySet<string> | undefined;
  return (id, getModuleInfo) => {
    if (!client) return null;
    // An entry that names words files reaches few definitions: the build's count stands in.
    enough ??=
      definedIn(index, getModuleInfo).filter(
        (define) => index.namedFiles?.() === true || reachesEntry(define, getModuleInfo),
      ).length >= MIN_DESCRIPTORS;
    if (!enough) return null;
    runtime ??= runtimeOf(index, getModuleInfo);
    if (id.startsWith(DEFINE_PREFIX) || isDescriptorLoader(id)) {
      // A bundled definition imports its words (and loads its other locales'): with words that
      // import something, which stay with the entry, the chunk would import the entry that
      // imports it. It stays with them.
      return reachesEntry(id, getModuleInfo) && importsOnlyOurs(id, runtime, getModuleInfo)
        ? DESCRIPTORS_CHUNK
        : null;
    }
    if (runtime.has(id)) return DESCRIPTOR_RUNTIME_CHUNK;
    // The words a descriptor imports itself (words that stay code, in an entry's own imports) go
    // with it: left to the entry, the chunk would import them back from the entry that imports it.
    return isOwnWords(id, index, getModuleInfo) ? DESCRIPTORS_CHUNK : null;
  };
}

/** The definitions of the namespaces that are in a build's module graph. */
const definedIn = (
  index: Partial<Pick<GroupingIndex, "resolvedNamespaces">>,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): string[] =>
  (index.resolvedNamespaces?.() ?? [])
    .map(({ define }) => define)
    .filter((define) => getModuleInfo(define) !== null);

/**
 * Whether every module a module imports is a descriptor module, in the runtime, or imports
 * nothing (a words file of its own that {@link isOwnWords} takes along).
 */
function importsOnlyOurs(
  id: string,
  runtime: ReadonlySet<string>,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): boolean {
  const info = getModuleInfo(id);
  // And what it loads: the words of a bundled namespace's other locales, in a browser build.
  return [...(info?.importedIds ?? []), ...(info?.dynamicallyImportedIds ?? [])].every(
    (imported) =>
      isDescriptorModule(imported) ||
      runtime.has(imported) ||
      (getModuleInfo(imported)?.importedIds ?? []).length === 0,
  );
}

/**
 * Whether a module is words a descriptor imports itself, that an entry reaches. Only typedintl's
 * words modules, which import nothing: never a module of the app.
 */
function isOwnWords(
  id: string,
  index: Partial<Pick<GroupingIndex, "catalogOf">>,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): boolean {
  const info = getModuleInfo(id);
  if (!id.includes(WORDS_QUERY) || (info?.importedIds ?? []).length > 0) return false;
  const own = (info?.importers ?? []).some(
    (importer) => isDescriptorModule(importer) || index.catalogOf?.(importer) !== undefined,
  );
  return own && reachesEntry(id, getModuleInfo);
}

/**
 * The modules the descriptors import and what those import, but not through a catalog's words:
 * the runtime, which {@link DESCRIPTOR_RUNTIME_CHUNK} holds.
 */
function runtimeOf(
  index: Partial<Pick<GroupingIndex, "resolvedNamespaces" | "catalogOf">>,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): ReadonlySet<string> {
  const found = new Set<string>();
  // And the definitions the index does not plan from (a bundled namespace's), which import the
  // words loader: with module preload on, each imports Vite's preload helper for the `import()`
  // of its other locales. Left out, the helper would stay with the entry, and the descriptors'
  // chunk would import the entry that imports it.
  const unplanned = DESCRIPTOR_LOADERS.flatMap((loader) =>
    (getModuleInfo(loader)?.importers ?? []).filter((id) => id.startsWith(DEFINE_PREFIX)),
  );
  const queue = [
    ...new Set([...definedIn(index, getModuleInfo), ...DESCRIPTOR_LOADERS, ...unplanned]),
  ];
  const seen = new Set(queue);
  while (queue.length > 0) {
    for (const imported of getModuleInfo(queue.pop() ?? "")?.importedIds ?? []) {
      if (seen.has(imported) || isDescriptorModule(imported)) continue;
      seen.add(imported);
      // A bundled namespace's words are no catalog of the index's: known by their query.
      if (index.catalogOf?.(imported) !== undefined || imported.includes(WORDS_QUERY)) continue;
      found.add(imported);
      queue.push(imported);
    }
  }
  return found;
}

/** Whether a module is in the static-import closure of an entry. */
function reachesEntry(id: string, getModuleInfo: (id: string) => ChunkModuleInfo | null): boolean {
  const seen = new Set([id]);
  const queue = [id];
  while (queue.length > 0) {
    const info = getModuleInfo(queue.pop() ?? "");
    if (info === null) continue;
    if (info.isEntry) return true;
    for (const importer of info.importers) {
      if (seen.has(importer)) continue;
      seen.add(importer);
      queue.push(importer);
    }
  }
  return false;
}

/**
 * The chunks of the words an entry imports statically (an entry's own import of a source
 * language's words, with the namespace's loader importing them dynamically too): all of them
 * download at startup, so those of a language are packed together, in order, up to
 * {@link BUCKET_BYTES}. Named by the namespaces a chunk holds.
 *
 * @returns The chunk hash of each, by its language and namespace.
 */
function startupGroups(
  index: GroupingIndex,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): ReadonlyMap<string, string> {
  const byLocale = new Map<string, [key: string, bytes: number][]>();
  for (const { id, files } of index.resolvedNamespaces?.() ?? []) {
    for (const { file, locale, bytes } of files) {
      if (![`${file}${WORDS_QUERY}`, file].some((each) => reachesEntry(each, getModuleInfo))) {
        continue;
      }
      byLocale.set(locale, [...(byLocale.get(locale) ?? []), [`${locale}\0${id}`, bytes]]);
    }
  }
  const named = new Map<string, string>();
  for (const groups of byLocale.values()) {
    const sorted = groups.toSorted(([left], [right]) => (left < right ? -1 : Number(left > right)));
    for (const bucket of packed(sorted)) {
      if (bucket.length < 2) continue;
      const hash = hashOf(bucket.join("\0"), 6);
      for (const key of bucket) named.set(key, hash);
    }
  }
  return named;
}

/**
 * The chunk of the modules the catalog modules import (`defineMessages`, `trustedCatalog`: the
 * runtime), with `manualChunks`. Rollup moves a named module's unclaimed static imports into its
 * chunk, so unnamed they would land in the first words chunk, and every page (the entry included)
 * would load that chunk, and through it every locale's, to get the runtime.
 */
const RUNTIME_CHUNK = "typedintl-runtime";

type ManualChunks = (
  id: string,
  meta: { getModuleInfo: (id: string) => ChunkModuleInfo | null },
) => string | null | undefined | void;

/** Whether a module's static imports lead to a catalog module (or it is one). */
function reachesCatalog(
  id: string,
  index: Pick<GroupingIndex, "catalogOf">,
  getModuleInfo: (id: string) => ChunkModuleInfo | null,
): boolean {
  const seen = new Set([id]);
  const queue = [id];
  while (queue.length > 0) {
    const next = queue.pop() ?? "";
    if (index.catalogOf(next) !== undefined) return true;
    for (const imported of getModuleInfo(next)?.importedIds ?? []) {
      if (seen.has(imported)) continue;
      seen.add(imported);
      queue.push(imported);
    }
  }
  return false;
}

/** A Rolldown `codeSplitting` group. */
type CodeSplittingGroup = NonNullable<
  Exclude<Rolldown.OutputOptions["codeSplitting"], boolean | undefined>["groups"]
>[number];

/**
 * The chunks of the descriptors and of the runtime, and the runtime of the words (Rollup), that a
 * static import leads back to (an entry that imports them, imported in turn by them): one runs before what it imports, and an app
 * crashes at startup. The groups name only modules that import nothing of the app, so none is
 * expected; this is the net under that.
 */
export function descriptorCycles(
  bundle: Readonly<
    Record<
      string,
      { type: string; name?: string | undefined; imports?: readonly string[] | undefined }
    >
  >,
): string[] {
  const problems: string[] = [];
  for (const [file, chunk] of Object.entries(bundle)) {
    const ours =
      chunk.name === DESCRIPTORS_CHUNK ||
      chunk.name === DESCRIPTOR_RUNTIME_CHUNK ||
      chunk.name === RUNTIME_CHUNK;
    if (chunk.type !== "chunk" || !ours) continue;
    const seen = new Set<string>();
    const queue = [...(chunk.imports ?? [])];
    while (queue.length > 0) {
      const next = queue.pop() ?? "";
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...(bundle[next]?.imports ?? []));
    }
    if (seen.has(file)) {
      problems.push(
        `[typedintl] the chunk ${file} is imported by a chunk it imports: a static import cycle that ` +
          "runs one before the other, so the app would fail at startup. Set " +
          "output.codeSplitting to false (Vite 8) or output.manualChunks to an object (Vite 6 and " +
          "7) to turn off typedintl's chunk groups for this build, and report it.",
      );
    }
  }
  return problems;
}

/** The Rolldown groups of the words and of the descriptors (see {@link groupingPlugin}). */
function typedintlGroups(
  group: ReturnType<typeof createWordsGrouping>,
  descriptors: ReturnType<typeof createDescriptorsGrouping>,
  catalogs: () => Iterable<string>,
): CodeSplittingGroup[] {
  const words = withOwnImports(group, catalogs);
  return [
    {
      debugName: "typedintl descriptors",
      // With the words loaders they import, or the chunk would import them back from the entry
      // that imports the chunk, and run before it; not with the runtime those import: a chunk of
      // its own, which an edit to the words never changes.
      includeDependenciesRecursively: false,
      name: (id, context) => {
        const name = descriptors(id, (module) => context.getModuleInfo(module));
        return name === DESCRIPTORS_CHUNK ? name : null;
      },
      priority: Number.MAX_SAFE_INTEGER,
    },
    {
      debugName: "typedintl descriptor runtime",
      // Every module of it is named: nothing of the app follows it in, so it imports nothing back.
      includeDependenciesRecursively: false,
      name: (id, context) => {
        const name = descriptors(id, (module) => context.getModuleInfo(module));
        return name === DESCRIPTOR_RUNTIME_CHUNK ? name : null;
      },
      priority: Number.MAX_SAFE_INTEGER,
    },
    {
      debugName: "typedintl words",
      // The catalog modules, and what they alone import: what else they import (typedintl) stays
      // with the code.
      includeDependenciesRecursively: false,
      name: (id, context) => words(id, (module) => context.getModuleInfo(module)),
      priority: Number.MAX_SAFE_INTEGER,
    },
  ];
}

/** Rolldown's chunking options: `output.codeSplitting`, and the older `output.advancedChunks`. */
type ChunksOption = Exclude<Rolldown.OutputOptions["codeSplitting"], boolean | undefined>;

const isChunksOption = (value: unknown): value is ChunksOption =>
  typeof value === "object" && value !== null;

/**
 * The output options of a Rolldown build with typedintl's groups ahead of the app's own; `null`
 * for a build with code splitting off. Beside an app's own groups, only the words that are
 * loaded are grouped (see {@link onlyLoadedWords}).
 */
function rolldownOutput(
  options: Rolldown.OutputOptions,
  every: ReturnType<typeof createWordsGrouping>,
  descriptors: ReturnType<typeof createDescriptorsGrouping>,
  catalogs: () => Iterable<string>,
): Rolldown.OutputOptions | null {
  const current = options.codeSplitting;
  if (current === false) return null;
  // Rolldown reads the older `advancedChunks` only while `codeSplitting` is no object, and this
  // sets one: an app's `advancedChunks` is carried into it, or its groups would be dropped. Each
  // group keeps its priority, and its place after typedintl's.
  const legacy: unknown = Reflect.get(options, "advancedChunks");
  const carried = typeof current !== "object" && isChunksOption(legacy) ? legacy : undefined;
  const own = typeof current === "object" ? current : (carried ?? {});
  const groups = own.groups ?? [];
  const group = groups.length > 0 ? onlyLoadedWords(every) : every;
  const rest = { ...options };
  // Carried, the older option is left out: Rolldown would warn that it ignores it.
  if (carried !== undefined) Reflect.deleteProperty(rest, "advancedChunks");
  return {
    ...rest,
    codeSplitting: {
      ...own,
      groups: [...typedintlGroups(group, descriptors, catalogs), ...groups],
    },
  };
}

/**
 * The bundler's warning that a module is imported both ways: the module, what imports it
 * dynamically and what imports it statically, each as the bundler shows it. Rolldown shows a
 * path from the working directory after the warning's code (`[INEFFECTIVE_DYNAMIC_IMPORT] `,
 * coloured by Vite 8.3); Vite 6 and 7 show the whole id after `[plugin vite:reporter] \n(!) `.
 * A path may hold spaces, so the module is all that follows those prefixes.
 */
const INEFFECTIVE_IMPORT_RE =
  /^\s*(?:(?:\[[^\]\n]*\]|\(!\)|Warning:)\s*)*(?<module>.+?) is dynamically imported by (?<by>.+?) but also statically imported by (?<from>.+?), dynamic import will not move/u;
// oxlint-disable-next-line no-control-regex -- The colours a logger wraps a warning's code in.
const ANSI_RE = /\u001B\[[\d;]*m/gu;
/** A definition or use module of a namespace, as a warning shows its id. */
const OWN_MODULE_RE = /typedintl-(?:def|ns):/u;

/**
 * Whether a warning of the bundler's is about typedintl's own imports alone, which the app can
 * do nothing about: a module is loaded with `import()` and also imported statically, where
 *
 * - every `import()` of it is a namespace definition's (it loads its words that way), and
 * - the static imports are by design: the module is words of a namespace's main language, which
 *   an entry may read itself and an app's own chunking then keeps with their importer (see
 *   {@link onlyLoadedWords}), or every static importer is typedintl's too (a definition of a
 *   bundled namespace, or another catalog that imports this one).
 *
 * Code of the app that imports another language's words statically keeps its warning: those
 * words then load with that code, in every language.
 *
 * @param message - The warning.
 * @param catalogOf - What a shown path is, when it is a catalog module of the config.
 * @returns Whether to drop the warning.
 */
export function ownImportWarning(
  message: string,
  catalogOf: (shown: string) => { readonly main: boolean } | undefined,
): boolean {
  const found = INEFFECTIVE_IMPORT_RE.exec(message.replaceAll(ANSI_RE, ""))?.groups;
  if (found === undefined) return false;
  const { module = "", by = "", from = "" } = found;
  if (!by.split(", ").every((importer) => OWN_MODULE_RE.test(importer))) return false;
  if (catalogOf(module)?.main === true) return true;
  return from
    .split(", ")
    .every((importer) => OWN_MODULE_RE.test(importer) || catalogOf(importer) !== undefined);
}

/**
 * Puts each catalog module in its words chunk (see {@link createWordsGrouping}), in builds: a
 * Rolldown `codeSplitting` group (Vite 8), else `manualChunks` (Rollup, Vite 6 and 7). An app's
 * own function `manualChunks` still decides every other module; ours wins for the namespace
 * catalog modules it has a group for, even when theirs names them. An object `manualChunks`
 * (Rollup) is left alone, without words grouping: each words module is then its own chunk.
 */
export function groupingPlugin(index: NamespaceIndex): Plugin {
  /** A library build keeps its entries' exports exactly: no group may move modules around it. */
  let strict = false;
  /** An object `manualChunks` leaves the words that stay code ungrouped: said when there are some. */
  let ungrouped = false;
  let root = process.cwd();
  return {
    name: "typedintl:group-words",
    apply: "build",

    configResolved(config) {
      ({ root } = config);
    },

    options(options) {
      strict = Reflect.get(options, "preserveEntrySignatures") === "strict";
      return null;
    },

    async buildStart() {
      await index.load();
    },

    outputOptions(options) {
      if (strict) return null;
      const rolldown = this.meta.rolldownVersion !== undefined;
      // One per output: its memo is of this build's module graph.
      const every = createWordsGrouping(index);
      // A server's code is not fetched: no startup to keep few requests in.
      const descriptors = createDescriptorsGrouping(
        index,
        this.environment?.config.consumer === "client",
      );
      const theirs: unknown = Reflect.get(options, "manualChunks");
      if (theirs !== undefined || !rolldown) {
        if (theirs !== undefined && typeof theirs !== "function") {
          ungrouped = true;
          return null;
        }
        const user = theirs;
        // Beside an app's own chunks, only the words that are loaded (see onlyLoadedWords).
        const group = typeof user === "function" ? onlyLoadedWords(every) : every;
        const manualChunks: ManualChunks = (id, meta) => {
          const ours = group(id, meta.getModuleInfo);
          if (typeof ours === "string") return ours;
          if (typeof user === "function") {
            const theirChunk: unknown = Reflect.apply(user, undefined, [id, meta]);
            if (typeof theirChunk === "string") return theirChunk;
          }
          // Named, what the words import cannot follow them into their chunks (see RUNTIME_CHUNK).
          // Not what leads back to a catalog (a bundled namespace's definition, which imports its
          // words): the chunk would import the words' chunk, and that one this chunk.
          const importers = meta.getModuleInfo(id)?.importers ?? [];
          return importers.some((importer) => index.catalogOf(importer) !== undefined) &&
            !reachesCatalog(id, index, meta.getModuleInfo)
            ? RUNTIME_CHUNK
            : undefined;
        };
        // Rollup's option (Vite 6 and 7), and an app's own on Rolldown, where it is deprecated.
        return { ...options, ["manualChunks" as string]: manualChunks };
      }
      // Every module that may be words in a chunk: each catalog file, as itself and as words.
      const catalogs = (): string[] =>
        index
          .resolvedNamespaces()
          .flatMap(({ files }) => files.flatMap(({ file }) => [`${file}${WORDS_QUERY}`, file]));
      return rolldownOutput(options, every, descriptors, catalogs);
    },

    // Words an app's own chunking holds with their importer (see onlyLoadedWords) are in the
    // chunk of the definition that loads them, and the bundler says of each that the `import()`
    // moves nothing. True, and by design: the definition's import is typedintl's, not the app's.
    onLog(_level, log) {
      // A path is shown from the working directory (Rolldown, Vite's reporter) or the root.
      return ownImportWarning(
        log.message,
        (shown) =>
          index.catalogFile(path.resolve(shown)) ?? index.catalogFile(path.resolve(root, shown)),
      )
        ? false
        : null;
    },

    // Rolldown: grouped words chunks get their own copy of its runtime (see vite-runtime.ts).
    generateBundle(_options, bundle) {
      if (!strict && this.meta.rolldownVersion !== undefined) inlineRuntimeIntoWords(bundle);
      for (const cycle of descriptorCycles(bundle)) this.error(cycle);
      // In an app build only the words that are more than plain data are chunks (the others are
      // words files, see vite-word-files.ts).
      const code = Object.values(bundle).some(
        (file) =>
          file.type === "chunk" &&
          file.moduleIds.some((id) => !id.startsWith("\0") && index.catalogOf(id) !== undefined),
      );
      if (ungrouped && code) {
        this.warn(
          "[typedintl] output.manualChunks is an object: the words that stay code are each in " +
            "a chunk of their own (use a function to keep them grouped by page).",
        );
      }
    },
  };
}

/**
 * Under Vitest, the files of every locale of each namespace a module imports are its dependencies
 * (`addWatchFile`): a namespace module resolves to a module built in memory, which Vitest's module
 * graph walk does not enter, so `vitest related <locale file>` and its watch mode would not find
 * the tests that use those words. Not while serving an app: the dev server updates a namespace in
 * place on an edit, which an importer's dependency on the file would turn into its own update.
 */
export function relatedPlugin(index: NamespaceIndex): Plugin {
  let testing = false;
  return {
    name: "typedintl:related",
    enforce: "post",
    apply: "serve",

    configResolved(config) {
      testing = config.mode === "test";
    },

    transform: {
      filter: { id: { exclude: [NODE_MODULES_RE, /^\0/u] } },
      async handler(code, id) {
        if (!testing) return null;
        const names = await index.candidateNames();
        if (names.size === 0) return null;
        const { module, errors } = parseSync(`${cleanModuleId(id)}.js`, code, { lang: "js" });
        if (errors.length > 0) return null;
        const specifiers = new Set(module.staticImports.map((entry) => entry.moduleRequest.value));
        for (const statement of module.staticExports) {
          for (const entry of statement.entries) {
            if (entry.moduleRequest !== null) specifiers.add(entry.moduleRequest.value);
          }
        }
        const indexed = await index.load();
        for (const specifier of specifiers) {
          if (!names.has(specifierTail(specifier))) continue;
          // oxlint-disable-next-line no-await-in-loop -- Few imports name a namespace.
          const resolved = await this.resolve(specifier, id);
          const used = resolved === null ? undefined : fileOfUseModule(resolved.id);
          if (used === undefined) continue;
          // oxlint-disable-next-line no-await-in-loop -- As above.
          const found = await index.moduleAt(used);
          const files = found === undefined ? undefined : indexed.byId.get(found.id);
          // The default locale's file is the namespace module itself: marked, it resolves to the
          // file (see namespacesPlugin), not to the namespace.
          for (const file of files?.locales.values() ?? [])
            this.addWatchFile(`${file}${WATCH_QUERY}`);
        }
        return null;
      },
    },
  };
}
