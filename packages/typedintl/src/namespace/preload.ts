import { isFn, isObj, own } from "@typedintl/shared";
import { type DehydratedNamespaces, isName } from "./hydrate.js";

/**
 * The built chunks of an app's namespaces: `namespaceChunks` of `@typedintl/core/namespace/chunks`,
 * once the `typedintl()` Vite plugin filled it in from the client build. It lives in the build
 * output (like Vite's manifest), never in source.
 */
export interface NamespaceChunks {
  /**
   * The public base path of the client build, which every file is under (`"/"`). A relative one
   * (`"./"`, `""`: Vite's relative `base`, or an `experimental.renderBuiltUrl` that decides URLs at
   * run time) is the page's: the files are then hinted under the prefix of the page's own `code`
   * chunks (the URLs the framework rendered them at), and not hinted without them.
   */
  readonly base: string;
  /**
   * Chunk files of the client build, relative to `base`; or a file's URL, root-relative or full,
   * where the build named it (`experimental.renderBuiltUrl`).
   */
  readonly files: readonly string[];
  /**
   * Locale → namespace id → indexes into `files`: the chunk holding the namespace's words in that
   * locale, and every chunk it imports that the entry does not load anyway.
   */
  readonly locales: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>>;
  /**
   * Code chunk (relative to `base`) → the ids of the namespaces its modules import, with those of
   * the chunks it imports statically. A page that preloads a route's chunks can hint their words
   * before anything rendered. A chunk the entry loads lists the entry's own namespaces (what the
   * app's root renders), not those a route definition reads for its page, which the page's lists.
   */
  readonly code?: Readonly<Record<string, readonly string[]>> | undefined;
  /**
   * Locale → indexes into `files`: the chunks a browser loads in that locale as the app starts,
   * whatever the page (the words of the bundled namespaces, which a browser build holds in the
   * main language only). Every page of the locale hints them, so they are fetched with the entry.
   */
  readonly eager?: Readonly<Record<string, readonly number[]>> | undefined;
}

/**
 * A preload hint for one file of the client build: spread it on a `<link>`, or return it as a head
 * link. A words file (JSON, which the browser fetches) is `<link rel="preload" as="fetch"
 * crossorigin>`, the form a `fetch()` of the same URL reuses; a chunk is
 * `<link rel="modulepreload">`.
 */
export type NamespacePreloadLink =
  | { readonly rel: "modulepreload"; readonly href: string }
  | {
      readonly rel: "preload";
      readonly as: "fetch";
      readonly crossOrigin: "anonymous";
      readonly href: string;
    };

/** The hint of a file of the client build. */
const linkOf = (href: string): NamespacePreloadLink =>
  href.endsWith(".json")
    ? { rel: "preload", as: "fetch", crossOrigin: "anonymous", href }
    : { rel: "modulepreload", href };

/** Options for {@link namespacePreloadLinks}. */
export interface NamespacePreloadOptions {
  /**
   * Code chunks the page preloads (URLs or paths under `base`, such as a route's chunks): their
   * namespaces are hinted too, in `locale`, so a first request whose render has not recorded
   * them yet (a component still waiting for its words) hints them all the same.
   */
  readonly code?: readonly string[] | undefined;
  /**
   * Ids of the routes the page matched (TanStack's `matches.map((match) => match.routeId)`): their
   * code chunks join `code`, read from the route manifest of the router the request's set was set
   * up with (`setupNamespaceHydration` of `@typedintl/core/providers/tanstack-start`). For a
   * route's `head()`, which has no router: pass the set itself, not its `dehydrate()` output.
   */
  readonly routes?: readonly string[] | undefined;
  /** The page's locale, for the namespaces of `code`. @default each locale of `namespaces` */
  readonly locale?: string | undefined;
}

/**
 * `set[ROUTE_CHUNKS](routeIds)`: the code chunks of the routes, from the router a namespace set was
 * set up with (`Symbol.for`: the same in every bundle copy).
 *
 * @internal
 */
export const ROUTE_CHUNKS = Symbol.for("typedintl.routeChunks");

