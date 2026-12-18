import { DEFAULT_CACHE_SIZE, isFn, isObj, own } from "@typedintl/shared";
import type { GlobSource } from "../core/define-types.js";
import {
  type CatalogPattern,
  type GlobEntry,
  mergeEntries,
  parseGlob,
  type ResolvedSource,
  resolveEntry,
  type SourceSetup,
} from "../core/glob.js";
import { createChainResolver, createIntlWith } from "../core/intl.js";
import { trustedCatalogs } from "../core/trust.js";
import type {
  CatalogLoader,
  IntlInstance,
  MissingBehavior,
  MissingTranslationEvent,
} from "../core/types.js";
import {
  type DehydratedNamespaces,
  isName,
  type NamespacePreloader,
  type StreamedNamespaces,
} from "./hydrate.js";

export {
  type DehydratedNamespaces,
  hydrateNamespaces,
  type HydrateNamespacesOptions,
  type NamespaceLoadFailure,
  type NamespacePreloader,
  type StreamedNamespaces,
} from "./hydrate.js";
export {
  type NamespaceChunks,
  type NamespacePreloadLink,
  namespacePreloadLinks,
} from "./preload.js";

/** Most namespaces a set records per locale, and other per-instance bounds (as in `hydrate.ts`). */
const MAX_PATHS = 4096;

/** The namespace modules of a split catalog (`Symbol.for`: the same in every bundle copy). */
const SPLIT: unique symbol = Symbol.for("typedintl.split");

type ErasedIntl = IntlInstance<object, string, string>;

/**
 * One locale's catalog split by namespace, from {@link splitCatalog}: each namespace module is its
 * own chunk, loaded when a page renders it.
 */
export interface SplitCatalog {
  readonly kind: "typedintl/split";
  /** The namespace modules (internal). */
  readonly [SPLIT]: unknown;
}

/** Options for {@link splitCatalog} and {@link splitCatalogByNamespace}. */
export interface SplitCatalogFreezeOptions {
  /**
   * Deep-freeze what each namespace module exports once it loads: its catalog objects, and every
   * plain object and array under them. A loaded catalog is shared by every request a server
   * renders and every instance of the app, so a mutation would reach them all; frozen, it throws
   * (ES modules run in strict mode) where it happens. Each module is walked once.
   *
   * @default false
   */
  readonly freeze?: boolean | undefined;
}

/** Options for {@link splitCatalog}. */
export interface SplitCatalogOptions extends SplitCatalogFreezeOptions {
  /** Pattern(s) splitting module paths into locale and namespace (see `glob()`). */
  readonly pattern?: string | readonly CatalogPattern[] | undefined;
  /** The locale to keep. */
  readonly locale?: string | undefined;
}

/** Objects already deep-frozen by a split catalog (a module loads once; walk it once). */
const frozen = new WeakSet<object>();

/**
 * Freezes `value` and every plain object and array under it (class instances stay as they are).
 * A module namespace object (the module itself, or an `export * as name from` re-export) is
 * walked but not frozen: its exports are live bindings, which `Object.freeze` refuses.
 */
function deepFreeze(value: unknown): void {
  if (typeof value !== "object" || value === null || frozen.has(value)) return;
  const proto: unknown = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return;
  frozen.add(value);
  for (const key of Object.keys(value)) deepFreeze(readable(value, key));
  if (Reflect.get(value, Symbol.toStringTag) !== "Module") Object.freeze(value);
}

/**
 * `object[key]`, or `undefined` when reading it throws: an export of a module still in a cyclic
 * import's temporal dead zone, or a getter that throws. What cannot be read is not frozen.
 */
function readable(object: object, key: string): unknown {
  try {
    return Reflect.get(object, key);
  } catch {
    return undefined;
  }
}

/** Deep-freezes what a loaded module exports; the module object itself is not frozen. */
function freezeExports(module: unknown): unknown {
  if (typeof module === "object" && module !== null) {
    for (const key of Object.keys(module)) deepFreeze(readable(module, key));
  }
  return module;
}

/** `entries` whose modules are deep-frozen when they load, when `freeze` is set. */
function freezing(entries: GlobEntry[], freeze: boolean | undefined): GlobEntry[] {
  if (freeze !== true) return entries;
  return entries.map(({ locale, namespace, value }) => ({
    locale,
    namespace,
    value: isFn(value)
      ? () => Promise.resolve(value()).then((module) => freezeExports(module))
      : freezeExports(value),
  }));
}

/**
 * One locale's catalog from a lazy bundler glob of its namespace modules: the split counterpart
 * of `catalogFromGlob` (which takes an eager glob and bundles the whole locale). Export it as the
 * default export of the locale's module and load those with {@link splitNamespaces}: the locale's
 * module is then a small index of dynamic imports, and each namespace is its own chunk.
 *
 * @param modules - `import.meta.glob(...)` result, lazy (without `eager`).
 * @param options - Pattern(s) splitting paths into locale and namespace, and the locale to keep.
 * @returns The split catalog; dotted namespaces nest (`pages/auth/th.ts` → `pages.auth`).
 * @example
 * ```ts
 * // locale-catalogs/th.ts, loaded by `splitNamespaces({ th: () => import("./locale-catalogs/th") })`
 * export default splitCatalog(import.meta.glob("../locales/**\/th.ts"), {
 *   pattern: "locales/{namespace}/{locale}.ts",
 *   locale: "th",
 * });
 * ```
 */
export function splitCatalog(
  modules: Readonly<Record<string, () => Promise<unknown>>>,
  options: SplitCatalogOptions = {},
): SplitCatalog {
  const { locale } = options;
  const entries = parseGlob(modules, options.pattern, locale === undefined ? undefined : [locale]);
  return { kind: "typedintl/split", [SPLIT]: freezing(entries, options.freeze) };
}

/**
 * One locale's catalog from its namespace modules, already named: each `[namespace, load]` pair
 * is one module, `namespace` dotted (`"pages.auth"`, `""` for a module holding the whole locale).
 * Pairs that share a namespace merge in order, later keys winning, as a glob's modules do.
 *
 * What the per-locale indexes of `virtual:typedintl/catalogs` (the `typedintl()` Vite plugin of
 * `@typedintl/cli/vite`) are made of; {@link splitCatalog} takes a bundler glob instead.
 *
 * @param locale - The locale of every module.
 * @param modules - `[namespace, () => import(...)]` pairs.
 * @param options - Whether loaded modules are deep-frozen.
 * @returns The split catalog, for {@link splitNamespaces}.
 * @example
 * ```ts
 * export default splitCatalogByNamespace("th", [
 *   ["auth", () => import("../locales/auth/th.ts")],
 *   ["pages.home", () => import("../locales/pages/home/th.ts")],
 * ]);
 * ```
 */
export function splitCatalogByNamespace(
  locale: string,
  modules: readonly (readonly [namespace: string, load: () => Promise<unknown>])[],
  options: SplitCatalogFreezeOptions = {},
): SplitCatalog {
  const entries = modules.map(([namespace, value]): GlobEntry => ({ locale, namespace, value }));
  return { kind: "typedintl/split", [SPLIT]: freezing(entries, options.freeze) };
}

