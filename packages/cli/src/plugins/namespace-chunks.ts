import path from "node:path";
import type { NamespaceChunks } from "@typedintl/core/split";
import { inferLocaleAndNamespace } from "../catalog/catalog.js";
import { matchCatalogFile } from "../catalog/patterns.js";
import type { BuildSetup } from "../precompile/setup.js";
import { cleanModuleId, isCatalogModule } from "../precompile/transform.js";
import { compileGlobs, matchesAnyGlob, realPathOf } from "../project/source-provider.js";
import { catalogIndexLocale } from "./catalog-ids.js";

export type { NamespaceChunks } from "@typedintl/core/split";

/** The specifier the server build resolves to the client build's namespace chunks. */
export const CHUNKS_SPECIFIER = "@typedintl/core/split/chunks";

/** Where the client build writes its namespace chunks, inside its output directory. */
export const CHUNKS_FILE = ".vite/typedintl-namespace-chunks.json";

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

type Setup = Pick<BuildSetup, "config" | "root" | "workspaceRoot">;

/** A catalog module's locale and dotted namespace. */
export interface CatalogName {
  readonly locale: string;
  readonly namespace: string;
}

/** A catalog module whose namespace its path does not tell: the locale, and the glob it matched. */
export interface UnnamedCatalog {
  readonly locale: string;
  readonly glob: string;
}

