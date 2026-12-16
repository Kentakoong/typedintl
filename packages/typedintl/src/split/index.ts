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

/** The namespace modules of a split catalog (`Symbol.for`: the same in every bundle copy). */
const SPLIT: unique symbol = Symbol.for("typedintl.split");
const MAX_PATH = 512;
const MAX_PATHS = 4096;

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

/** Options for {@link splitCatalog}. */
export interface SplitCatalogOptions {
  /** Pattern(s) splitting module paths into locale and namespace (see `glob()`). */
  readonly pattern?: string | readonly CatalogPattern[] | undefined;
  /** The locale to keep. */
  readonly locale?: string | undefined;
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
  return { kind: "typedintl/split", [SPLIT]: entries };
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
}

/** One locale's namespace modules, and which of them hold the keys under a dotted path. */
interface LocaleIndex {
  readonly modules: ReadonlyMap<string, readonly GlobEntry[]>;
  /** Namespace → ordinal of its module (its position in `modules`). */
  readonly ordinals: ReadonlyMap<string, number>;
  /** Path → namespaces of the modules it needs (ancestors, itself, descendants); bounded. */
  readonly covers: Map<string, readonly string[]>;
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
  return { modules, ordinals, covers: new Map() };
}

function cover(index: LocaleIndex, path: string): readonly string[] {
  let ids = index.covers.get(path);
  if (ids === undefined) {
    ids = [...index.modules.keys()].filter(
      (id) => id === "" || id === path || path.startsWith(`${id}.`) || id.startsWith(`${path}.`),
    );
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
  /** `true` for a locale that needs no base load: bundled, or its index came with the source. */
  readonly synced: (locale: string) => boolean;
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
    synced: (locale) => locale === bundled || sync.get(locale)?.modules.has("") === false,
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
  /** `createIntl`'s fallback chain of a locale (the locale first). */
  readonly chainFor: (locale: string) => readonly string[];
  readonly locales: object;
}

/** Which namespace modules have loaded, the `load` that loads them, and the render checks. */
interface Modules {
  readonly load: CatalogLoader;
  /** `true` when every module holding keys under `path` has merged them for `locale`. */
  readonly isComplete: (locale: string, path: string) => boolean;
  /** The namespace module that would hold `key` for `locale` but has not loaded, if any. */
  readonly unloadedNamespace: (locale: string, key: string) => string | undefined;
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
      Object.hasOwn(linked.locales, fallback) &&
      !isComplete(fallback, namespace)
    ) {
      loads.push(linked.intl.loadNamespace(namespace, fallback));
    }
  }
  return loads;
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
  const based = new Set<string>();
  const load: CatalogLoader = async (locale, namespace) => {
    const index = await indexes.load(locale);
    if (namespace === undefined) based.add(locale);
    if (index === undefined) return namespace === undefined ? {} : undefined;
    // The base catalog holds only whole-locale modules; namespaces load on demand.
    const base = index.modules.has("") ? [""] : [];
    const ids = namespace === undefined ? base : cover(index, namespace);
    // No module holds the path: nothing to load, merge or remember (names may come from requests).
    if (ids.length === 0 && namespace !== undefined) return undefined;
    const entries = ids.flatMap((id) => index.modules.get(id) ?? []);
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
  /** Missing keys whose namespace has merged, by locale: a page's misses repeat every render. */
  const settled = new Map<string, Set<string>>();
  const unloadedNamespace = (locale: string, key: string): string | undefined => {
    if (settled.get(locale)?.has(key) === true || !indexes.splits(locale)) return undefined;
    const index = indexes.get(locale);
    // Before the locale's index loaded, the key's parent stands in (its load finds the module).
    if (index === undefined) return parentOf(key) || undefined;
    for (let path = key; path.length > 0; path = parentOf(path)) {
      if (index.modules.has(path)) {
        if (!merged(locale, path, parentOf(key) || path)) return path;
        break;
      }
    }
    addTo(settled, locale, key, DEFAULT_CACHE_SIZE);
    return undefined;
  };
  return {
    load,
    isComplete,
    unloadedNamespace,
    baseReady: (locale) => based.has(locale) || indexes.synced(locale),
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
  /** Namespaces that loaded during render, by locale (not preloaded by a route). */
  readonly rendered: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Starts loading the unloaded namespace a miss belongs to; `undefined` for any other miss. */
function createNotLoaded(
  modules: Modules,
  request: (locale: string, namespace: string) => Promise<void>,
): (event: MissingTranslationEvent) => string | undefined {
  return (event) => {
    const namespace =
      event.reason === undefined ? modules.unloadedNamespace(event.locale, event.key) : undefined;
    if (namespace === undefined) return undefined;
    request(event.locale, namespace).catch(() => undefined);
    if (typeof process !== "undefined" && process.env.NODE_ENV !== "production") {
      warnOnce(
        `[typedintl] t("${event.key}") (${event.locale}) before namespace "${namespace}" ` +
          `loaded: preload it with the route (i18n.preload(locale, { namespaces: ["${namespace}"] }))`,
      );
    }
    return namespace;
  };
}

function createHooks(modules: Modules, instance: () => Instance | undefined): Hooks {
  const ensuring = new Map<string, Promise<void>>();
  const failedAt = new Map<string, number>();
  /** Render-time loads that settled: never suspend on them again (a message path stays absent). */
  const ensured = new Set<string>();
  const rendered = new Map<string, Set<string>>();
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
          if (modules.isComplete(locale, namespace)) addTo(rendered, locale, namespace, MAX_PATHS);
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
      if (modules.isComplete(locale, namespace) || ensured.has(`${locale}\0${namespace}`)) {
        return undefined;
      }
      if (typeof process !== "undefined" && process.env.NODE_ENV !== "production") {
        warnOnce(
          `[typedintl] Namespace "${namespace}" (${locale}) loaded during render: preload it ` +
            `with the route (i18n.preload(locale, { namespaces: ["${namespace}"] })), so the ` +
            "server sends it with the page",
        );
      }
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
    rendered,
  };
}

/** Tracking by instance, for {@link createNamespaceSet}. */
const instances = new WeakMap<
  object,
  { readonly modules: Modules; readonly hooks: Hooks; readonly indexes: Indexes }
>();

/**
 * Hooks shared with `createIntl` views and `useTranslations` (`Symbol.for`: the same in every
 * bundle copy). `view[ENSURE](namespace)` is a promise while the namespace still has to load for
 * the view's locale, else `undefined`; `useTranslations(namespace)` suspends on it.
 */
const ENSURE = Symbol.for("typedintl.ensure");
const DERIVED = [Symbol.for("typedintl.pinLocale"), Symbol.for("typedintl.withTimeZone")];

/** A view that `createIntl` derived (a pinned locale or time zone; never anything else). */
const isView = (value: unknown): value is ErasedIntl => isObj(value) && isFn(value["getLocale"]);

/**
 * `createIntl`'s instance with {@link ENSURE} and a `setLocale` that first loads the namespaces
 * loaded for the current locale (so mounted consumers do not suspend), and the views it derives
 * (`forLocale`, time zones) likewise, each wrapped once: a copy of the view's own properties
 * (closures, so they work on a copy), as `forLocale` copies a view.
 */
function wrapViews(
  ensure: Hooks["ensure"],
  setLocale: (locale: string) => Promise<void>,
  preloadNamespaces: (locale: string, namespaces: readonly string[]) => Promise<void>,
): (view: ErasedIntl) => ErasedIntl {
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

/** The resolved `load` source of a split source, per `defineI18n`. */
function createSplitSource(
  sync: ReadonlyMap<string, LocaleIndex>,
  lazy: ReadonlyMap<string, () => unknown>,
  bundled: string | undefined,
): ResolvedSource {
  let linked: Instance | undefined;
  const instance = (): Instance | undefined => linked;
  const indexes = createIndexes(sync, lazy, bundled);
  const modules = createModules(indexes, instance);
  const hooks = createHooks(modules, instance);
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
      );
      const setLocale = async (locale: string): Promise<void> => {
        const current = base.getLocale();
        if (locale !== current && Object.hasOwn(locales, locale)) {
          await Promise.allSettled(
            modules.loadedPaths(current).map((namespace) => base.loadNamespace(namespace, locale)),
          );
        }
        return base.setLocale(locale);
      };
      // `i18n.preload(locale, { namespaces })`, after the base catalog (it brings the index). Names
      // may come from requests: 1 to 512 characters, at most 4096 per call.
      const preloadNamespaces = async (
        locale: string,
        namespaces: readonly string[],
      ): Promise<void> => {
        await Promise.all(
          namespaces
            .slice(0, MAX_PATHS)
            .filter((namespace) => isName(namespace))
            .map((namespace) => base.loadNamespace(namespace, locale)),
        );
      };
      const intl = wrapViews(hooks.ensure, setLocale, preloadNamespaces)(base);
      linked = {
        intl: base,
        chainFor: createChainResolver(locales, fallbackLocale, defaultLocale),
        locales,
      };
      instances.set(intl, { modules, hooks, indexes });
      return intl;
    },
  };
}