/** Options for {@link splitNamespaces}. */
export interface SplitNamespacesOptions {
  /**
   * Pattern(s) splitting a glob's module paths into locale and namespace (see `glob()`); unused
   * for a locale map.
   *
   * @default config.catalogs when it is a pattern, else "{locale}/{namespace}.*"
   */
  readonly pattern?: string | readonly CatalogPattern[] | undefined;
  /**
   * Load each namespace in the browser with the fallbacks of its locale (`fallbackLocale`, and
   * `defaultLocale`; BCP 47 parents such as `fr` for `fr-CA` always load with it).
   *
   * By default the browser loads a fallback's namespace only when the page needs it: the server
   * sends the ones it rendered with (`createNamespaceSet()` records the fallback of every namespace
   * whose module lacks keys of the fallback's), and a `t()` that falls through to an unloaded one
   * loads it and renders again. Catalogs checked complete (`satisfies LocaleShape<typeof en>`,
   * `typedintl check`) then never download the fallback. Set `true` for catalogs that are not
   * complete, so a client-side navigation never shows a key while its fallback loads. The server
   * always loads the fallbacks: it renders their text.
   *
   * @default false
   */
  readonly preloadFallbacks?: boolean | undefined;
  /**
   * Called when `useTranslations(namespace)` renders before its namespace loaded, on the server
   * or in the browser: no route preloaded it, so the render suspends while it loads (and the page
   * gets it late). Throw to fail that render instead, for example in development and tests, so a
   * missing route preload shows up where its author looks; the error reaches the error boundary.
   *
   * @default a console warning (once per namespace) in development, nothing in production
   * @example
   * ```ts
   * splitNamespaces(modules, {
   *   onRenderLoad: (locale, namespace) => {
   *     if (import.meta.env.DEV) throw new Error(`Preload "${namespace}" (${locale}) with the route`);
   *   },
   * });
   * ```
   */
  readonly onRenderLoad?: ((locale: string, namespace: string) => void) | undefined;
  /**
   * What `setLocale` loads in the new locale before it switches, so mounted components do not
   * suspend: `"mounted"`, the namespaces that mounted `useTranslations(namespace)` calls read;
   * `"loaded"`, every namespace loaded in the current locale, which grows with every page a
   * session visits. A page the switch navigates to preloads its own namespaces with its route.
   *
   * `"mounted"` loads every loaded namespace too while an unscoped `useTranslations()` is
   * mounted (its keys can be in any of them), or when no React binding reports what is mounted.
   * Choose `"loaded"` when components read namespaces through `intl.t` without a mounted
   * `useTranslations` of them.
   *
   * @default "mounted"
   */
  readonly localeSwitch?: "loaded" | "mounted" | undefined;
}

/** One locale's namespace modules, and which of them hold the keys under a dotted path. */
interface LocaleIndex {
  readonly modules: ReadonlyMap<string, readonly GlobEntry[]>;
  /** Namespace → ordinal of its module (its position in `modules`). */
  readonly ordinals: ReadonlyMap<string, number>;
  /** Proper ancestors only, in catalog order. */
  readonly descendants: ReadonlyMap<string, readonly string[]>;
  /** Path → namespaces of the modules it needs (ancestors, itself, descendants); bounded. */
  readonly covers: Map<string, readonly string[]>;
  /** Each module's position in the catalog: modules merge in this order, later keys winning. */
  readonly order: ReadonlyMap<GlobEntry, number>;
}

const isEntry = (value: unknown): value is GlobEntry =>
  isObj(value) &&
  typeof value["locale"] === "string" &&
  typeof value["namespace"] === "string" &&
  (isFn(value["value"]) || isObj(value["value"]));

/** The namespace modules of a split catalog, or of a module exporting one. */
function splitEntries(value: unknown): readonly GlobEntry[] | undefined {
  for (const candidate of [value, isObj(value) ? own(value, "default") : undefined]) {
    const entries: unknown = isObj(candidate) ? Reflect.get(candidate, SPLIT) : undefined;
    if (Array.isArray(entries) && entries.every((entry) => isEntry(entry))) return entries;
  }
  return undefined;
}

/**
 * Indexes by split catalog and locale, shared by every instance (a split catalog is immutable):
 * a fresh `defineI18n`, e.g. per test or per worker, reuses the index and its path covers.
 */
const sharedIndexes = new WeakMap<readonly GlobEntry[], Map<string, LocaleIndex>>();

function localeIndexOf(entries: readonly GlobEntry[], locale: string): LocaleIndex {
  let byLocale = sharedIndexes.get(entries);
  if (byLocale === undefined)
    sharedIndexes.set(entries, (byLocale = new Map<string, LocaleIndex>()));
  let index = byLocale.get(locale);
  if (index === undefined) {
    index = indexOf(entries.filter((entry) => entry.locale === locale));
    byLocale.set(locale, index);
  }
  return index;
}

function indexOf(entries: readonly GlobEntry[]): LocaleIndex {
  const modules = new Map<string, GlobEntry[]>();
  for (const entry of entries) {
    const list = modules.get(entry.namespace);
    if (list === undefined) modules.set(entry.namespace, [entry]);
    else list.push(entry);
  }
  const ordinals = new Map([...modules.keys()].map((id, at) => [id, at]));
  const descendants = new Map<string, string[]>();
  for (const id of modules.keys()) {
    for (let path = parentOf(id); path; path = parentOf(path)) {
      const list = descendants.get(path);
      if (list === undefined) descendants.set(path, [id]);
      else list.push(id);
    }
  }
  const order = new Map(entries.map((entry, at) => [entry, at]));
  return { modules, ordinals, descendants, covers: new Map(), order };
}

function cover(index: LocaleIndex, path: string): readonly string[] {
  let ids = index.covers.get(path);
  if (ids === undefined) {
    // Walk the ancestors and the relevant subtree only. Overlapping modules merge
    // in their original glob order, regardless of which namespace was requested first.
    const found = [...(index.descendants.get(path) ?? [])];
    for (let at = path; ; at = parentOf(at)) {
      if (index.modules.has(at)) found.push(at);
      if (at === "") break;
    }
    if (found.length > 1)
      found.sort(
        (left, right) => (index.ordinals.get(left) ?? 0) - (index.ordinals.get(right) ?? 0),
      );
    ids = found;
    if (index.covers.size < DEFAULT_CACHE_SIZE) index.covers.set(path, ids);
  }
  return ids;
}

/** The object at dotted `path` of `root` (`undefined` for a message or a missing path). */
function subtree(root: Record<string, unknown>, path: string): Record<string, unknown> | undefined {
  let node: unknown = root;
  for (const segment of path.split(".")) node = isObj(node) ? own(node, segment) : undefined;
  return isObj(node) ? node : undefined;
}

const devWarnings = new Set<string>();
/** Callers check `NODE_ENV` inline, so production bundles drop the messages. */
const warnOnce = (message: string): void => {
  if (!devWarnings.has(message) && devWarnings.size < DEFAULT_CACHE_SIZE) {
    devWarnings.add(message);
    console.warn(message);
  }
};

