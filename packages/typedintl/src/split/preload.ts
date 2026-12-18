import { isFn, isObj, own } from "@typedintl/shared";
import type { DehydratedNamespaces } from "./hydrate.js";

/**
 * The built chunks of an app's namespace modules: what `@typedintl/core/split/chunks` exports once
 * the `typedintl()` Vite plugin filled it in.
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

/** Per manifest and locale, path → the files of the modules at or below it (built once). */
const cache = new WeakMap<NamespaceChunks, Map<string, FilesByPath | undefined>>();

function filesBelow(chunks: NamespaceChunks, locale: string): FilesByPath | undefined {
  let byLocale = cache.get(chunks);
  if (byLocale === undefined) {
    byLocale = new Map<string, FilesByPath | undefined>();
    cache.set(chunks, byLocale);
  }
  if (byLocale.has(locale)) return byLocale.get(locale);
  const modules = own(chunks.locales, locale);
  let below: Map<string, number[]> | undefined;
  if (isObj(modules)) {
    below = new Map<string, number[]>();
    for (const [id, value] of Object.entries(modules)) {
      const files = indexesOf(value);
      for (let path = id; ; path = parentOf(path)) {
        const list = below.get(path);
        if (list === undefined) below.set(path, [...files]);
        else list.push(...files);
        if (path === "") break;
      }
    }
  }
  byLocale.set(locale, below);
  return below;
}

/**
 * The `<link rel="modulepreload">` hints for the namespace chunks a page loads, for the server to
 * render in its `<head>`: the browser then requests them with the page, instead of after the
 * entry script ran and asked for them. Pass the request's namespace set once its routes preloaded
 * (it is read with `dehydrate()`), or `dehydrate()` output: the hints name exactly the chunks of
 * those locales and namespaces, with the chunks they import.
 *
 * `chunks` is the default export of `@typedintl/core/split/chunks`, which the `typedintl()` Vite
 * plugin (`@typedintl/cli/vite`) fills in for the server build. Without the plugin, in development
 * and in the browser it is empty and this returns `[]`.
 *
 * @param chunks - `import namespaceChunks from "@typedintl/core/split/chunks"`.
 * @param namespaces - The request's `createNamespaceSet(i18n)`, or its `dehydrate()` output.
 * @returns One link per chunk, without duplicates.
 * @example
 * ```ts
 * // TanStack Start: src/routes/__root.tsx (`head` runs after the route loaders)
 * head: ({ match }) => ({ links: namespacePreloadLinks(namespaceChunks, match.context.namespaces) }),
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
    const below = filesBelow(chunks, locale);
    if (below === undefined || !Array.isArray(names)) continue;
    const modules = own(chunks.locales, locale);
    for (const name of names) {
      if (typeof name !== "string" || name === "") continue;
      // As a load of `name` does: the modules at or below it, and each ancestor's (`""` too).
      add(below.get(name));
      for (let path = name; path !== "";) {
        path = parentOf(path);
        add(isObj(modules) ? own(modules, path) : undefined);
      }
    }
  }
  return links;
}