/** A namespace name, which may come from a request or a page: 1 to 512 characters. */
const isName = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_PATH;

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
    return createSplitSource(sync, lazy, setup.bundled?.locale);
  };
  return { kind: "typedintl/glob", modules, pattern: options.pattern, resolve };
}

/** Config `catalogs` when it is a pattern. */
const configured = (setup: SourceSetup): string | undefined =>
  typeof setup.catalogs === "string" ? setup.catalogs : undefined;

/** What the namespace helpers need from a `defineI18n()` result. */
export interface NamespacePreloader {
  readonly intl: object;
  preload(
    locale: string,
    options?: { readonly namespaces?: readonly string[] | undefined },
  ): Promise<unknown>;
  isLocale(value: unknown): boolean;
}

type PreloadArgs<TI18n extends NamespacePreloader> = Parameters<TI18n["preload"]>;

/** Locales of a `defineI18n()` result. */
type LocaleOfI18n<TI18n extends NamespacePreloader> = PreloadArgs<TI18n>[0];

/** Namespaces of a `defineI18n()` result (`useTranslations` scopes). */
export type NamespaceOf<TI18n extends NamespacePreloader> = NonNullable<
  NonNullable<PreloadArgs<TI18n>[1]>["namespaces"]
>[number];

/** The namespaces a request loaded, by locale: {@link NamespaceSet.dehydrate} output. */
export type DehydratedNamespaces = Readonly<Record<string, readonly string[]>>;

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
   * The namespaces preloaded so far, by locale: send them with the page and pass them to
   * {@link hydrateNamespaces} in the browser before it hydrates.
   *
   * @returns JSON-safe `{ [locale]: namespaces }`.
   */
  dehydrate(this: void): DehydratedNamespaces;
}