/** The namespace indexes of a split source's locales: known up front, or loaded with the locale. */
interface Indexes {
  readonly get: (locale: string) => LocaleIndex | undefined;
  readonly load: (locale: string) => Promise<LocaleIndex | undefined>;
  /** `false` for a locale the source does not split (bundled, or not in the source). */
  readonly splits: (locale: string) => boolean;
}

function createIndexes(
  sync: ReadonlyMap<string, LocaleIndex>,
  lazy: ReadonlyMap<string, () => unknown>,
  bundled: string | undefined,
): Indexes {
  const indexes = new Map(sync);
  const pending = new Map<string, Promise<LocaleIndex | undefined>>();
  return {
    get: (locale) => indexes.get(locale),
    splits: (locale) => locale !== bundled && (indexes.has(locale) || lazy.has(locale)),
    load: (locale) => {
      const known = locale === bundled ? undefined : indexes.get(locale);
      const loader = locale === bundled ? undefined : lazy.get(locale);
      if (known !== undefined || loader === undefined) return Promise.resolve(known);
      let request = pending.get(locale);
      if (request === undefined) {
        request = Promise.resolve(loader()).then((module) => {
          const index = localeIndexOf(splitEntries(module) ?? [], locale);
          indexes.set(locale, index);
          return index;
        });
        // A failed index load is retried by the next request.
        request.catch(() => pending.delete(locale));
        pending.set(locale, request);
      }
      return request;
    },
  };
}

/** What the module tracker needs from the instance, once `create` built it. */
interface Instance {
  /** The instance `createIntl` built (not the wrapper: its loads skip the wrapper's hooks). */
  readonly intl: ErasedIntl;
  readonly baseReady: (locale: string) => boolean;
  /** `createIntl`'s fallback chain of a locale (the locale first). */
  readonly chainFor: (locale: string) => readonly string[];
  readonly locales: object;
  /** `locale`'s stored value at dotted `path`. */
  readonly read: (locale: string, path: string) => unknown;
  readonly policy: FallbackPolicy;
}

/** When fallbacks load: with their locale's namespaces, or on demand (see `preloadFallbacks`). */
interface FallbackPolicy {
  /** `false` when `fallback` of `locale`'s chain loads on demand instead of with the locale. */
  readonly loadsWith: (locale: string, fallback: string) => boolean;
  /** `true` when a namespace set records the fallbacks a page needs (the browser defers them). */
  readonly records: boolean;
}

/** `fr` for `fr-CA`: a regional locale is sparse on purpose, so its parents load with it. */
const isParent = (locale: string, candidate: string): boolean => locale.startsWith(`${candidate}-`);

/** Every fallback key must be available for literal lookups, even plural-looking suffixes. */
function holds(trees: readonly unknown[], value: unknown, depth = 0): boolean {
  if (!isObj(value) || depth > 64) return true;
  for (const key of Object.keys(value)) {
    const child = value[key];
    const mine = trees.map((tree) => (isObj(tree) ? own(tree, key) : undefined));
    if (isObj(child)) {
      if (!holds(mine, child, depth + 1)) return false;
    } else if (mine.every((entry) => entry === undefined)) {
      return false;
    }
  }
  return true;
}

/** Which namespace modules have loaded, the `load` that loads them, and the render checks. */
interface Modules {
  readonly load: CatalogLoader;
  /** `true` when every module holding keys under `path` has merged them for `locale`. */
  readonly isComplete: (locale: string, path: string) => boolean;
  /**
   * The namespace module that would hold `key` but has not loaded, and its locale: `locale`, or a
   * fallback that loads on demand. `undefined` when every module that could hold it loaded.
   */
  readonly unloadedNamespace: (
    locale: string,
    key: string,
  ) => readonly [locale: string, namespace: string] | undefined;
  /**
   * The fallbacks of `locale` whose `namespace` the browser needs with it (the locale's modules
   * lack some of their messages), `[]` for none; `undefined` until all of them loaded.
   */
  readonly fallbacksFor: (locale: string, namespace: string) => readonly string[] | undefined;
  /**
   * One mark per module of `locale` by ordinal, set once {@link Modules.fallbacksFor} knows it: `1`
   * when the module needs no fallback (a warm request skips it without a lookup), `2` otherwise.
   */
  readonly fallbackMarks: (locale: string) => Uint8Array | undefined;
  /**
   * `false` for a name no module of split `locale` holds (nothing would load for it); `true`
   * otherwise, and while the locale's index has not loaded.
   */
  readonly known: (locale: string, name: string) => boolean;
  /** `true` once `locale`'s base catalog is in the instance (its index known for a split locale). */
  readonly baseReady: (locale: string) => boolean;
  /** The namespaces loaded for `locale` (carried over by a locale switch). */
  readonly loadedPaths: (locale: string) => readonly string[];
}

/** `a.b` of `a.b.c`; `""` at the top. */
const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf(".")));

/** Adds `value` to the set at `key`, up to `limit` values per set. */
function addTo(sets: Map<string, Set<string>>, key: string, value: string, limit: number): void {
  const set = sets.get(key);
  if (set === undefined) sets.set(key, new Set([value]));
  else if (set.size < limit) set.add(value);
}

/** Fallbacks `createIntl` skips because they hold part of the path (a namespace below it). */
function fallbackLoads(
  linked: Instance | undefined,
  locale: string,
  namespace: string,
  isComplete: (locale: string, path: string) => boolean,
): Promise<void>[] {
  const loads: Promise<void>[] = [];
  if (linked === undefined || namespace === "") return loads;
  for (const fallback of linked.chainFor(locale)) {
    if (
      fallback !== locale &&
      linked.policy.loadsWith(locale, fallback) &&
      Object.hasOwn(linked.locales, fallback) &&
      !isComplete(fallback, namespace)
    ) {
      loads.push(linked.intl.loadNamespace(namespace, fallback));
    }
  }
  return loads;
}

/**
 * The fallbacks of `locale` whose `namespace` holds messages that the locale (and its parents
 * before the fallback) lack there; `undefined` until all of them loaded.
 */
function neededFallbacks(
  linked: Instance | undefined,
  isComplete: (locale: string, path: string) => boolean,
  locale: string,
  namespace: string,
): string[] | undefined {
  if (linked === undefined) return undefined;
  const trees: unknown[] = [];
  const out: string[] = [];
  for (const candidate of linked.chainFor(locale)) {
    if (!isComplete(candidate, namespace)) return undefined;
    const tree = linked.read(candidate, namespace);
    if (candidate !== locale && !isParent(locale, candidate) && !holds(trees, tree)) {
      out.push(candidate);
    }
    trees.push(tree);
  }
  return out;
}