/** The code chunks of `options`: its `code`, and those of its `routes` by the set's router. */
function codeOf(namespaces: object, options: NamespacePreloadOptions): readonly string[] {
  const { code = [], routes } = options;
  // Set by the router integration (`setupNamespaceHydration`) on the server's set.
  const chunksOf: unknown = routes && Reflect.get(namespaces, ROUTE_CHUNKS);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only that integration sets the slot: it returns hrefs
  return isFn(chunksOf) ? [...code, ...(chunksOf(routes) as readonly string[])] : code;
}

/**
 * `set[PAGE_LOCALE]()`: the locale of the page a namespace set belongs to, from the router
 * integration it was set up with (`setupNamespaceHydration`'s `locale` function).
 *
 * @internal
 */
export const PAGE_LOCALE = Symbol.for("typedintl.pageLocale");

/** `globalThis[LOCALE_STORAGE]`: the request locale's store, set by `runWithLocale` (server). */
const LOCALE_STORAGE = Symbol.for("typedintl.localeStorage");

/**
 * The locale of the page `namespaces` belongs to, where the page names none: what its router
 * integration says, else the request's, on a server inside `runWithLocale` (`localeMiddleware`
 * and the like).
 */
function pageLocale(namespaces: object): unknown {
  const named: unknown = Reflect.get(namespaces, PAGE_LOCALE);
  if (isFn(named)) return named();
  const store: unknown = Reflect.get(globalThis, LOCALE_STORAGE);
  return isObj(store) && isFn(store["getStore"]) ? store["getStore"]() : undefined;
}

const LEADING_SLASH_RE = /^\//u;

/** The file indexes in `value` (a namespace's list of a manifest). */
const indexesOf = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((index): index is number => typeof index === "number") : [];

/** `href` relative to `base` (`/assets/a.js` → `assets/a.js` under `/`). */
function underBase(base: string, href: string): string {
  if (href.startsWith(base)) return href.slice(base.length);
  let pathname: string;
  let basePath: string;
  try {
    pathname = new URL(href, "http://localhost").pathname;
    basePath = new URL(base, "http://localhost").pathname;
  } catch {
    return href;
  }
  return pathname.startsWith(basePath)
    ? pathname.slice(basePath.length)
    : pathname.replace(LEADING_SLASH_RE, "");
}