/**
 * What one request recorded for one locale: its namespaces in order, and to find them, the
 * locale's {@link LocaleIndex.ordinals} (a split locale whose index has loaded) with one mark per
 * module by ordinal (no hashing of a growing set for the usual name), and every other name (no
 * module of its own, or a locale not split).
 */
type Recorded = readonly [
  list: string[],
  ordinals: ReadonlyMap<string, number> | undefined,
  marks: Uint8Array,
  names: Set<string>,
];

/** Adds `namespace` to `recorded`: `true` when it was not there yet. */
function add([list, ordinals, marks, names]: Recorded, namespace: string): boolean {
  const ordinal = ordinals?.get(namespace);
  const had = ordinal === undefined ? names.has(namespace) : marks[ordinal] === 1;
  if (ordinal === undefined) names.add(namespace);
  else marks[ordinal] = 1;
  if (!had) list.push(namespace);
  return !had;
}

/**
 * Track the split namespaces one request preloads, so the server can send the list with the page
 * and the browser loads exactly those before hydrating (the markup then matches). Create one per
 * request (e.g. in the router context): a set created at module level is shared by every request
 * and sends all of their namespaces. A set is cheap: it copies nothing from the catalog, and on a
 * warm server its `preload` checks and records each namespace without a load or a promise.
 *
 * Route preloads are what keep pages free of load waterfalls. A namespace that loads during render
 * instead (`useTranslations` or `t()` before it loaded) is a safety net: the server instance keeps
 * it, so `dehydrate()` adds such namespaces for the request's locales, and the browser loads what
 * the server may have rendered with.
 *
 * @param i18n - The `defineI18n()` result.
 * @returns A recorder whose `preload` route loaders call.
 * @example
 * ```ts
 * const namespaces = createNamespaceSet(i18n);
 * createRouter({
 *   routeTree,
 *   context: { namespaces },
 *   dehydrate: () => ({ namespaces: namespaces.dehydrate() }),
 *   hydrate: (state) => hydrateNamespaces(i18n, state.namespaces),
 * });
 * // in a route: loader: ({ params, context }) => context.namespaces.preload(params.locale, ["checkout"])
 * ```
 */