/** What a miss or a namespace set asks of the loaded modules (see {@link Modules}). */
function createLookups(
  indexes: Indexes,
  instance: () => Instance | undefined,
  merged: (locale: string, id: string, path: string) => boolean,
  isComplete: (locale: string, path: string) => boolean,
): Pick<Modules, "unloadedNamespace" | "fallbacksFor" | "fallbackMarks" | "known"> {
  /** The module of `locale` that would hold `key` and has not loaded; `""` when there is none. */
  const unloadedIn = (locale: string, key: string): string => {
    if (!indexes.splits(locale)) return "";
    const index = indexes.get(locale);
    // Before the locale's index loaded, the key's parent stands in (its load finds the module).
    if (index === undefined) return parentOf(key) || "";
    for (let path = key; path.length > 0; path = parentOf(path)) {
      if (index.modules.has(path)) return merged(locale, path, parentOf(key) || path) ? "" : path;
    }
    return "";
  };
  /** Missing keys whose modules have merged, by locale: a page's misses repeat every render. */
  const settled = new Map<string, Set<string>>();
  const unloadedNamespace: Modules["unloadedNamespace"] = (locale, key) => {
    if (settled.get(locale)?.has(key) === true) return undefined;
    const mine = unloadedIn(locale, key);
    if (mine !== "") return [locale, mine];
    // A fallback that loads on demand: the key falls through to it, so it loads now.
    const linked = instance();
    for (const fallback of linked?.chainFor(locale) ?? []) {
      if (fallback === locale || linked?.policy.loadsWith(locale, fallback) !== false) continue;
      const namespace = unloadedIn(fallback, key);
      if (namespace !== "") return [fallback, namespace];
    }
    addTo(settled, locale, key, DEFAULT_CACHE_SIZE);
    return undefined;
  };
  /** {@link Modules.fallbacksFor} once known, by locale and namespace (a cache: bounded). */
  const needs = new Map<string, Map<string, readonly string[]>>();
  const marks = new Map<string, Uint8Array>();
  const fallbackMarks = (locale: string): Uint8Array | undefined => {
    let found = marks.get(locale);
    const ordinals = found === undefined ? indexes.get(locale)?.ordinals : undefined;
    if (ordinals !== undefined) marks.set(locale, (found = new Uint8Array(ordinals.size)));
    return found;
  };
  const fallbacksFor: Modules["fallbacksFor"] = (locale, namespace) => {
    let byName = needs.get(locale);
    const known = byName?.get(namespace);
    if (known !== undefined) return known;
    const out = neededFallbacks(instance(), isComplete, locale, namespace);
    if (out === undefined) return undefined;
    if (byName === undefined) needs.set(locale, (byName = new Map<string, readonly string[]>()));
    if (byName.size < MAX_PATHS) byName.set(namespace, out);
    const ordinal = indexes.get(locale)?.ordinals.get(namespace);
    const mark = ordinal === undefined ? undefined : fallbackMarks(locale);
    if (mark !== undefined && ordinal !== undefined) mark[ordinal] = out.length === 0 ? 1 : 2;
    return out;
  };
  return {
    unloadedNamespace,
    fallbacksFor,
    fallbackMarks,
    known: (locale, name) => {
      const index = indexes.splits(locale) ? indexes.get(locale) : undefined;
      return index === undefined || cover(index, name).length > 0;
    },
  };
}

function createModules(indexes: Indexes, instance: () => Instance | undefined): Modules {
  /** `locale\0namespace` of every namespace module merged whole into the instance. */
  const loaded = new Set<string>();
  /** `locale\0namespace` of an ancestor module → the paths below it that merged (its subtrees). */
  const partial = new Map<string, Set<string>>();
  /** Paths found complete, by locale: the render-time fast path (a cache: bounded). */
  const complete = new Map<string, Set<string>>();
  /** Namespaces that loaded, by locale. */
  const paths = new Map<string, Set<string>>();
  /** `true` when module `id` has merged the keys under `path` for `locale`. */
  const merged = (locale: string, id: string, path: string): boolean => {
    if (loaded.has(`${locale}\0${id}`)) return true;
    // A module at or below the path merges whole; an ancestor (or the whole-locale module) gives
    // only the subtree a load asked for.
    if (id === path || id.startsWith(`${path}.`)) return false;
    const subtrees = partial.get(`${locale}\0${id}`);
    if (subtrees === undefined) return false;
    for (let at = path; at.length > id.length; at = parentOf(at)) {
      if (subtrees.has(at)) return true;
    }
    return false;
  };
  const isComplete = (locale: string, path: string): boolean => {
    if (complete.get(locale)?.has(path) === true || !indexes.splits(locale)) return true;
    const index = indexes.get(locale);
    if (index === undefined) return false;
    for (const id of cover(index, path)) if (!merged(locale, id, path)) return false;
    addTo(complete, locale, path, DEFAULT_CACHE_SIZE);
    return true;
  };
  /** Marks what a load of `path` merged: modules at or below it whole, ancestors' subtrees. */
  const record = (locale: string, ids: readonly string[], path: string): void => {
    for (const id of ids) {
      if (id === path || id.startsWith(`${path}.`)) loaded.add(`${locale}\0${id}`);
      else addTo(partial, `${locale}\0${id}`, path, DEFAULT_CACHE_SIZE);
    }
    if (path !== "") addTo(paths, locale, path, MAX_PATHS);
  };
  const load: CatalogLoader = async (locale, namespace) => {
    const index = await indexes.load(locale);
    if (index === undefined) return namespace === undefined ? {} : undefined;
    // The base catalog holds only whole-locale modules; namespaces load on demand.
    const base = index.modules.has("") ? [""] : [];
    const ids = namespace === undefined ? base : cover(index, namespace);
    // No module holds the path: nothing to load, merge or remember (names may come from requests).
    if (ids.length === 0 && namespace !== undefined) return undefined;
    const entries = ids.flatMap((id) => index.modules.get(id) ?? []);
    // Modules merge in catalog order (a later one wins), whichever namespace each belongs to.
    if (ids.length > 1) {
      entries.sort((left, right) => (index.order.get(left) ?? 0) - (index.order.get(right) ?? 0));
    }
    const path = namespace ?? "";
    const [values] = await Promise.all([
      Promise.all(entries.map((entry) => resolveEntry(entry))),
      ...fallbackLoads(instance(), locale, path, isComplete),
    ]);
    const root = mergeEntries(entries, values);
    const tree = path === "" ? root : subtree(root, path);
    // A message or a missing path: nothing to merge (merging one would replace a loaded message).
    if (tree === undefined) return undefined;
    record(locale, ids, path);
    // Everything under a build-verified assembly is verified: keep the mark on the part loaded.
    if (trustedCatalogs.has(root)) trustedCatalogs.add(tree);
    return tree;
  };
  const lookups = createLookups(indexes, instance, merged, isComplete);
  return {
    load,
    isComplete,
    ...lookups,
    baseReady: (locale) => instance()?.baseReady(locale) === true,
    loadedPaths: (locale) => [...(paths.get(locale) ?? [])],
  };
}

/** A failed render-time load is retried after this long (a failing chunk does not storm). */
const RETRY_MS = 1000;

/** Render-time loads: `useTranslations` suspensions and `t()` misses of unloaded namespaces. */
interface Hooks {
  /** A promise while `namespace` still has to load for `locale`, else `undefined`. */
  readonly ensure: (locale: string, namespace: string) => Promise<void> | undefined;
  /** `onMissing` that reports misses of unloaded namespaces as `not-loaded` and loads them. */
  readonly onMissing: (
    report: (event: MissingTranslationEvent) => void,
  ) => (event: MissingTranslationEvent) => void;
  /** `missing` that loads the namespace of a miss (without `onMissing`: no fallback reports). */
  readonly missing: (
    behavior: MissingBehavior | undefined,
  ) => (event: MissingTranslationEvent) => string;
}

