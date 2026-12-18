import path from "node:path";
import { inferLocaleAndNamespace } from "../catalog/catalog.js";
import { matchCatalogFile } from "../catalog/patterns.js";
import type { BuildSetup } from "../precompile/setup.js";
import { cleanModuleId, isCatalogModule } from "../precompile/transform.js";
import type { CliConfig } from "../project/config.js";
import { compileGlobs, matchesAnyGlob, realPathOf } from "../project/source-provider.js";

/** The specifier the server build resolves to the client build's namespace chunks. */
export const CHUNKS_SPECIFIER = "@typedintl/core/split/chunks";

/**
 * The built chunks of an app's namespace modules, as `@typedintl/core/split` reads them
 * (`NamespaceChunks` there).
 */
export interface NamespaceChunks {
  /** The public base path of the client build. */
  readonly base: string;
  /** Chunk files of the client build, relative to `base`. */
  readonly files: readonly string[];
  /** Locale → dotted namespace → indexes into `files` (`""`: what every namespace needs). */
  readonly locales: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>>;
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

type Setup = Pick<BuildSetup, "config" | "root" | "workspaceRoot">;

/** Locale and dotted namespace of a root-relative catalog file, as `typedintl check` reads it. */
function catalogName(
  file: string,
  config: CliConfig,
): { readonly locale: string; readonly namespace: string } | undefined {
  const { catalogs, catalogPatterns, locales } = config;
  if (Array.isArray(catalogs)) {
    if (catalogPatterns !== undefined) return matchCatalogFile(file, catalogPatterns, locales);
    const found = inferLocaleAndNamespace(file, catalogs, locales);
    return locales === undefined || locales.includes(found.locale) ? found : undefined;
  }
  for (const [locale, value] of Object.entries(catalogs)) {
    const globs = Array.isArray(value) ? value : [value];
    if (!matchesAnyGlob(file, compileGlobs(globs))) continue;
    const { namespace } = inferLocaleAndNamespace(file, globs, [locale]);
    return { locale, namespace: namespace === locale ? "" : namespace };
  }
  return undefined;
}

/**
 * Locale and namespace of module `id` when it is a catalog module of the setup's config.
 *
 * @param id - Module id (absolute path, optionally with a query).
 * @param setup - Config, root and workspace root.
 * @returns The locale and dotted namespace, or `undefined` for any other module.
 */
export function catalogModuleName(
  id: string,
  setup: Setup,
): { readonly locale: string; readonly namespace: string } | undefined {
  if (!isCatalogModule(id, setup.config, setup.root, setup.workspaceRoot)) return undefined;
  const real = realPathOf(cleanModuleId(id));
  return catalogName(path.relative(setup.root, real).replaceAll("\\", "/"), setup.config);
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
): { readonly owners: Owners; readonly localesOf: Map<string, Set<string>> } {
  const owners: Owners = new Map();
  const localesOf = new Map<string, Set<string>>();
  for (const chunk of sorted) {
    for (const id of chunk.moduleIds) {
      const name = catalogModuleName(id, setup);
      if (name === undefined) continue;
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

/**
 * Adds each locale's index chunk under its `""`: a chunk that `import()`s that locale's namespace
 * chunks, all of them, and no other locale's (a page that imports one namespace module itself is
 * not an index).
 */
function addIndexChunks(
  sorted: readonly BuiltChunk[],
  initial: ReadonlySet<string>,
  owners: Owners,
  localesOf: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  for (const chunk of sorted) {
    if (initial.has(chunk.fileName) || localesOf.has(chunk.fileName)) continue;
    const imported = new Set(chunk.dynamicImports.filter((name) => localesOf.has(name)));
    const locales = new Set<string>();
    for (const name of imported)
      for (const locale of localesOf.get(name) ?? []) locales.add(locale);
    const [locale] = locales;
    const byNamespace = locale === undefined ? undefined : owners.get(locale);
    if (locales.size !== 1 || byNamespace === undefined) continue;
    const lazy = [...byNamespace.values()].flatMap((names) =>
      [...names].filter((name) => !initial.has(name)),
    );
    if (lazy.every((name) => imported.has(name))) setAt(byNamespace, "").add(chunk.fileName);
  }
}

/**
 * Map each namespace module of a client bundle to the chunks a browser needs to run it: its own
 * chunk and every chunk that one imports statically, without the chunks an entry loads anyway.
 * A chunk whose `import()`s are exactly one locale's namespace chunks (a `splitCatalog` index) is
 * listed under that locale's `""`, with whole-locale modules: every namespace needs them.
 *
 * The output is deterministic: files, locales and namespaces are sorted.
 *
 * @param bundle - The client build's output chunks.
 * @param setup - Config, root and workspace root (which modules are catalogs, and their names).
 * @param base - The client build's public base path.
 * @returns The chunks by locale and namespace.
 */
export function collectNamespaceChunks(
  bundle: readonly BuiltChunk[],
  setup: Setup,
  base: string,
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

  const { owners, localesOf } = catalogOwners(sorted, setup);
  addIndexChunks(sorted, initial, owners, localesOf);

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
      if (needed.length === 0) continue;
      out[namespace] = needed.map((name) => {
        let index = indexes.get(name);
        if (index === undefined) {
          index = files.push(name) - 1;
          indexes.set(name, index);
        }
        return index;
      });
    }
    if (Object.keys(out).length > 0) locales[locale] = out;
  }
  return { base, files, locales };
}
