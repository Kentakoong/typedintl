import type { NamespaceChunks } from "@typedintl/core/namespace";

export type { NamespaceChunks } from "@typedintl/core/namespace";

/** The specifier the server build resolves to the client build's namespace chunks. */
export const CHUNKS_SPECIFIER = "@typedintl/core/namespace/chunks";

/** Where a namespace's words files are: `<stem>.json`, the `*` of `stem` being each of `locales`. */
export interface WordsEntry {
  /** The files' path in the client build's output folder, with `*` for the locale and without `.json`. */
  readonly stem: string;
  readonly locales: readonly string[];
}

/**
 * What a client build hands a server build: the chunk map, for the preload hints, and where each
 * namespace's words files are, for a server that reads them (`serverWords: "client"`). Kept out
 * of the client's output folder (in Vite's cache folder), so a deploy of that folder serves none.
 */
export interface ClientBuild {
  readonly chunks: NamespaceChunks;
  readonly words: Readonly<Record<string, WordsEntry>>;
}

/** What the collector reads of a bundle's output chunk. */
export interface BuiltChunk {
  readonly fileName: string;
  readonly isEntry: boolean;
  /** File names of the chunks it imports statically. */
  readonly imports: readonly string[];
  /** File names of the chunks it imports with `import()`. */
  readonly dynamicImports: readonly string[];
  /** Ids of the modules it holds. */
  readonly moduleIds: readonly string[];
}

/** A catalog module of a namespace: its locale and the namespace's id. */
export interface NamespaceModule {
  readonly locale: string;
  readonly id: string;
}

/** Options for {@link collectNamespaceChunks}. */
export interface CollectOptions {
  /** The client build's public base path. */
  readonly base: string;
  /** The namespace module at a module id (a catalog module), if it is one. */
  readonly catalogOf: (moduleId: string) => NamespaceModule | undefined;
  /** The id of the namespace a module id uses (the module an import of a catalog resolves to). */
  readonly usedBy: (moduleId: string) => string | undefined;
  /**
   * What the bundler knows of a module: the modules that import it, and those it imports with
   * `import()`. With it, a namespace counts as used where the modules that import it are (the
   * bundler may put the module an import of it resolves to in a chunk they share), and the
   * entry's own namespaces are told from the ones it reads for a page (see codeNamespaces).
   */
  readonly moduleInfo?: ((moduleId: string) => ModuleLinks | null) | undefined;
  /** The namespaces whose words are files of the build, not modules of a chunk. */
  readonly words?: Readonly<Record<string, WordsEntry>> | undefined;
  /**
   * The namespace module at a module id that holds a bundled namespace's words, if it is one.
   * Where the entry holds the namespace (its main language), the chunks of its other locales
   * are what the app loads in that locale as it starts.
   */
  readonly bundledIn?: ((moduleId: string) => NamespaceModule | undefined) | undefined;
}

/** What {@link CollectOptions.moduleInfo} gives of a module. */
export interface ModuleLinks {
  readonly importers: readonly string[];
  readonly dynamicallyImportedIds: readonly string[];
}

const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : Number(left > right);

/**
 * Map each namespace of a client bundle, per locale, to the chunks a browser needs to run its
 * words module: the module's chunk and every chunk that one imports statically, without the
 * chunks an entry loads anyway. Also map each code chunk to the namespaces it and its static
 * imports use, so a page that preloads a route's chunks can hint their words (see
 * {@link codeNamespaces}).
 *
 * The output is deterministic: files, locales, ids and chunks are sorted.
 *
 * @param bundle - The client build's output chunks.
 * @param options - The base path, and which modules are namespace modules.
 * @returns The chunk map.
 */