/** Starts loading the unloaded namespace a miss belongs to; `undefined` for any other miss. */
function createNotLoaded(
  modules: Modules,
  request: (locale: string, namespace: string) => Promise<void>,
): (event: MissingTranslationEvent) => string | undefined {
  return (event) => {
    const unloaded =
      event.reason === undefined ? modules.unloadedNamespace(event.locale, event.key) : undefined;
    if (unloaded === undefined) return undefined;
    const [locale, namespace] = unloaded;
    request(locale, namespace).catch(() => undefined);
    if (typeof process !== "undefined" && process.env.NODE_ENV !== "production") {
      warnOnce(
        locale === event.locale
          ? `[typedintl] t("${event.key}") (${locale}) before namespace "${namespace}" loaded: ` +
              `preload it with the route (i18n.preload(locale, { namespaces: ["${namespace}"] }))`
          : `[typedintl] t("${event.key}") fell back from ${event.locale} to ${locale}, whose ` +
              `namespace "${namespace}" loads on demand: the ${event.locale} catalog lacks the ` +
              "key. Translate it, or load fallbacks with their namespaces " +
              "(splitNamespaces(modules, { preloadFallbacks: true }))",
      );
    }
    return namespace;
  };
}

/** The default `onRenderLoad`: a development warning, once per namespace. */
function warnRenderLoad(locale: string, namespace: string): void {
  if (typeof process !== "undefined" && process.env.NODE_ENV !== "production") {
    warnOnce(
      `[typedintl] Namespace "${namespace}" (${locale}) loaded during render: preload it ` +
        `with the route (i18n.preload(locale, { namespaces: ["${namespace}"] })), so the ` +
        "server sends it with the page",
    );
  }
}

function createHooks(
  modules: Modules,
  instance: () => Instance | undefined,
  onRenderLoad: (locale: string, namespace: string) => void,
): Hooks {
  const ensuring = new Map<string, Promise<void>>();
  const failedAt = new Map<string, number>();
  /** Render-time loads that settled: never suspend on them again (a message path stays absent). */
  const ensured = new Set<string>();
  /** Snapshot at the last `not-loaded` report, by `locale\0namespace`: one report per change. */
  const reported = new Map<string, number>();
  const request = (locale: string, namespace: string): Promise<void> => {
    const key = `${locale}\0${namespace}`;
    const at = failedAt.get(key);
    // A failure stays cached for a while, so a suspended render reaches its error boundary; the
    // next render after that retries.
    if (at !== undefined && Date.now() - at >= RETRY_MS) {
      ensuring.delete(key);
      failedAt.delete(key);
    }
    let pending = ensuring.get(key);
    const intl = instance()?.intl;
    if (pending === undefined && intl !== undefined) {
      pending = intl.loadNamespace(namespace, locale).then(
        () => {
          ensuring.delete(key);
          if (ensured.size >= MAX_PATHS) ensured.clear();
          ensured.add(key);
          return undefined;
        },
        (error: unknown) => {
          failedAt.set(key, Date.now());
          throw error;
        },
      );
      if (ensuring.size >= MAX_PATHS) {
        ensuring.clear();
        failedAt.clear();
      }
      ensuring.set(key, pending);
    }
    return pending ?? Promise.resolve();
  };
  const notLoaded = createNotLoaded(modules, request);
  return {
    ensure: (locale, namespace) => {
      const key = `${locale}\0${namespace}`;
      if (modules.isComplete(locale, namespace) || ensured.has(key)) return undefined;
      // Once per load (a suspended render calls again while it loads).
      if (!ensuring.has(key)) onRenderLoad(locale, namespace);
      return request(locale, namespace);
    },
    onMissing: (report) => (event) => {
      const namespace = notLoaded(event);
      if (namespace === undefined) {
        report(event);
        return;
      }
      const key = `${event.locale}\0${namespace}`;
      const snapshot = instance()?.intl.getSnapshot();
      if (reported.get(key) === snapshot) return;
      if (reported.size >= MAX_PATHS) reported.clear();
      reported.set(key, snapshot ?? 0);
      report({ ...event, reason: "not-loaded", namespace });
    },
    missing: (behavior) => (event) => {
      notLoaded(event);
      if (typeof behavior === "function") return behavior(event);
      return behavior === "empty" ? "" : event.key;
    },
  };
}

/** Tracking by instance, for {@link createNamespaceSet}. */
const instances = new WeakMap<
  object,
  { readonly modules: Modules; readonly indexes: Indexes; readonly policy: FallbackPolicy }
>();

/**
 * Hooks shared with `createIntl` views and `useTranslations` (`Symbol.for`: the same in every
 * bundle copy). `view[ENSURE](namespace)` is a promise while the namespace still has to load for
 * the view's locale, else `undefined`; `useTranslations(namespace)` suspends on it.
 */
const ENSURE = Symbol.for("typedintl.ensure");
/**
 * `view[RETAIN](namespace)` marks a namespace a mounted `useTranslations` reads (`""`: an unscoped
 * one) until the function it returns is called, for {@link SplitNamespacesOptions.localeSwitch}.
 */
const RETAIN = Symbol.for("typedintl.retain");
const DERIVED = [Symbol.for("typedintl.pinLocale"), Symbol.for("typedintl.withTimeZone")];

/** A view that `createIntl` derived (a pinned locale or time zone; never anything else). */
const isView = (value: unknown): value is ErasedIntl => isObj(value) && isFn(value["getLocale"]);

/**
 * `createIntl`'s instance with {@link ENSURE} and a `setLocale` that first loads the namespaces
 * loaded for the current locale (so mounted consumers do not suspend), and the views it derives
 * (`forLocale`, time zones) likewise, each wrapped once: a copy of the view's own properties
 * (closures, so they work on a copy), as `forLocale` copies a view.
 */
function wrapViews({
  ensure,
  retain,
  setLocale,
  preloadNamespaces,
}: {
  readonly ensure: Hooks["ensure"];
  readonly retain: (namespace: string) => () => void;
  readonly setLocale: (locale: string) => Promise<void>;
  readonly preloadNamespaces: (locale: string, namespaces: readonly string[]) => Promise<void>;
}): (view: ErasedIntl) => ErasedIntl {
  const wrapped = new WeakMap<object, ErasedIntl>();
  const wrap = (view: ErasedIntl): ErasedIntl => {
    let out = wrapped.get(view);
    if (out !== undefined) return out;
    const descriptors: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(view);
    for (const key of DERIVED) {
      const derive: unknown = Reflect.get(view, key);
      descriptors[key] = {
        value: (arg: unknown): unknown => {
          const next: unknown = isFn(derive) ? derive(arg) : undefined;
          return isView(next) ? wrap(next) : next;
        },
      };
    }
    descriptors[ENSURE] = { value: (namespace: string) => ensure(view.getLocale(), namespace) };
    descriptors[RETAIN] = { value: retain };
    descriptors["setLocale"] = { ...descriptors["setLocale"], value: setLocale };
    descriptors["preloadLocale"] = {
      ...descriptors["preloadLocale"],
      value: (locale: string, namespaces?: readonly string[]): Promise<void> => {
        const base = view.preloadLocale(locale);
        return namespaces === undefined
          ? base
          : base.then(() => preloadNamespaces(locale, namespaces));
      },
    };
    out = Object.defineProperties({ ...view }, descriptors);
    wrapped.set(view, out);
    return out;
  };
  return wrap;
}