const GLOB_META_RE = /[*?{[]/u;
const EXTENSION_RE = /\.[^./]+$/u;

/**
 * The namespace of `file` under a per-locale `catalogs` glob, as the runtime's default pattern
 * (`{locale}/{namespace}.*`) reads it: the path after the locale's folder. A glob without a
 * wildcard names one whole-locale file (`""`). `undefined` when the path does not tell.
 */
function namespaceUnder(file: string, locale: string, glob: string): string | undefined {
  // One named file is the whole locale, whatever folder it is in (`locales/en/messages.json`).
  if (!GLOB_META_RE.test(glob)) return "";
  const segments = file.split("/");
  const at = segments.lastIndexOf(locale, segments.length - 2);
  if (at === -1) return undefined;
  return segments
    .slice(at + 1)
    .join(".")
    .replace(EXTENSION_RE, "");
}

/**
 * A function that names the catalog modules of a setup: the locale and dotted namespace of a
 * module id, as the config's `catalogs` name them (its globs are compiled once). `undefined` for
 * any other module; an {@link UnnamedCatalog} for a catalog whose namespace the path does not tell.
 *
 * @param setup - Config, root and workspace root.
 * @returns The naming function.
 */
export function createCatalogNamer(
  setup: Setup,
): (id: string) => CatalogName | UnnamedCatalog | undefined {
  const nameOf = createPathNamer(setup.config);
  return (id) => {
    if (!isCatalogModule(id, setup.config, setup.root, setup.workspaceRoot)) return undefined;
    const real = realPathOf(cleanModuleId(id));
    return nameOf(path.relative(setup.root, real).replaceAll("\\", "/"));
  };
}

/**
 * A function that names a catalog file by its root-relative POSIX path, as the config's
 * `catalogs` name it, without checking that the file is a catalog (see {@link createCatalogNamer}).
 *
 * @param config - The loaded config.
 * @returns The naming function.
 */
export function createPathNamer(
  config: Setup["config"],
): (file: string) => CatalogName | UnnamedCatalog | undefined {
  const { catalogs, catalogPatterns, locales } = config;
  const perLocale = Array.isArray(catalogs)
    ? []
    : Object.entries(catalogs).flatMap(([locale, value]) =>
        (Array.isArray(value) ? value : [value]).map((glob) => ({
          locale,
          glob,
          matchers: compileGlobs([glob]),
        })),
      );
  const nameOf = (file: string): CatalogName | UnnamedCatalog | undefined => {
    if (Array.isArray(catalogs)) {
      if (catalogPatterns !== undefined) return matchCatalogFile(file, catalogPatterns, locales);
      const found = inferLocaleAndNamespace(file, catalogs, locales);
      return locales === undefined || locales.includes(found.locale) ? found : undefined;
    }
    for (const { locale, glob, matchers } of perLocale) {
      if (!matchesAnyGlob(file, matchers)) continue;
      const namespace = namespaceUnder(file, locale, glob);
      return namespace === undefined ? { locale, glob } : { locale, namespace };
    }
    return undefined;
  };
  return nameOf;
}

/** `value`'s set at `key`, created when missing. */
function setAt<TKey>(map: Map<TKey, Set<string>>, key: TKey): Set<string> {
  let set = map.get(key);
  if (set === undefined) map.set(key, (set = new Set<string>()));
  return set;
}

const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : Number(left > right);

/** Locale → namespace → the chunks holding its modules. */
type Owners = Map<string, Map<string, Set<string>>>;

/** Which chunks hold each namespace module, and which locales' modules each chunk holds. */
function catalogOwners(
  sorted: readonly BuiltChunk[],
  setup: Setup,
  onWarning: (message: string) => void,
): { readonly owners: Owners; readonly localesOf: Map<string, Set<string>> } {
  const owners: Owners = new Map();
  const localesOf = new Map<string, Set<string>>();
  const nameOf = createCatalogNamer(setup);
  const unnamed = new Set<string>();
  for (const chunk of sorted) {
    for (const id of chunk.moduleIds) {
      const name = nameOf(id);
      if (name === undefined) continue;
      if (!("namespace" in name)) {
        // Guessing would hint the whole locale on every page: no hint is the safe answer.
        if (!unnamed.has(name.glob)) {
          unnamed.add(name.glob);
          onWarning(
            `[typedintl] No preload hints for the "${name.locale}" catalogs of ${name.glob}: ` +
              "their paths do not tell their namespaces. Use a `catalogs` pattern " +
              '("locales/{locale}/{namespace}.json"), or keep them in a folder named after the locale.',
          );
        }
        continue;
      }
      let byNamespace = owners.get(name.locale);
      if (byNamespace === undefined) {
        byNamespace = new Map<string, Set<string>>();
        owners.set(name.locale, byNamespace);
      }
      setAt(byNamespace, name.namespace).add(chunk.fileName);
      setAt(localesOf, chunk.fileName).add(name.locale);
    }
  }
  return { owners, localesOf };
}

/** The one locale of an index chunk (see {@link addIndexChunks}), or `undefined`. */
function indexChunkLocale(
  chunk: BuiltChunk,
  indexes: readonly string[],
  localesOf: ReadonlyMap<string, ReadonlySet<string>>,
): string | undefined {
  const named = new Set(indexes.flatMap((id) => catalogIndexLocale(id) ?? []));
  const locales =
    named.size > 0
      ? named
      : new Set(
          chunk.dynamicImports.flatMap((name) => {
            const held = localesOf.get(name);
            return held?.size === 1 ? [...held] : [];
          }),
        );
  const [locale] = locales;
  return locales.size === 1 ? locale : undefined;
}

/**
 * Adds each locale's index chunk under its `""`: a chunk that holds an index module (one that
 * calls `splitCatalog`). The locale is the one a generated index's id names; for an index of the
 * app's own, the one locale of the namespace chunks it imports (chunks that hold several
 * locales, such as a group shared across locales, tell none).
 */
function addIndexChunks(
  sorted: readonly BuiltChunk[],
  indexModules: ReadonlySet<string>,
  owners: Owners,
  localesOf: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  for (const chunk of sorted) {
    const indexes = chunk.moduleIds.filter((id) => indexModules.has(id));
    if (indexes.length === 0) continue;
    const locale = indexChunkLocale(chunk, indexes, localesOf);
    if (locale === undefined) continue;
    let byNamespace = owners.get(locale);
    if (byNamespace === undefined) {
      byNamespace = new Map<string, Set<string>>();
      owners.set(locale, byNamespace);
    }
    setAt(byNamespace, "").add(chunk.fileName);
  }
}

/** Options for {@link collectNamespaceChunks}. */
export interface CollectOptions {
  /** The client build's public base path. */
  readonly base: string;
  /** Ids of the modules that call `splitCatalog` (a locale's namespace index). */
  readonly indexModules?: ReadonlySet<string> | undefined;
  /** Hears each problem once (catalogs whose namespaces their paths do not tell). */
  readonly onWarning?: ((message: string) => void) | undefined;
}

/**
 * Map each namespace module of a client bundle to the chunks a browser needs to run it: its own
 * chunk and every chunk that one imports statically, without the chunks an entry loads anyway.
 * The chunk of a locale's index module (`indexModules`) is listed under that locale's `""`, with
 * whole-locale modules: every namespace needs them.
 *
 * The output is deterministic: files, locales and namespaces are sorted.
 *
 * @param bundle - The client build's output chunks.
 * @param setup - Config, root and workspace root (which modules are catalogs, and their names).
 * @param options - The base path, the index modules, and where warnings go.
 * @returns The chunks by locale and namespace.
 */
export function collectNamespaceChunks(
  bundle: readonly BuiltChunk[],
  setup: Setup,
  options: CollectOptions,
): NamespaceChunks {
  const sorted = bundle.toSorted((left, right) => byCodeUnit(left.fileName, right.fileName));
  const chunks = new Map(sorted.map((chunk) => [chunk.fileName, chunk]));
  /** `roots` and everything they import statically, each before its imports. */
  const closure = (roots: Iterable<string>): Set<string> => {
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
  const initial = closure(sorted.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
  const { owners, localesOf } = catalogOwners(sorted, setup, options.onWarning ?? (() => {}));
  addIndexChunks(sorted, options.indexModules ?? new Set(), owners, localesOf);

  const files: string[] = [];
  const indexes = new Map<string, number>();
  const locales: Record<string, Record<string, number[]>> = {};
  for (const locale of [...owners.keys()].toSorted(byCodeUnit)) {
    const byNamespace: ReadonlyMap<string, Set<string>> = owners.get(locale) ?? new Map();
    const out: Record<string, number[]> = {};
    for (const namespace of [...byNamespace.keys()].toSorted(byCodeUnit)) {
      const needed = [...closure(byNamespace.get(namespace) ?? [])].filter(
        (name) => !initial.has(name),
      );
      // A namespace the entry holds is listed with no files: known, and nothing to hint.
      out[namespace] = needed.map((name) => {
        let index = indexes.get(name);
        if (index === undefined) {
          index = files.push(name) - 1;
          indexes.set(name, index);
        }
        return index;
      });
    }
    locales[locale] = out;
  }
  // Nothing to hint at all: the empty map (a server then renders no hints, and warns of none).
  return files.length === 0
    ? { base: options.base, files, locales: {} }
    : { base: options.base, files, locales };
}

/** A base every page resolves alike: a root-relative path or a full URL (never `./` or `""`). */
export const ABSOLUTE_BASE_RE = /^(?:\/|[a-z][\d+.a-z-]*:\/\/)/iu;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isIndexList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((index) => typeof index === "number");

/**
 * Whether `value` (the parsed {@link CHUNKS_FILE} of a client build) is a chunk map with an
 * absolute `base` (a relative one, from a file written by hand, would give wrong URLs).
 *
 * @param value - Parsed JSON.
 * @returns `true` for a well-formed map.
 */
export function isNamespaceChunks(value: unknown): value is NamespaceChunks {
  if (!isRecord(value)) return false;
  const { base, files, locales } = value;
  return (
    typeof base === "string" &&
    ABSOLUTE_BASE_RE.test(base) &&
    Array.isArray(files) &&
    files.every((file) => typeof file === "string") &&
    isRecord(locales) &&
    Object.values(locales).every(
      (modules) => isRecord(modules) && Object.values(modules).every((list) => isIndexList(list)),
    )
  );
}
