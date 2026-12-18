import { isFn, isObj, own } from "@typedintl/shared";
import { type DehydratedNamespaces, isName } from "./hydrate.js";

/**
 * The built chunks of an app's namespace modules: `namespaceChunks` of
 * `@typedintl/core/split/chunks`, once the `typedintl()` Vite plugin filled it in.
 */
export interface NamespaceChunks {
  /** The public base path of the client build, which every file is under (`"/"`). */
  readonly base: string;
  /** Chunk files of the client build, relative to `base`. */
  readonly files: readonly string[];
  /**
   * Locale → dotted namespace of a module → indexes into `files`: the module's chunk and every
   * chunk it imports that the entry does not load anyway. `""` is what every namespace of the
   * locale needs (a whole-locale module, a `splitCatalog` index chunk).
   */
  readonly locales: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>>;
}

/** A `<link rel="modulepreload">` for one chunk: spread it on a `<link>`, or return it as a head link. */
export interface NamespacePreloadLink {
  readonly rel: "modulepreload";
  readonly href: string;
}

/** `a.b` of `a.b.c`; `""` at the top. */
const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf(".")));

/** The file indexes in `value` (a namespace's list of a manifest). */
const indexesOf = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((index): index is number => typeof index === "number") : [];

type FilesByPath = ReadonlyMap<string, readonly number[]>;

/**
 * Per manifest and locale, path → the files of the modules at or below it (built once). Only the
 * manifest's own locales are kept: a locale name from a request adds nothing.
 */
const cache = new WeakMap<NamespaceChunks, Map<string, FilesByPath>>();

function filesBelow(
  chunks: NamespaceChunks,
  locale: string,
  modules: Readonly<Record<string, unknown>>,
): FilesByPath {
  let byLocale = cache.get(chunks);
  if (byLocale === undefined) {
    byLocale = new Map<string, FilesByPath>();
    cache.set(chunks, byLocale);
  }
  let below = byLocale.get(locale);
  if (below === undefined) {
    const built = new Map<string, number[]>();
    for (const [id, value] of Object.entries(modules)) {
      const files = indexesOf(value);
      for (let path = id; ; path = parentOf(path)) {
        const list = built.get(path);
        if (list === undefined) built.set(path, [...files]);
        else list.push(...files);
        if (path === "") break;
      }
    }
    below = built;
    byLocale.set(locale, below);
  }
  return below;
}

/** Manifests already warned about (see {@link warnUnknown}). */
const warned = new WeakSet<NamespaceChunks>();

/** Warns once per manifest, outside production, that it knows `locale` but none of `names`. */
function warnUnknown(
  chunks: NamespaceChunks,
  locale: string,
  names: readonly unknown[],
  modules: Readonly<Record<string, unknown>>,
): void {
  if (typeof process === "undefined" || process.env.NODE_ENV === "production") return;
  if (warned.has(chunks)) return;
  const known = Object.keys(modules).filter((id) => id !== "");
  // Only a whole-locale module: every name is in it, and there is no pattern to have drifted.
  if (known.length === 0) return;
  warned.add(chunks);
  console.warn(
    `[typedintl] No preload hint for the namespaces of "${locale}" (${names.join(", ")}): the ` +
      `built chunks are named ${known.slice(0, 5).join(", ")}. The \`catalogs\` pattern of ` +
      "typedintl.config names them, and has to match the pattern splitNamespaces reads.",
  );
}

/**
 * Adds the files a load of `name` needs, as it reads them: the modules at or below it, and each
 * ancestor's (`""` too). `true` when the manifest names a module of that namespace (`""` aside),
 * with or without files: a module the entry holds is listed with none.
 */
function addNamespace(
  add: (files: unknown) => void,
  below: FilesByPath,
  modules: Readonly<Record<string, unknown>>,
  name: string,
): boolean {
  add(below.get(name));
  let known = below.has(name);
  for (let path = parentOf(name); ; path = parentOf(path)) {
    const files = own(modules, path);
    add(files);
    if (path === "") break;
    if (files !== undefined) known = true;
  }
  return known;
}

/**
 * The `<link rel="modulepreload">` hints for the namespace chunks a page loads, from a chunk map:
 * what `namespacePreloadLinks(namespaces)` of `@typedintl/core/split/chunks` does with the map the
 * `typedintl()` Vite plugin built. Use that one in an app (a browser bundle then ships neither
 * this function nor a map); use this one with a map of your own, or to change the map first (its
 * `base`, for a CDN).
 *
 * Outside production it warns once when the map knows a locale but none of the namespaces asked
 * for it: the `catalogs` pattern of `typedintl.config`, which names the map's namespaces, has
 * drifted from the pattern `splitNamespaces` reads.
 *
 * @param chunks - The chunk map (`namespaceChunks` of `@typedintl/core/split/chunks`).
 * @param namespaces - The request's `createNamespaceSet(i18n)`, or its `dehydrate()` output.
 * @returns One link per chunk, without duplicates.
 * @example
 * ```ts
 * namespacePreloadLinks({ ...namespaceChunks, base: "https://cdn.example/" }, set);
 * ```
 */
export function namespacePreloadLinks(
  chunks: NamespaceChunks,
  namespaces: DehydratedNamespaces | { dehydrate(this: void): DehydratedNamespaces },
): NamespacePreloadLink[] {
  const links: NamespacePreloadLink[] = [];
  if (chunks.files.length === 0) return links;
  const dehydrate: unknown = Reflect.get(namespaces, "dehydrate");
  const state: unknown = isFn(dehydrate) ? dehydrate() : namespaces;
  if (!isObj(state)) return links;
  const seen = new Set<number>();
  const add = (files: unknown): void => {
    for (const index of indexesOf(files)) {
      const file = chunks.files[index];
      if (file === undefined || seen.has(index)) continue;
      seen.add(index);
      links.push({ rel: "modulepreload", href: chunks.base + file });
    }
  };
  for (const [locale, names] of Object.entries(state)) {
    const modules = own(chunks.locales, locale);
    if (!isObj(modules) || !Array.isArray(names)) continue;
    const below = filesBelow(chunks, locale, modules);
    let known = false;
    for (const name of names) {
      if (isName(name) && addNamespace(add, below, modules, name)) known = true;
    }
    if (!known && names.length > 0) warnUnknown(chunks, locale, names, modules);
  }
  return links;
}