const readNothing = (): undefined => undefined;
const notReady = (): boolean => false;

/** Preload after the base catalog brings the index. Match the limits on hydration input. */
async function preloadPaths(
  base: ErasedIntl,
  locale: string,
  names: readonly string[],
): Promise<void> {
  await Promise.all(
    names
      .slice(0, MAX_PATHS)
      .filter((name) => isName(name))
      .map((name) => base.loadNamespace(name, locale)),
  );
}

/** The namespaces mounted `useTranslations` calls read, counted per call. */
function createMounted(): {
  readonly retain: (namespace: string) => () => void;
  /** The mounted namespaces; `undefined` for "every loaded one" (see `localeSwitch`). */
  readonly namespaces: () => readonly string[] | undefined;
} {
  const counts = new Map<string, number>();
  let reported = false;
  return {
    retain: (namespace) => {
      reported = true;
      counts.set(namespace, (counts.get(namespace) ?? 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const count = (counts.get(namespace) ?? 1) - 1;
        if (count > 0) counts.set(namespace, count);
        else counts.delete(namespace);
      };
    },
    namespaces: () => (!reported || counts.has("") ? undefined : [...counts.keys()]),
  };
}

/** The resolved `load` source of a split source, per `defineI18n`. */
function createSplitSource(
  sync: ReadonlyMap<string, LocaleIndex>,
  lazy: ReadonlyMap<string, () => unknown>,
  bundled: string | undefined,
  {
    policy,
    options: split,
  }: { readonly policy: FallbackPolicy; readonly options: SplitNamespacesOptions },
): ResolvedSource {
  let linked: Instance | undefined;
  let read: Instance["read"] = readNothing;
  let baseReady: Instance["baseReady"] = notReady;
  const instance = (): Instance | undefined => linked;
  const indexes = createIndexes(sync, lazy, bundled);
  const modules = createModules(indexes, instance);
  const hooks = createHooks(modules, instance, split.onRenderLoad ?? warnRenderLoad);
  const mounted = createMounted();
  const catalogs: Record<string, Record<string, unknown>> = {};
  // Known indexes need no base load, unless a whole-locale module has to come with it.
  for (const [locale, index] of sync) if (!index.modules.has("")) catalogs[locale] = {};
  return {
    catalogs,
    locales: [...new Set([...sync.keys(), ...lazy.keys()])],
    load: modules.load,
    create: (options, syntax) => {
      const { onMissing, locales, fallbackLocale, defaultLocale } = options;
      // Without `onMissing`, only plain misses are watched (through `missing`): fallbacks stay
      // allocation-free.
      const base = createIntlWith(
        onMissing
          ? { ...options, onMissing: hooks.onMissing(onMissing) }
          : { ...options, missing: hooks.missing(options.missing) },
        syntax,
        {
          loadsFallback: policy.loadsWith,
          reader: (reader, ready) => {
            read = reader;
            baseReady = ready;
          },
        },
      );
      // The newest call wins, as in `createIntl`: an older switch whose namespaces load slower
      // must not land after it.
      let switches = 0;
      const setLocale = async (locale: string): Promise<void> => {
        const id = ++switches;
        const current = base.getLocale();
        if (locale !== current && Object.hasOwn(locales, locale)) {
          const namespaces = split.localeSwitch === "loaded" ? undefined : mounted.namespaces();
          await Promise.allSettled(
            (namespaces ?? modules.loadedPaths(current)).map((namespace) =>
              base.loadNamespace(namespace, locale),
            ),
          );
          if (id !== switches) return undefined;
        }
        return base.setLocale(locale);
      };
      const intl = wrapViews({
        ensure: hooks.ensure,
        retain: mounted.retain,
        setLocale,
        preloadNamespaces: (locale, names) => preloadPaths(base, locale, names),
      })(base);
      linked = {
        intl: base,
        chainFor: createChainResolver(locales, fallbackLocale, defaultLocale),
        locales,
        read,
        baseReady,
        policy,
      };
      instances.set(intl, { modules, indexes, policy });
      return intl;
    },
  };
}

/**
 * A `load` source for `defineI18n` that splits every locale by namespace: each namespace module
 * is its own chunk, and a page loads only the namespaces it renders instead of whole locales.
 * Preload them with the route (`i18n.preload(locale, { namespaces })`); `useTranslations(ns)`
 * suspends until its namespace has loaded (React 19), and `t()` of a key whose namespace has not
 * loaded reports `reason: "not-loaded"` through `onMissing` and starts the load. Keys, params and
 * `useTranslations(ns)` stay typed by `messages` (`lazyMessages<typeof en>()`).
 *
 * Takes either a lazy glob of namespace modules (every locale; the glob's path map lands in the
 * entry chunk), or a map of locale → `() => import()` of a module whose default export is
 * {@link splitCatalog} over that locale's lazy glob (only the loaded locale's
 * index reaches the browser: the form for large catalogs). `createNextIntl` does not read split
 * namespaces yet.
 *
 * @param modules - `import.meta.glob(...)` (lazy) of namespace modules, or a locale map.
 * @param options - Pattern(s) splitting glob paths into locale and namespace.
 * @returns A source for the `load` option of `defineI18n`.
 * @example
 * ```ts
 * // locales/th.catalog.ts
 * export default splitCatalog(import.meta.glob("./**\/th.ts"), {
 *   pattern: "{namespace}/{locale}.ts",
 *   locale: "th",
 * });
 * // i18n.ts
 * defineI18n({
 *   config,
 *   messages: lazyMessages<Catalog>(),
 *   load: splitNamespaces({ en: () => import("./locales/en.catalog"), th: () => import("./locales/th.catalog") }),
 * });
 * ```
 */
export function splitNamespaces(
  modules: Readonly<Record<string, unknown>>,
  options: SplitNamespacesOptions = {},
): GlobSource {
  const resolve = (_source: GlobSource, setup: SourceSetup): ResolvedSource => {
    const sync = new Map<string, LocaleIndex>();
    const lazy = new Map<string, () => unknown>();
    const keys = Object.keys(modules);
    // A glob's keys are module paths; a locale map's are locales.
    if (keys.length > 0 && keys.every((key) => key.includes("/"))) {
      const byLocale = new Map<string, GlobEntry[]>();
      for (const entry of parseGlob(modules, options.pattern ?? configured(setup), setup.locales)) {
        const list = byLocale.get(entry.locale);
        if (list === undefined) byLocale.set(entry.locale, [entry]);
        else list.push(entry);
      }
      for (const [locale, entries] of byLocale) sync.set(locale, indexOf(entries));
    } else {
      for (const [locale, value] of Object.entries(modules)) {
        const entries = splitEntries(value);
        if (entries !== undefined) {
          sync.set(locale, localeIndexOf(entries, locale));
        } else if (isFn(value)) lazy.set(locale, value);
      }
    }
    // The server always loads fallbacks (it renders their text), and records what the page needs
    // for a browser that loads them on demand.
    const preload = options.preloadFallbacks === true;
    const server = typeof window === "undefined";
    const policy: FallbackPolicy = {
      loadsWith: preload || server ? () => true : (locale, fallback) => isParent(locale, fallback),
      records: !preload,
    };
    return createSplitSource(sync, lazy, setup.bundled?.locale, { policy, options });
  };
  return { kind: "typedintl/glob", modules, pattern: options.pattern, resolve };
}

/** Config `catalogs` when it is a pattern. */
const configured = (setup: SourceSetup): string | undefined =>
  typeof setup.catalogs === "string" ? setup.catalogs : undefined;

type PreloadArgs<TI18n extends NamespacePreloader> = Parameters<TI18n["preload"]>;

/** Locales of a `defineI18n()` result. */
type LocaleOfI18n<TI18n extends NamespacePreloader> = PreloadArgs<TI18n>[0];

/** Namespaces of a `defineI18n()` result (`useTranslations` scopes). */
export type NamespaceOf<TI18n extends NamespacePreloader> = NonNullable<
  NonNullable<PreloadArgs<TI18n>[1]>["namespaces"]
>[number];

/** The split namespaces one request (one server render) loads, for the page to hydrate with. */
export interface NamespaceSet<TI18n extends NamespacePreloader> {
  /**
   * `i18n.preload(locale, { namespaces })`, recording them for {@link NamespaceSet.dehydrate}.
   * When the locale and every namespace have loaded already (a warm server, the usual request), it
   * records them and returns `undefined`: no load, no promise, nothing to wait for. `await` works
   * on both results, and a route loader can return it as it is.
   *
   * @param locale - A supported locale.
   * @param namespaces - The namespaces the route renders.
   * @returns `undefined` when they had all loaded, else a promise that resolves once they have.
   */
  preload(
    this: void,
    locale: LocaleOfI18n<TI18n>,
    namespaces: readonly NamespaceOf<TI18n>[],
  ): Promise<void> | undefined;
  /**
   * Whether the locale and every one of the namespaces have loaded already, whoever loaded them:
   * a `preload` (of this set, another one or `i18n.preload`), `hydrateNamespaces`, a locale switch
   * or a render. It starts no load and records nothing on the set. For code with its own loading
   * state (a lazy module's `ready()`), so it renders at once what typedintl already holds instead
   * of a fallback until its own load resolves.
   *
   * `true` means a `preload` of them would load nothing: the modules of `locale` that hold them
   * have merged. It says nothing about a fallback locale that loads on demand (the browser's
   * default, see `preloadFallbacks`): a key the locale lacks still loads its fallback's namespace
   * when it is first read. While a load is in flight, and after one failed, it is `false`.
   *
   * A name no module holds counts as loaded (nothing would load for it); an unsupported locale is
   * never loaded. Without `splitNamespaces` the set cannot see what the instance holds: it is
   * `true` only once a `preload` of the locale through this set resolved, and `false` for a locale
   * loaded any other way.
   *
   * @param locale - A supported locale.
   * @param namespaces - The namespaces to ask about.
   * @returns `true` when a `preload` of them would load nothing.
   * @example
   * ```ts
   * const ready = () => namespaces.isLoaded(i18n.intl.getLocale(), ["checkout"]);
   * ```
   */
  isLoaded(
    this: void,
    locale: LocaleOfI18n<TI18n>,
    namespaces: readonly NamespaceOf<TI18n>[],
  ): boolean;
  /**
   * Records a namespace this request rendered. `<IntlProvider namespaceSet={set}>` calls it for each
   * `useTranslations(namespace)`, loaded or not, so the page sends what it rendered with.
   *
   * @param locale - The rendered locale (others are skipped).
   * @param namespace - The namespace.
   */
  record(this: void, locale: string, namespace: string): void;
  /**
   * The namespaces preloaded or rendered so far, by locale, with the fallback namespaces the page
   * needs (see `preloadFallbacks`): send them with the page and pass them to
   * {@link hydrateNamespaces} in the browser before it hydrates.
   *
   * @returns JSON-safe `{ [locale]: namespaces }`.
   */
  dehydrate(this: void): DehydratedNamespaces;
  /**
   * {@link NamespaceSet.dehydrate} now, as `preloaded`, and as `rendered` a promise of what the set
   * records from now until `finished` settles: for a framework that serializes the page state
   * before it renders (TanStack Start), so the namespaces `useTranslations` records while rendering
   * reach the browser too. A streaming serializer sends `rendered` once it resolves;
   * {@link hydrateNamespaces} takes both. `@typedintl/core/providers/tanstack-start` wires it up
   * (`setupNamespaceHydration`).
   *
   * @param finished - Settles once the page rendered.
   * @returns The namespaces so far, and a promise of the ones recorded after them (`{}` for none).
   */
  dehydrateUntil(this: void, finished: PromiseLike<unknown>): StreamedNamespaces;
}

/**
 * What one request recorded for one locale: its namespaces in order, and to find them, the
 * locale's {@link LocaleIndex.ordinals} (a split locale whose index has loaded) with one mark per
 * module by ordinal (no hashing of a growing set for the usual name), and every other name (no
 * module of its own, or a locale not split).
 */
type Recorded = [
  list: string[],
  ordinals: ReadonlyMap<string, number> | undefined,
  marks: Uint8Array,
  names: Set<string>,
  /** Names `dehydrate` has to check for fallbacks (a module not marked as needing none). */
  unchecked: string[] | undefined,
  locale: string,
];

/** Adds `namespace` (its module's `ordinal`, if any) to `recorded`: `true` when it was not there. */
function add([list, , marks, names]: Recorded, namespace: string, ordinal?: number): boolean {
  const had = ordinal === undefined ? names.has(namespace) : marks[ordinal] === 1;
  if (ordinal === undefined) names.add(namespace);
  else marks[ordinal] = 1;
  if (!had) list.push(namespace);
  return !had;
}

/** Split tracking of an instance (see {@link instances}). */
type SplitTracking = NonNullable<ReturnType<(typeof instances)["get"]>>;

/** Whether the module at `ordinal` may need a fallback: not known (by its mark) to need none. */
const unchecked = (marks: Uint8Array | undefined, ordinal: number | undefined): boolean =>
  ordinal === undefined || marks?.[ordinal] !== 1;

/** Appends `fallback, namespace` to `out` for each fallback the names of `entry` to check need. */
function uncheckedFallbacks(modules: Modules, entry: Recorded, out: string[]): void {
  const [, , , , names = [], locale] = entry;
  entry[4] = undefined;
  for (let index = 0; index < names.length; index++) {
    const namespace = names[index] ?? "";
    for (const fallback of modules.fallbacksFor(locale, namespace) ?? []) {
      out.push(fallback, namespace);
    }
  }
}

/**
 * One request's recorded namespaces (a class: a request allocates one object, not a closure per
 * step). Recording adds names, and queues those whose module is not marked as needing no
 * fallback; `dehydrate` (once a request) adds the fallback namespaces the queued names need.
 */
class Recorder {
  readonly recorded = new Map<string, Recorded>();
  /** The entries of {@link Recorder.recorded} in order: indexed loops, no iterator or closure. */
  readonly entries: Recorded[] = [];
  private readonly fallbacks: Modules | undefined;

  constructor(
    private readonly i18n: NamespacePreloader,
    private readonly split: SplitTracking | undefined,
  ) {
    this.fallbacks = split?.policy.records === true ? split.modules : undefined;
  }

  /** Records namespaces once they loaded (a failed preload records nothing), `MAX_PATHS` a locale. */
  record(locale: string, namespaces: readonly string[]): void {
    if (!this.i18n.isLocale(locale)) return;
    const entry = this.entryOf(locale);
    const marks = this.fallbacks?.fallbackMarks(locale);
    // Indexed: no iterator on the warm path, whatever the optimizer decides.
    for (let index = 0; index < namespaces.length; index++) {
      if (entry[0].length >= MAX_PATHS) {
        warnAtCap();
        return;
      }
      const namespace = namespaces[index] ?? "";
      const ordinal = entry[1]?.get(namespace);
      // A name no module holds loads nothing: the page has nothing to send for it.
      if (ordinal === undefined && this.split?.modules.known(locale, namespace) === false) continue;
      // A module marked as needing no fallback (the usual warm request) is not checked again.
      if (
        add(entry, namespace, ordinal) &&
        this.fallbacks !== undefined &&
        unchecked(marks, ordinal)
      ) {
        (entry[4] ??= []).push(namespace);
      }
    }
  }

  dehydrate(): DehydratedNamespaces {
    if (this.fallbacks !== undefined) this.addFallbacks(this.fallbacks);
    const state: Record<string, readonly string[]> = {};
    const { entries } = this;
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (entry !== undefined) state[entry[5]] = entry[0].slice();
    }
    return state;
  }

  /**
   * Records, for each name queued since the last call, the same namespace of each fallback whose
   * messages the locale's modules lack (a warm request queues none: every module is marked).
   */
  private addFallbacks(modules: Modules): void {
    const { entries } = this;
    const pending: string[] = [];
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (entry?.[4] !== undefined) uncheckedFallbacks(modules, entry, pending);
    }
    for (let index = 0; index < pending.length; index += 2) {
      this.record(pending[index] ?? "", [pending[index + 1] ?? ""]);
    }
    // What that recorded is covered: its locale's check took in the whole chain.
    if (pending.length > 0) for (const entry of entries) entry[4] = undefined;
  }

  private entryOf(locale: string): Recorded {
    let entry = this.recorded.get(locale);
    if (entry === undefined) {
      const ordinals = this.split?.indexes.get(locale)?.ordinals;
      entry = [[], ordinals, new Uint8Array(ordinals?.size ?? 0), new Set(), undefined, locale];
      this.recorded.set(locale, entry);
      this.entries.push(entry);
    }
    return entry;
  }
}