export function createNamespaceSet<TI18n extends NamespacePreloader>(
  i18n: TI18n,
): NamespaceSet<TI18n> {
  const split = instances.get(i18n.intl);
  const recorded = new Map<string, Recorded>();
  /** Records namespaces once they loaded (a failed preload records nothing), `MAX_PATHS` a locale. */
  const record = (locale: string, namespaces: readonly string[]): void => {
    if (!i18n.isLocale(locale)) return;
    let entry = recorded.get(locale);
    if (entry === undefined) {
      const ordinals = split?.indexes.get(locale)?.ordinals;
      entry = [[], ordinals, new Uint8Array(ordinals?.size ?? 0), new Set()];
      recorded.set(locale, entry);
    }
    for (const namespace of namespaces) {
      if (entry[0].length >= MAX_PATHS) {
        if (typeof process !== "undefined" && process.env.NODE_ENV !== "production") {
          warnOnce(
            `[typedintl] createNamespaceSet() recorded ${MAX_PATHS} namespaces: the rest are not ` +
              "sent with the page (create one set per request)",
          );
        }
        return;
      }
      add(entry, namespace);
    }
  };
  return {
    preload: (locale, namespaces) => {
      // Already loaded (the usual warm request): nothing to load, and no promise.
      if (split !== undefined && i18n.isLocale(locale) && split.modules.baseReady(locale)) {
        let ready = true;
        for (const namespace of namespaces) ready &&= split.modules.isComplete(locale, namespace);
        if (ready) {
          record(locale, namespaces);
          return undefined;
        }
      }
      return i18n.preload(locale, { namespaces }).then(() => {
        record(locale, namespaces);
        return undefined;
      });
    },
    dehydrate: () => {
      const state: Record<string, readonly string[]> = {};
      for (const [locale, entry] of recorded) {
        // Namespaces loaded during render join the request's (see above).
        for (const namespace of split?.hooks.rendered.get(locale) ?? []) {
          if (
            add(entry, namespace) &&
            typeof process !== "undefined" &&
            process.env.NODE_ENV !== "production"
          ) {
            warnOnce(
              `[typedintl] Namespace "${namespace}" (${locale}) loaded during render: it is sent ` +
                "with the page; preload it with its route",
            );
          }
        }
        state[locale] = [...entry[0]];
      }
      return state;
    },
  };
}

/**
 * Load the namespaces a server render used ({@link NamespaceSet.dehydrate}), before hydrating.
 * `state` comes from the page, so it is validated: unknown locales, names that are not 1 to 512
 * characters long and anything past 4096 names are skipped; names no module holds load nothing.
 *
 * @param i18n - The `defineI18n()` result.
 * @param state - The dehydrated namespaces.
 * @returns Resolves once they loaded (rejects when a load fails).
 */
export async function hydrateNamespaces(i18n: NamespacePreloader, state: unknown): Promise<void> {
  if (!isObj(state)) return;
  const loads: Promise<unknown>[] = [];
  let budget = MAX_PATHS;
  for (const [locale, paths] of Object.entries(state)) {
    if (!i18n.isLocale(locale) || !Array.isArray(paths)) continue;
    const namespaces = [...new Set(paths.slice(0, budget))].filter((path) => isName(path));
    budget -= namespaces.length;
    loads.push(i18n.preload(locale, { namespaces }));
  }
  await Promise.all(loads);
}