/** A URL every page resolves alike: root-relative, or with a scheme. */
const ABSOLUTE_RE = /^(?:\/|[a-z][\d+.a-z-]*:)/iu;
const QUERY_RE = /[?#].*$/su;

/**
 * The key in `chunks.code` of a code chunk the page preloads (`href`), and the prefix the page's
 * URL puts before the file (`https://cdn.example/app/` for `https://cdn.example/app/assets/a.js`,
 * which is `assets/a.js`): with a relative `base`, the files are hinted under it.
 */
function codeKeyOf(
  chunks: NamespaceChunks,
  code: Readonly<Record<string, readonly string[]>>,
  href: string,
): { readonly key: string; readonly prefix: string } | undefined {
  if (ABSOLUTE_RE.test(chunks.base)) {
    const key = underBase(chunks.base, href);
    if (Array.isArray(own(code, key))) return { key, prefix: chunks.base };
  }
  // Under no known base (a relative one, or URLs a build hook decided): the longest file name
  // the page's URL ends with.
  const file = href.replace(QUERY_RE, "");
  let at = 0;
  while (at !== -1) {
    const key = file.slice(at);
    if (key !== "" && Array.isArray(own(code, key))) return { key, prefix: file.slice(0, at) };
    const slash = file.indexOf("/", at);
    at = slash === -1 ? -1 : slash + 1;
  }
  return undefined;
}

/**
 * The namespaces of `state` by locale, with those of the `code` chunks in their locale, and the
 * prefix of the first of those chunks' URLs.
 */
function namesByLocale(
  chunks: NamespaceChunks,
  state: Record<string, unknown>,
  options: NamespacePreloadOptions,
  code: readonly string[],
): { readonly byLocale: Map<string, Set<string>>; readonly prefix: string | undefined } {
  let prefix: string | undefined;
  const byLocale = new Map<string, Set<string>>();
  const at = (locale: string): Set<string> => {
    let names = byLocale.get(locale);
    if (names === undefined) {
      names = new Set();
      byLocale.set(locale, names);
    }
    return names;
  };
  for (const [locale, names] of Object.entries(state)) {
    if (!Array.isArray(names)) continue;
    const into = at(locale);
    for (const name of names) if (isName(name)) into.add(name);
  }
  if (code.length === 0 || chunks.code === undefined) return { byLocale, prefix };
  const targets = options.locale === undefined ? [...byLocale.keys()] : [options.locale];
  for (const href of code) {
    const known = codeKeyOf(chunks, chunks.code, href);
    if (known === undefined) continue;
    prefix ??= known.prefix;
    const ids: unknown = own(chunks.code, known.key);
    if (!Array.isArray(ids)) continue;
    for (const locale of targets) {
      const into = at(locale);
      for (const id of ids) if (isName(id)) into.add(id);
    }
  }
  return { byLocale, prefix };
}

/**
 * The `<link>` hints for the words files (and words chunks) a page loads, from a chunk map:
 * what `namespacePreloadLinks(namespaces)` of `@typedintl/core/namespace/chunks` does with the map
 * the `typedintl()` Vite plugin built. Use that one in an app (a browser bundle then ships neither
 * this function nor a map); use this one with a map of your own, or to change the map first (its
 * `base`, for a CDN).
 *
 * @param chunks - The chunk map (`namespaceChunks` of `@typedintl/core/namespace/chunks`).
 * @param namespaces - The request's `createNamespaceSet(i18n)`, or its `dehydrate()` output.
 * @param options - Code chunks the page preloads, whose namespaces to hint as well.
 * @returns One link per chunk, without duplicates.
 * @example
 * ```ts
 * namespacePreloadLinks({ ...namespaceChunks, base: "https://cdn.example/" }, set);
 * ```
 */
export function namespacePreloadLinks(
  chunks: NamespaceChunks,
  namespaces: DehydratedNamespaces | { dehydrate(this: void): DehydratedNamespaces },
  options: NamespacePreloadOptions = {},
): NamespacePreloadLink[] {
  const links: NamespacePreloadLink[] = [];
  if (chunks.files.length === 0) return links;
  // Typed as a set or its state, but a server may pass what it read back from elsewhere.
  if (!isObj(namespaces)) return links;
  const dehydrate: unknown = namespaces["dehydrate"];
  const state: unknown = isFn(dehydrate) ? dehydrate() : namespaces;
  if (!isObj(state)) return links;
  const seen = new Set<number>();
  const { byLocale, prefix } = namesByLocale(chunks, state, options, codeOf(namespaces, options));
  // A relative base: the files are under the page's own chunk URLs, or not hinted (a wrong URL
  // costs a request and hints nothing).
  const relative = !ABSOLUTE_RE.test(chunks.base);
  const hint = (indexes: readonly number[]): void => {
    for (const index of indexes) {
      const file = chunks.files[index];
      if (file === undefined || seen.has(index)) continue;
      let href: string;
      if (ABSOLUTE_RE.test(file)) href = file;
      else if (!relative) href = chunks.base + file;
      else if (prefix === undefined) continue;
      else href = prefix + file;
      seen.add(index);
      links.push(linkOf(href));
    }
  };
  // First, what the app loads in the page's locale before it hydrates: one locale's, the one
  // the browser starts in. The page's `locale`, else what its router integration or the request
  // says, else the only locale the page rendered in. A page that rendered in several and names
  // none hints none of these: a guess would fetch a language the visitor does not read.
  const rendered = [...byLocale.keys()];
  const starts =
    options.locale ?? pageLocale(namespaces) ?? (rendered.length === 1 ? rendered[0] : undefined);
  if (typeof starts === "string") hint(indexesOf(own(chunks.eager ?? {}, starts)));
  for (const [locale, names] of byLocale) {
    const modules = own(chunks.locales, locale);
    if (!isObj(modules)) continue;
    for (const name of names) hint(indexesOf(own(modules, name)));
  }
  return links;
}