const warnAtCap = (): void => {
  if (typeof process !== "undefined" && process.env.NODE_ENV !== "production") {
    warnOnce(
      `[typedintl] createNamespaceSet() recorded ${MAX_PATHS} namespaces: the rest are not ` +
        "sent with the page (create one set per request)",
    );
  }
};

/**
 * Track the split namespaces one request preloads, so the server can send the list with the page
 * and the browser loads exactly those before hydrating (the markup then matches). Create one per
 * request (e.g. in the router context): a set created at module level is shared by every request
 * and sends all of their namespaces. A set is cheap: it copies nothing from the catalog, and on a
 * warm server its `preload` checks and records each namespace without a load or a promise.
 *
 * Route preloads are what keep pages free of load waterfalls. Pass the set to the request's
 * `<IntlProvider namespaceSet={set}>` too: each `useTranslations(namespace)` then records its
 * namespace on this set only (loaded during this render or by an earlier request), so the browser
 * loads what the server rendered with. Other requests never see it. `t()` outside
 * `useTranslations` records nothing: preload its namespace with the route.
 *
 * With each namespace of a locale, the set records the same namespace of each fallback whose
 * messages the locale's modules lack (known once both loaded, as on the server): a browser that
 * loads fallbacks on demand (the default, see `preloadFallbacks`) gets them with the page.
 *
 * @param i18n - The `defineI18n()` result.
 * @returns A recorder whose `preload` route loaders call.
 * @example
 * ```ts
 * // TanStack Start: src/router.tsx
 * const namespaces = createNamespaceSet(i18n);
 * const router = createRouter({ routeTree, context: { namespaces } });
 * setupNamespaceHydration(router, { i18n, namespaces }); // and <IntlProvider namespaceSet={namespaces}>
 * // in a route: loader: ({ params, context }) => context.namespaces.preload(params.locale, ["checkout"])
 * ```
 */