export function collectNamespaceChunks(
  bundle: readonly BuiltChunk[],
  options: CollectOptions,
): NamespaceChunks {
  const sorted = bundle.toSorted((left, right) => byCodeUnit(left.fileName, right.fileName));
  const closure = closureOf(new Map(sorted.map((chunk) => [chunk.fileName, chunk])));
  const initial = closure(sorted.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
  const { owners, uses, readers, chunkOf } = indexModules(sorted, options);

  const files: string[] = [];
  const indexes = new Map<string, number>();
  const indexOf = (name: string): number => {
    let index = indexes.get(name);
    if (index === undefined) {
      index = files.push(name) - 1;
      indexes.set(name, index);
    }
    return index;
  };
  const inFiles = wordsFilesOf(options.words);
  const locales: Record<string, Record<string, number[]>> = {};
  for (const locale of [...new Set([...owners.keys(), ...inFiles.keys()])].toSorted(byCodeUnit)) {
    const byId = owners.get(locale) ?? new Map<string, Set<string>>();
    const filed = inFiles.get(locale) ?? new Map<string, string>();
    const out: Record<string, number[]> = {};
    for (const id of [...new Set([...byId.keys(), ...filed.keys()])].toSorted(byCodeUnit)) {
      const file = filed.get(id);
      // A namespace the entry holds is listed with no files: known, and nothing to hint.
      out[id] =
        file === undefined
          ? [...closure(byId.get(id) ?? [])]
              .filter((name) => !initial.has(name))
              .map((name) => indexOf(name))
          : [indexOf(file)];
    }
    locales[locale] = out;
  }
  const code = codeNamespaces(sorted, {
    closure,
    uses,
    readers,
    chunkOf,
    initial,
    catalogOf: options.catalogOf,
    dynamicImportsOf: (moduleId) => options.moduleInfo?.(moduleId)?.dynamicallyImportedIds ?? [],
  });
  const eager = eagerChunks(sorted, options.bundledIn, initial, (names) =>
    [...closure(names)].filter((name) => !initial.has(name)).map((name) => indexOf(name)),
  );
  // Nothing to hint at all: the empty map (a server then renders no hints).
  if (files.length === 0) return { base: options.base, files, locales: {} };
  return eager === undefined
    ? { base: options.base, files, locales, code }
    : { base: options.base, files, locales, code, eager };
}

/**
 * Locale → the chunks (as `indexesOf` numbers them) of the words of the bundled namespaces the
 * entry holds, in the locales it does not hold. A bundled namespace only a lazy page imports
 * loads with that page, not as the app starts: it is left out.
 */
function eagerChunks(
  sorted: readonly BuiltChunk[],
  bundledIn: CollectOptions["bundledIn"],
  initial: ReadonlySet<string>,
  indexesOf: (names: readonly string[]) => number[],
): Record<string, number[]> | undefined {
  if (bundledIn === undefined) return undefined;
  const atStart = new Set<string>();
  const held: { readonly module: NamespaceModule; readonly chunk: string }[] = [];
  for (const chunk of sorted) {
    for (const moduleId of chunk.moduleIds) {
      const module = bundledIn(moduleId);
      if (module === undefined) continue;
      if (initial.has(chunk.fileName)) atStart.add(module.id);
      else held.push({ module, chunk: chunk.fileName });
    }
  }
  const byLocale = new Map<string, Set<string>>();
  for (const { module, chunk } of held) {
    if (!atStart.has(module.id)) continue;
    let names = byLocale.get(module.locale);
    if (names === undefined) byLocale.set(module.locale, (names = new Set()));
    names.add(chunk);
  }
  const out: Record<string, number[]> = {};
  for (const locale of [...byLocale.keys()].toSorted(byCodeUnit)) {
    const indexes = indexesOf([...(byLocale.get(locale) ?? [])]);
    if (indexes.length > 0) out[locale] = indexes;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/** Locale → namespace id → its words file. */
function wordsFilesOf(
  words: Readonly<Record<string, WordsEntry>> | undefined,
): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const [id, entry] of Object.entries(words ?? {})) {
    for (const locale of entry.locales) {
      let byId = out.get(locale);
      if (byId === undefined) out.set(locale, (byId = new Map<string, string>()));
      byId.set(id, `${entry.stem.replace("*", locale)}.json`);
    }
  }
  return out;
}

/** A function from some chunks to them and everything they import statically. */
function closureOf(
  chunks: ReadonlyMap<string, BuiltChunk>,
): (roots: Iterable<string>) => Set<string> {
  return (roots) => {
    const out = new Set<string>();
    const visit = (name: string): void => {
      const chunk = chunks.get(name);
      if (chunk === undefined || out.has(name)) return;
      out.add(name);
      for (const imported of chunk.imports) visit(imported);
    };
    for (const root of roots) visit(root);
    return out;
  };
}

/** What {@link indexModules} finds of a bundle's modules. */
interface ModuleIndex {
  /** Locale → namespace id → the chunks holding its catalog module. */
  readonly owners: Map<string, Map<string, Set<string>>>;
  /** Chunk → the ids of the namespaces its modules import. */
  readonly uses: Map<string, Set<string>>;
  /** Namespace id → the modules that import it (without module info: its own module). */
  readonly readers: Map<string, Set<string>>;
  /** Module id → its chunk. */
  readonly chunkOf: Map<string, string>;
}

function indexModules(sorted: readonly BuiltChunk[], options: CollectOptions): ModuleIndex {
  const owners = new Map<string, Map<string, Set<string>>>();
  const uses = new Map<string, Set<string>>();
  const readers = new Map<string, Set<string>>();
  const chunkOf = new Map<string, string>();
  for (const chunk of sorted) {
    for (const moduleId of chunk.moduleIds) chunkOf.set(moduleId, chunk.fileName);
  }
  const read = (reader: string, id: string): void => {
    const name = chunkOf.get(reader);
    if (name === undefined) return;
    let ids = uses.get(name);
    if (ids === undefined) uses.set(name, (ids = new Set()));
    ids.add(id);
    let modules = readers.get(id);
    if (modules === undefined) readers.set(id, (modules = new Set()));
    modules.add(reader);
  };
  for (const chunk of sorted) {
    for (const moduleId of chunk.moduleIds) {
      const used = options.usedBy(moduleId);
      if (used !== undefined) {
        // The modules that import it read it (the module itself, where the bundler said none).
        const importers = options.moduleInfo?.(moduleId)?.importers ?? [];
        for (const reader of importers.length > 0 ? importers : [moduleId]) read(reader, used);
      }
      const module = options.catalogOf(moduleId);
      if (module === undefined) continue;
      let byId = owners.get(module.locale);
      if (byId === undefined) owners.set(module.locale, (byId = new Map<string, Set<string>>()));
      let held = byId.get(module.id);
      if (held === undefined) byId.set(module.id, (held = new Set<string>()));
      held.add(chunk.fileName);
    }
  }
  return { owners, uses, readers, chunkOf };
}

/** A module's id without its query (`route.tsx?tsr-split=component` → `route.tsx`). */
const fileOf = (moduleId: string): string => moduleId.replace(/[?#].*$/su, "");

/**
 * The namespaces of each code chunk, for a page that hints the words of the chunks it preloads.
 *
 * A lazy chunk lists the namespaces it and its static imports use, past the chunks the entry
 * loads (a lazy chunk imports the entry's shared code, which would bring in all of the entry's).
 *
 * A chunk the entry loads lists the entry's own namespaces: those a module of the entry reads
 * other than for a page, such as what the app's root renders. The entry of a file-routed app also
 * holds each route's definition (its loader, its `head()`), which reads the page's namespace: a
 * module that imports a page with `import()`, or that is another part of the same file as a
 * module of the page (TanStack Start's split route files), reads a namespace that page uses for
 * the page, and that page's chunk lists it. Listed by the entry, it would be every page's.
 */
function codeNamespaces(
  sorted: readonly BuiltChunk[],
  context: {
    readonly closure: (roots: Iterable<string>) => Set<string>;
    readonly uses: ReadonlyMap<string, ReadonlySet<string>>;
    readonly readers: ReadonlyMap<string, ReadonlySet<string>>;
    readonly chunkOf: ReadonlyMap<string, string>;
    readonly initial: ReadonlySet<string>;
    readonly catalogOf: CollectOptions["catalogOf"];
    readonly dynamicImportsOf: (moduleId: string) => readonly string[];
  },
): Record<string, string[]> {
  const { closure, uses, readers, chunkOf, initial, catalogOf, dynamicImportsOf } = context;
  const usedFrom = (names: Iterable<string>): Set<string> => {
    const ids = new Set<string>();
    for (const name of names) for (const id of uses.get(name) ?? []) ids.add(id);
    return ids;
  };
  const lazyUses = new Map<string, Set<string>>();
  const usedLazily = (name: string): Set<string> => {
    let ids = lazyUses.get(name);
    if (ids === undefined) {
      ids = usedFrom([...closure([name])].filter((reached) => !initial.has(reached)));
      lazyUses.set(name, ids);
    }
    return ids;
  };
  const isLazy = (moduleId: string): boolean => {
    const name = chunkOf.get(moduleId);
    return name !== undefined && !initial.has(name);
  };
  /** Whether a module of the entry reads `id` for a page (see above). */
  const forPage = (reader: string, id: string, all: ReadonlySet<string>): boolean =>
    dynamicImportsOf(reader).some((target) => {
      const name = chunkOf.get(target);
      return name !== undefined && !initial.has(name) && usedLazily(name).has(id);
    }) || [...all].some((other) => isLazy(other) && fileOf(other) === fileOf(reader));
  const own = new Set<string>();
  for (const [id, all] of readers) {
    for (const reader of all) {
      if (!isLazy(reader) && chunkOf.has(reader) && !forPage(reader, id, all)) own.add(id);
    }
  }
  const code: Record<string, string[]> = {};
  for (const chunk of sorted) {
    if (chunk.moduleIds.every((moduleId) => catalogOf(moduleId) !== undefined)) continue;
    const ids = initial.has(chunk.fileName)
      ? [...usedFrom(closure([chunk.fileName]))].filter((id) => own.has(id))
      : [...usedLazily(chunk.fileName)];
    if (ids.length > 0) code[chunk.fileName] = ids.toSorted(byCodeUnit);
  }
  return code;
}

/** A base every page resolves alike: a root-relative path or a full URL (never `./` or `""`). */
export const ABSOLUTE_BASE_RE = /^(?:\/|[a-z][\d+.a-z-]*:\/\/)/iu;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isIndexList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((index) => typeof index === "number");

/**
 * Whether `value` (the parsed chunk map of a client build) is a chunk map.
 *
 * @param value - Parsed JSON.
 * @returns `true` for a well-formed map.
 */
export function isNamespaceChunks(value: unknown): value is NamespaceChunks {
  if (!isRecord(value)) return false;
  const { base, files, locales, code, eager } = value;
  return (
    (eager === undefined ||
      (isRecord(eager) && Object.values(eager).every((list) => isIndexList(list)))) &&
    (code === undefined ||
      (isRecord(code) &&
        Object.values(code).every(
          (ids) => Array.isArray(ids) && ids.every((id) => typeof id === "string"),
        ))) &&
    typeof base === "string" &&
    Array.isArray(files) &&
    files.every((file) => typeof file === "string") &&
    isRecord(locales) &&
    Object.values(locales).every(
      (modules) => isRecord(modules) && Object.values(modules).every((list) => isIndexList(list)),
    )
  );
}

const isWordsEntry = (value: unknown): value is WordsEntry =>
  isRecord(value) &&
  typeof value["stem"] === "string" &&
  Array.isArray(value["locales"]) &&
  value["locales"].every((locale) => typeof locale === "string");

/**
 * Whether `value` (parsed JSON) is what a client build handed over (see {@link ClientBuild}).
 *
 * @param value - Parsed JSON.
 * @returns `true` for a well-formed hand-over.
 */
export function isClientBuild(value: unknown): value is ClientBuild {
  if (!isRecord(value)) return false;
  const { chunks, words } = value;
  return (
    isNamespaceChunks(chunks) &&
    isRecord(words) &&
    Object.values(words).every((entry) => isWordsEntry(entry))
  );
}