export function createNamespaceSet<TI18n extends NamespacePreloader>(
  i18n: TI18n,
): NamespaceSet<TI18n> {
  const split = instances.get(i18n.intl);
  const recorder = new Recorder(i18n, split);
  const { recorded } = recorder;
  const dehydrate = (): DehydratedNamespaces => recorder.dehydrate();
  /** Locales whose `preload` through this set resolved (read only without split namespaces). */
  const resolved = new Set<string>();
  const isLoaded = (locale: string, namespaces: readonly string[]): boolean => {
    if (!i18n.isLocale(locale)) return false;
    // Not split: whole locales load, and only a preload this set saw resolve is known to have
    // (`recorded` also holds what a render recorded, loaded or not).
    if (split === undefined) return resolved.has(locale);
    let ready = split.modules.baseReady(locale);
    for (let index = 0; ready && index < namespaces.length; index++) {
      ready = split.modules.isComplete(locale, namespaces[index] ?? "");
    }
    return ready;
  };
  return {
    preload: (locale, namespaces) => {
      // Already loaded (the usual warm request): nothing to load, and no promise.
      if (split !== undefined && isLoaded(locale, namespaces)) {
        recorder.record(locale, namespaces);
        return undefined;
      }
      return i18n.preload(locale, { namespaces }).then(() => {
        if (split === undefined) resolved.add(locale);
        recorder.record(locale, namespaces);
        return undefined;
      });
    },
    isLoaded,
    record: (locale, namespace) => {
      if (isName(namespace)) recorder.record(locale, [namespace]);
    },
    dehydrate,
    dehydrateUntil: (finished) => {
      const preloaded = dehydrate();
      // Lists only grow: what was sent is each list's first `sent` names.
      const sent = new Map<string, number>();
      for (const [locale, [list]] of recorded) sent.set(locale, list.length);
      const rendered = Promise.resolve(finished)
        .then(
          () => undefined,
          () => undefined,
        )
        .then(() => {
          dehydrate();
          const late: Record<string, readonly string[]> = {};
          for (const [locale, [list]] of recorded) {
            const from = sent.get(locale) ?? 0;
            if (list.length > from) late[locale] = list.slice(from);
          }
          return late;
        });
      return { preloaded, rendered };
    },
  };
}
