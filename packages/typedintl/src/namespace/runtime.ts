import { DEFAULT_CACHE_SIZE, isFn, isObj, isParentLocale, own } from "@typedintl/shared";
import type { NamespacesSource } from "../core/define-types.js";
import type { ResolvedSource } from "../core/glob.js";
import {
  createChainResolver,
  createIntlWith,
  defaultMissing,
  resolveMissing,
} from "../core/intl.js";
import {
  awaitedInTest,
  freezeWords,
  type HandleState,
  handleState,
  type NamespaceWatcher,
  registry,
  rememberDefaultWords,
  wordsOfModule,
} from "../core/namespace.js";
import type {
  CatalogLoader,
  IntlInstance,
  MissingBehavior,
  MissingTranslationEvent,
} from "../core/types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

/** Most namespaces tracked per locale, and other per-instance bounds. */
export const MAX_PATHS = 4096;

type ErasedIntl = IntlInstance<object, string, string>;

/** Options of the namespace runtime (`namespaces()`, the `load` of `defineI18n`). */
export interface NamespaceRuntimeOptions {
  /**
   * Load each namespace in the browser with the fallbacks of its locale (`fallbackLocale`, and
   * `defaultLocale`; BCP 47 parents such as `fr` for `fr-CA` always load with it).
   *
   * By default the browser loads a fallback's words only when the page needs them: the server sends
   * the ones it rendered with (`createNamespaceSet()` records the fallback of every namespace whose
   * locale module lacks keys of the fallback's), and a `t()` that falls through to an unloaded one
   * loads it and renders again. Catalogs checked complete (`satisfies TranslationOf<typeof ns>`,
   * `typedintl check`) then never download the fallback. The server always loads the fallbacks.
   *
   * @default false
   */
  readonly preloadFallbacks?: boolean | undefined;
  /**
   * Called when `useTranslations(namespace)` renders before its namespace loaded and nothing had
   * started loading it: the render suspends while it loads. Throw to fail that render instead (in
   * development and tests).
   *
   * @default a console warning (once per namespace) in the browser in development, nothing on a
   *   server (nothing there can start a load ahead) or in production
   */
  readonly onRenderLoad?: ((locale: string, namespace: string) => void) | undefined;
  /**
   * What `setLocale` loads in the new locale before it switches, so mounted components do not
   * suspend: `"mounted"`, the namespaces that mounted `useTranslations(namespace)` calls read;
   * `"loaded"`, every namespace loaded in the current locale.
   *
   * @default "mounted"
   */
  readonly localeSwitch?: "loaded" | "mounted" | undefined;
}

const devWarnings = new Set<string>();
const warnOnce = (message: string): void => {
  if (!devWarnings.has(message) && devWarnings.size < DEFAULT_CACHE_SIZE) {
    devWarnings.add(message);
    console.warn(message);
  }
};

/** What the runtime needs from the instance, once `create` built it. */
interface Instance {
  readonly intl: ErasedIntl;
  readonly chainFor: (locale: string) => readonly string[];
  readonly locales: object;
  readonly read: (locale: string, path: string) => unknown;
  readonly forget: (locale: string, namespace: string) => void;
}

/** When fallbacks load: with their locale's namespaces, or on demand (see `preloadFallbacks`). */
interface FallbackPolicy {
  readonly loadsWith: (locale: string, fallback: string) => boolean;
  /** `true` when a namespace set records the fallbacks a page needs (the browser defers them). */
  readonly records: boolean;
}

/** `fr` for `fr-CA`: a regional locale is sparse on purpose, so its parents load with it. */
const isParent = isParentLocale;

/** Whether `trees` (a locale and the fallbacks before one) hold every message of `value`. */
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

/** The namespace of a stored key: its first segment (ids hold no dot). */
const idOfKey = (key: string): string => {
  const dot = key.indexOf(".");
  return dot === -1 ? key : key.slice(0, dot);
};

/** Adds `value` to the set at `key`, up to `limit` values per set. */
function addTo(sets: Map<string, Set<string>>, key: string, value: string, limit: number): void {
  const set = sets.get(key);
  if (set === undefined) sets.set(key, new Set([value]));
  else if (set.size < limit) set.add(value);
}

/** Which namespaces have loaded per locale, the `load` that loads them, and the render checks. */
export interface Modules {
  readonly load: CatalogLoader;
  /** `true` when `locale` holds everything of `namespace` it will ever hold. */
  readonly isComplete: (locale: string, namespace: string) => boolean;
  /**
   * The locale whose module serves `namespace` in `locale`: `locale` itself, or, when it has no
   * module of it (not translated yet), its first fallback that has one.
   */
  readonly sourceOf: (locale: string, namespace: string) => string;
  /** The unloaded namespace a miss of `key` in `locale` belongs to, and its locale. */
  readonly unloadedNamespace: (
    locale: string,
    key: string,
  ) => readonly [locale: string, namespace: string] | undefined;
  /** Fallbacks of `locale` whose `namespace` the browser needs with it; `undefined` until known. */
  readonly fallbacksFor: (locale: string, namespace: string) => readonly string[] | undefined;
  /**
   * Fallbacks of `locale` its load of `namespace` deferred (the browser's) that `locale` needs: it
   * lacks words another locale that loaded the namespace has. Empty when nothing shows a need.
   */
  readonly deferredFallbacks: (locale: string, namespace: string) => readonly string[];
  /**
   * `false` for a name no defined namespace has, and for a bundled namespace with every locale's
   * words in the code: there is nothing to wait for and nothing to list with a page.
   */
  readonly known: (name: string) => boolean;
  /** The namespaces loaded for `locale`. */
  readonly loadedPaths: (locale: string) => readonly string[];
  /** Forget what was loaded of `id` (a hot update); returns the locales it had loaded in. */
  readonly drop: (id: string) => readonly string[];
}

const stateOf = (id: string): HandleState | undefined => registry().byId.get(id);

/**
 * Words a page carried for its namespaces (Next.js: a route's RSC payload), by `locale\0id`, until
 * a load takes them (`Symbol.for`: written by the Next.js provider, a bundle of its own).
 */
const seeded = (): Map<string, unknown> | undefined => {
  const found: unknown = Reflect.get(globalThis, Symbol.for("typedintl.seeded"));
  return found instanceof Map ? found : undefined;
};

/** Whether `locale` has words of its own to load for the namespace (a module, or the carried ones). */
function hasSource(state: HandleState, locale: string, defaultLocale: string): boolean {
  if (state.loaders !== undefined) return Object.hasOwn(state.loaders, locale);
  return locale === defaultLocale && state.words !== undefined;
}

/** The locale whose module supplies `state`'s words at `locale`: itself, else the first fallback with one. */
function sourceOfState(
  linked: Instance | undefined,
  state: HandleState,
  locale: string,
  defaultLocale: string,
): string | undefined {
  if (hasSource(state, locale, defaultLocale)) return locale;
  for (const fallback of linked?.chainFor(locale) ?? []) {
    if (hasSource(state, fallback, defaultLocale)) return fallback;
  }
  return undefined;
}

/** Cache `fallbacks` for a namespace at `locale`, up to {@link MAX_PATHS} per locale. */
function rememberNeeds(
  needs: Map<string, Map<string, readonly string[]>>,
  locale: string,
  namespace: string,
  fallbacks: readonly string[],
): void {
  let byName = needs.get(locale);
  if (byName === undefined) needs.set(locale, (byName = new Map<string, readonly string[]>()));
  if (byName.size < MAX_PATHS) byName.set(namespace, fallbacks);
}

/**
 * Whether a namespace is defined, and loads: a bundled one is in the code, but for a browser
 * build's, whose other locales load.
 */
const isLoadable = (name: string): boolean => {
  const state = stateOf(name);
  return state !== undefined && (state.join === undefined || state.loaders !== undefined);
};

/**
 * Forgets an edited namespace in every locale, on a dev server: one that was bundled before the edit
 * counted as loaded in all of them, with no load to tell which.
 */
function forgetBundled(linked: Instance | undefined, id: string): void {
  // Inline (a helper call is not folded) so production bundles drop the loop.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  ) {
    for (const locale of Object.keys(linked?.locales ?? {})) linked?.forget(locale, id);
  }
}

/** Whether namespace `id` has a module for `locale` that has not loaded yet. */
function isUnloaded(loaded: ReadonlySet<string>, locale: string, id: string): boolean {
  const state = stateOf(id);
  // Words the handle carries are in the instance: nothing of it loads.
  return (
    state?.loaders !== undefined &&
    !loaded.has(`${locale}\0${id}`) &&
    Object.hasOwn(state.loaders, locale)
  );
}

/**
 * The fallback locales whose words a namespace's render at `locale` also needs, or `undefined`
 * while one of the locales in its chain has not loaded it.
 */
function fallbackNamespaces(
  linked: Instance,
  locale: string,
  namespace: string,
  isComplete: (locale: string, namespace: string) => boolean,
): string[] | undefined {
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

/**
 * The words of a namespace at `locale`: its module's, or the handle's own for the default locale.
 * Frozen: every instance of the realm (each request of a server) reads the same objects.
 */
async function wordsFor(
  state: HandleState,
  locale: string,
  defaultLocale: string,
): Promise<unknown> {
  if (state.loaders === undefined) {
    return locale === defaultLocale ? freezeWords(state.words) : undefined;
  }
  const loader = state.loaders[locale];
  return loader === undefined ? undefined : freezeWords(wordsOfModule(await loader()));
}

/** The words the page carried for the namespace in `locale` (taken once), else its module's. */
function carriedOr(state: HandleState, locale: string, defaultLocale: string): Promise<unknown> {
  const store = seeded();
  const key = `${locale}\0${state.id}`;
  const carried = store?.get(key);
  if (carried === undefined) return wordsFor(state, locale, defaultLocale);
  store?.delete(key);
  return Promise.resolve(freezeWords(carried));
}

/** Forgets the words the page carried for namespace `id`: as stale as the loaded ones. */
function dropCarried(id: string): void {
  const store = seeded();
  for (const key of store?.keys() ?? []) if (key.endsWith(`\0${id}`)) store?.delete(key);
}

/**
 * Reads a namespace's state for `locale`. A namespace with only the words its handle carries (its
 * import was not compiled into one with a module per locale) renders the default locale's words
 * in every locale, silently: the reader says so once per instance, in development, when another
 * locale asks for it.
 */
function createStateReader(
  instance: () => Instance | undefined,
  defaultLocale: () => string,
): (id: string, locale: string) => HandleState | undefined {
  let warned = false;
  /** Whether `locale` renders the default words of a namespace that has no module per locale. */
  const carriedOnly = (state: HandleState | undefined, locale: string): state is HandleState => {
    if (warned || state === undefined || (state.loaders ?? state.bundled) !== undefined)
      return false;
    const linked = instance();
    return (
      locale !== defaultLocale() && linked !== undefined && Object.keys(linked.locales).length > 1
    );
  };
  return (id, locale) => {
    const state = stateOf(id);
    // Inline (a helper call is not folded) so production bundles drop the message.
    if (
      typeof process === "object" &&
      typeof Deno !== "object" &&
      process.env.NODE_ENV !== "production" &&
      carriedOnly(state, locale)
    ) {
      warned = true;
      console.warn(
        `[typedintl] Namespace "${state.id}" has only its "${defaultLocale()}" words, so ` +
          `"${locale}" renders them: its import was not compiled into a namespace with a ` +
          "module per locale (the typedintl bundler plugin, or Node's --import " +
          "@typedintl/cli/register, does that)",
      );
    }
    return state;
  };
}

/** What {@link deferredFallbacks} reads of the loaded namespaces. */
interface LoadedState {
  readonly instance: () => Instance | undefined;
  /** `locale\0id` of every namespace whose import ended (its words are merged right after). */
  readonly loaded: ReadonlySet<string>;
  /** Namespaces that loaded, by locale. */
  readonly paths: ReadonlyMap<string, ReadonlySet<string>>;
  readonly unloadedIn: (locale: string, id: string) => boolean;
}

/** See {@link Modules.deferredFallbacks}. */
function deferredFallbacks(
  { instance, loaded, paths, unloadedIn }: LoadedState,
  locale: string,
  namespace: string,
): readonly string[] {
  const linked = instance();
  if (linked === undefined) return [];
  const chain = linked.chainFor(locale);
  const deferred = chain.filter(
    (fallback) => fallback !== locale && unloadedIn(fallback, namespace),
  );
  if (deferred.length === 0) return [];
  const trees = chain
    .filter((candidate) => loaded.has(`${candidate}\0${namespace}`))
    .map((candidate) => linked.read(candidate, namespace));
  for (const [other, names] of paths) {
    if (chain.includes(other) || !names.has(namespace)) continue;
    if (!holds(trees, linked.read(other, namespace))) return deferred;
  }
  return [];
}

/**
 * `Modules.isComplete`: whether a read of `namespace` in `locale` gets its words. A namespace's
 * words can be read once they are imported (`loaded`) and merged into the instance: between the
 * end of an import and the merge, a read still gets the fallback locale's. `merged` holds those
 * found merged, so the catalog is read once per namespace and locale, not on every render.
 */
function createIsComplete(
  sets: { readonly loaded: ReadonlySet<string>; readonly merged: Set<string> },
  instance: () => Instance | undefined,
  stateIn: (namespace: string, locale: string) => HandleState | undefined,
  sourceIn: (state: HandleState, locale: string) => string | undefined,
): Modules["isComplete"] {
  const { loaded, merged } = sets;
  const readable = (locale: string, namespace: string): boolean => {
    const key = `${locale}\0${namespace}`;
    if (merged.has(key)) return true;
    if (!loaded.has(key) || instance()?.read(locale, namespace) === undefined) return false;
    merged.add(key);
    return true;
  };
  return (locale, namespace) => {
    if (readable(locale, namespace)) return true;
    const state = stateIn(namespace, locale);
    // Unknown (not defined yet) is not complete: its module may still evaluate (hydration).
    if (state === undefined) return false;
    // Words carried by the handle (no plugin) join the default locale when it is read: no load.
    if (state.loaders === undefined) return true;
    // A locale without a module of it renders its fallback's words, which must have loaded.
    const source = sourceIn(state, locale);
    if (source === undefined) return true;
    // A bundled namespace's main language is in the code, merged with no load: its words are
    // read, not its loads.
    if (state.join !== undefined) return instance()?.read(source, namespace) !== undefined;
    return source !== locale && readable(source, namespace);
  };
}

function createModules(
  instance: () => Instance | undefined,
  defaultLocale: () => string,
  policy: FallbackPolicy,
): Modules {
  /** `locale\0id` of every namespace merged into the instance. */
  const loaded = new Set<string>();
  /** Namespaces that loaded, by locale. */
  const paths = new Map<string, Set<string>>();
  const sourceIn = (state: HandleState, locale: string): string | undefined =>
    sourceOfState(instance(), state, locale, defaultLocale());
  const stateIn = createStateReader(instance, defaultLocale);
  const merged = new Set<string>();
  const isComplete = createIsComplete({ loaded, merged }, instance, stateIn, sourceIn);
  const load: CatalogLoader = async (locale, namespace) => {
    if (namespace === undefined) return {};
    const state = stateIn(namespace, locale);
    if (state === undefined) return undefined;
    const words = await carriedOr(state, locale, defaultLocale());
    if (!isObj(words)) return undefined;
    if (locale === defaultLocale()) rememberDefaultWords(state, words);
    loaded.add(`${locale}\0${namespace}`);
    addTo(paths, locale, namespace, MAX_PATHS);
    return words;
  };
  const unloadedIn = (locale: string, id: string): boolean => isUnloaded(loaded, locale, id);
  /** Misses whose namespaces were complete, by locale: a page's misses repeat every render. */
  const settled = new Map<string, Set<string>>();
  const needs = new Map<string, Map<string, readonly string[]>>();
  return {
    load,
    isComplete,
    sourceOf: (locale, namespace) => {
      const state = stateOf(namespace);
      return (state === undefined ? undefined : sourceIn(state, locale)) ?? locale;
    },
    unloadedNamespace: (locale, key) => {
      if (settled.get(locale)?.has(key) === true) return undefined;
      const id = idOfKey(key);
      if (unloadedIn(locale, id)) return [locale, id];
      const linked = instance();
      for (const fallback of linked?.chainFor(locale) ?? []) {
        if (fallback === locale || policy.loadsWith(locale, fallback)) continue;
        if (unloadedIn(fallback, id)) return [fallback, id];
      }
      addTo(settled, locale, key, DEFAULT_CACHE_SIZE);
      return undefined;
    },
    fallbacksFor: (locale, namespace) => {
      const known = needs.get(locale)?.get(namespace);
      if (known !== undefined) return known;
      const linked = instance();
      if (linked === undefined) return undefined;
      const out = fallbackNamespaces(linked, locale, namespace, isComplete);
      if (out === undefined) return undefined;
      rememberNeeds(needs, locale, namespace, out);
      return out;
    },
    deferredFallbacks: (locale, namespace) =>
      deferredFallbacks({ instance, loaded, paths, unloadedIn }, locale, namespace),
    known: isLoadable,
    loadedPaths: (locale) => [...(paths.get(locale) ?? [])],
    drop: (id) => {
      const locales: string[] = [];
      for (const [locale, names] of paths) {
        if (!names.delete(id)) continue;
        locales.push(locale);
        loaded.delete(`${locale}\0${id}`);
        merged.delete(`${locale}\0${id}`);
        instance()?.forget(locale, id);
        needs.get(locale)?.delete(id);
      }
      forgetBundled(instance(), id);
      settled.clear();
      return locales;
    },
  };
}

/** A failed render-time load is retried after this long (a failing chunk does not storm). */
const RETRY_MS = 1000;

/** Render-time loads: `useTranslations` suspensions and `t()` misses of unloaded namespaces. */
interface Hooks {
  /**
   * A promise while `namespace` still has to load for `locale`; once it loaded, the promise of that
   * load (fulfilled, for a render that suspended on it and replays), else `undefined`.
   */
  readonly ensure: (locale: string, namespace: string) => Promise<void> | undefined;
  /** Starts (or joins) the load of `namespace` in `locale`. */
  readonly request: (locale: string, namespace: string) => Promise<void>;
  /** The running load that brings words `namespace` in `locale` still misses, else `undefined`. */
  readonly loading: (locale: string, namespace: string) => Promise<void> | undefined;
  /**
   * Starts (or joins) what a render of `namespace` in `locale` waits for: the load of the locale
   * whose module serves it (its first fallback with one, for a locale that has none), so a load
   * started ahead (`import()`, the page's list) is the one the render joins.
   */
  readonly start: (locale: string, namespace: string) => Promise<void>;
  readonly onMissing: (
    report: (event: MissingTranslationEvent) => void,
  ) => (event: MissingTranslationEvent) => void;
  readonly missing: (
    behavior: MissingBehavior | undefined,
  ) => (event: MissingTranslationEvent) => string;
}

/** `Hooks.missing`: `notice` the miss, then answer as `createIntl` would (its default included). */
const missingAfter =
  (notice: (event: MissingTranslationEvent) => unknown): Hooks["missing"] =>
  (behavior = defaultMissing()) =>
  (event) => {
    notice(event);
    return resolveMissing(behavior, event);
  };

function warnRenderLoad(locale: string, namespace: string): void {
  // A server render has nothing to start a namespace ahead (no chunk request to join, no page that
  // carried the words): waiting for the load is its normal way, so only a browser is warned.
  // Inline (a helper call is not folded) so production bundles drop the message.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production" &&
    isBrowser()
  ) {
    warnOnce(
      `[typedintl] Namespace "${namespace}" (${locale}) started loading during render: nothing ` +
        "imported it ahead (the module that renders with it, or an import() the plugin saw)",
    );
  }
}

/**
 * A miss that loads its namespace, said once per message in development. In its own locale: a read
 * before the load (code outside React, or a `t.scope(other)` no hook waited for), which renders the
 * key until it ends. In a fallback (the browser defers them): one key the locale lacks downloads
 * the fallback's whole namespace.
 */
function warnMissLoad(event: MissingTranslationEvent, locale: string, namespace: string): void {
  // Inline (a helper call is not folded) so production bundles drop the messages.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  ) {
    warnOnce(
      locale === event.locale
        ? `[typedintl] "${event.key}" was read before namespace "${namespace}" (${locale}) ` +
            "loaded; outside React, await loadWithWords, i18n.preload or intl.loadNamespace first"
        : `[typedintl] "${event.locale}" lacks "${event.key}": it loads namespace ` +
            `"${namespace}" in "${locale}" (translate it, or set preloadFallbacks)`,
    );
  }
}

/** The key of the load that serves `namespace` in `locale`: its source locale's. */
const sourceKey = (modules: Pick<Modules, "sourceOf">, locale: string, namespace: string): string =>
  `${modules.sourceOf(locale, namespace)}\0${namespace}`;

/** `pending` when a render or a route waits for it: a load that brings words still missing. */
const unlessAgain = (
  again: WeakSet<Promise<void>>,
  pending: Promise<void> | undefined,
): Promise<void> | undefined => (pending !== undefined && again.has(pending) ? undefined : pending);

/** Starts the load of the unloaded namespace a miss belongs to, and names it. */
const missLoader =
  (modules: Modules, request: Hooks["request"]) =>
  (event: MissingTranslationEvent): string | undefined => {
    const unloaded =
      event.reason === undefined ? modules.unloadedNamespace(event.locale, event.key) : undefined;
    if (unloaded === undefined) return undefined;
    const [locale, namespace] = unloaded;
    warnMissLoad(event, locale, namespace);
    request(locale, namespace).catch(() => undefined);
    return namespace;
  };

function createHooks(
  modules: Modules,
  instance: () => Instance | undefined,
  onRenderLoad: (locale: string, namespace: string) => void,
): Hooks {
  const ensuring = new Map<string, Promise<void>>();
  /**
   * The last load of each key once it finished, marked fulfilled as React reads a promise: a render
   * that suspended on it and replays (a load that ends within a tick) is handed the same promise.
   */
  const settled = new Map<string, Promise<void>>();
  /** Loads of words that were complete already (a locale switch's, of what is mounted). */
  const again = new WeakSet<Promise<void>>();
  const failedAt = new Map<string, number>();
  /** Snapshot at the last `not-loaded` report, by `locale\0namespace`: one report per change. */
  const reported = new Map<string, number>();
  /**
   * The loads of bundled namespaces that failed, by `locale\0namespace`. Such a load ends as one
   * that brought words does (the main language's are there), and no render waits for it again:
   * an offline page does not show its fallback at every retry.
   */
  const lost = new Set<string>();
  const request = (locale: string, namespace: string): Promise<void> => {
    const key = `${locale}\0${namespace}`;
    const at = failedAt.get(key);
    if (at !== undefined && Date.now() - at >= RETRY_MS) {
      ensuring.delete(key);
      failedAt.delete(key);
    }
    let pending = ensuring.get(key);
    const intl = instance()?.intl;
    if (pending === undefined && intl !== undefined) {
      const loading: Promise<void> = intl.loadNamespace(namespace, locale).then(
        () => {
          ensuring.delete(key);
          if (settled.size >= MAX_PATHS) settled.clear();
          settled.set(key, Object.assign(loading, { status: "fulfilled" }));
          return undefined;
        },
        (error: unknown) => {
          failedAt.set(key, Date.now());
          if (stateOf(namespace)?.join === undefined) throw error;
          lost.add(key);
        },
      );
      pending = loading;
      if (modules.isComplete(locale, namespace)) again.add(loading);
      if (ensuring.size >= MAX_PATHS) {
        ensuring.clear();
        failedAt.clear();
      }
      ensuring.set(key, pending);
    }
    return pending ?? Promise.resolve();
  };
  const notLoaded = missLoader(modules, request);
  const awaited = (key: string): Promise<void> | undefined => unlessAgain(again, ensuring.get(key));
  return {
    request,
    start: (locale, namespace) => request(modules.sourceOf(locale, namespace), namespace),
    loading: (locale, namespace) => awaited(sourceKey(modules, locale, namespace)),
    ensure: (locale, namespace) => {
      // A name no module defined has nothing to wait for (a string scope, read as a plain key).
      if (!modules.known(namespace)) return undefined;
      const key = sourceKey(modules, locale, namespace);
      // Loaded by another path (a route's reads) while the render's load settles: replay with it.
      if (modules.isComplete(locale, namespace)) return settled.get(key) ?? awaited(key);
      // Words the page carried load with no request: nothing loads during the render.
      if (!ensuring.has(key) && seeded()?.has(key) !== true) onRenderLoad(locale, namespace);
      const pending = request(modules.sourceOf(locale, namespace), namespace);
      return lost.has(key) ? undefined : pending;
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
    missing: missingAfter(notLoaded),
  };
}

/** The namespaces mounted `useTranslations` calls read, counted per call. */
function createMounted(): {
  readonly retain: (namespace: string) => () => void;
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

/**
 * Hooks shared with `useTranslations` (`Symbol.for`: the same in every bundle copy).
 * `view[ENSURE](namespace)` is a promise while the namespace still loads for the view's locale
 * (once loaded, the fulfilled promise of its last load, if any).
 */
const ENSURE = Symbol.for("typedintl.ensure");
/** `view[RETAIN](namespace)` marks a namespace a mounted `useTranslations` reads. */
const RETAIN = Symbol.for("typedintl.retain");
/**
 * `intl[EXPECT](locale, ids)`: the namespaces a server render used, from the page. Loads the
 * defined ones (resolving once they loaded) and each other one as soon as its module defines it.
 */
export const EXPECT = Symbol.for("typedintl.expect");
/** `view[PREPARE](locale)`: start what a switch to `locale` loads (see `LocaleSwitch.prepare`). */
const PREPARE = Symbol.for("typedintl.prepareLocale");
const DERIVED = [Symbol.for("typedintl.pinLocale"), Symbol.for("typedintl.withTimeZone")];

const isView = (value: unknown): value is ErasedIntl => isObj(value) && isFn(value["getLocale"]);

/** What the views of an instance add to `createIntl`'s. */
interface ViewHooks {
  readonly ensure: Hooks["ensure"];
  readonly retain: (namespace: string) => () => void;
  readonly setLocale: (locale: string) => Promise<void>;
  readonly prepare: (locale: string) => void;
  readonly preloadNamespaces: (locale: string, namespaces: readonly unknown[]) => Promise<void>;
  readonly expect: (locale: string, ids: readonly unknown[]) => Promise<void>;
}

/** `createIntl`'s views with the runtime's hooks, each wrapped once (see `forLocale`). */
function wrapViews(hooks: ViewHooks): (view: ErasedIntl) => ErasedIntl {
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
    descriptors[ENSURE] = {
      value: (namespace: string) => hooks.ensure(view.getLocale(), namespace),
    };
    descriptors[RETAIN] = { value: hooks.retain };
    descriptors[EXPECT] = { value: hooks.expect };
    descriptors[PREPARE] = { value: hooks.prepare };
    descriptors["setLocale"] = { ...descriptors["setLocale"], value: hooks.setLocale };
    descriptors["preloadLocale"] = {
      ...descriptors["preloadLocale"],
      value: (locale: string, wanted?: readonly unknown[]): Promise<void> => {
        const base = view.preloadLocale(locale);
        return wanted === undefined
          ? base
          : base.then(() => hooks.preloadNamespaces(locale, wanted));
      },
    };
    out = Object.defineProperties({ ...view }, descriptors);
    wrapped.set(view, out);
    return out;
  };
  return wrap;
}

/** Tracking by instance, for {@link createNamespaceSet} (`./set.ts`). */
export const tracked = new WeakMap<
  object,
  {
    readonly modules: Modules;
    readonly policy: FallbackPolicy;
    /** The locales a read in `locale` falls back through, itself first. */
    readonly chainFor: (locale: string) => readonly string[];
  }
>();

const isBrowser = (): boolean => typeof window !== "undefined";

/**
 * Loads `id` in `locales` for a route's reads, `undefined` when nothing is left to wait for.
 * Fallbacks as a render has them: a server's load holds them, a browser's defers them. Of words
 * that are complete, only a load that brings words still missing is waited for.
 */
function loadPicked(
  hooks: Pick<Hooks, "loading" | "start">,
  modules: Pick<Modules, "isComplete">,
  id: string,
  locales: readonly string[],
): Promise<void> | undefined {
  const loads = locales.flatMap((target) => {
    const loading = modules.isComplete(target, id)
      ? hooks.loading(target, id)
      : hooks.start(target, id);
    return loading === undefined ? [] : [loading];
  });
  return loads.length === 0 ? undefined : Promise.all(loads).then(() => undefined);
}

/**
 * Starts loads in the browser as namespaces are asked for ahead (`import()`) or expected by the
 * page (each as soon as its module defines it): in the page's locale once it is known (a locale
 * switch, a render, or the server's list), queued until then so a visitor of another locale does
 * not download the default's words first.
 */
function createStarter(
  hooks: Pick<Hooks, "loading" | "start">,
  modules: Pick<Modules, "drop" | "isComplete">,
  getLocale: () => string,
  choice: { readonly all: () => readonly string[]; readonly fallback: string },
): NamespaceWatcher & {
  readonly settle: (locale: string) => void;
  readonly expect: (locale: string, ids: readonly string[]) => Promise<void>;
} {
  let locale: string | undefined;
  // From the start, what loads without a render: in the page's locale, once it is known.
  const queued = new Set<string>(registry().eager);
  /** Resolves once the page's locale is known (made when a load queues for it), and its resolve. */
  let known: Promise<string> | undefined;
  let settleKnown: ((locale: string) => void) | undefined;
  /** Expected by the page but not defined yet: id → locales. */
  const expected = new Map<string, Set<string>>();
  const start = (id: string): Promise<void> => {
    if (locale === undefined) {
      if (queued.size < MAX_PATHS) queued.add(id);
      // Under Vitest, a caller waiting for the words (`loadWithWords`) gets them in the active
      // locale now: a test with no provider and no `setLocale` never knows the page's. Still queued,
      // so the page's locale loads too once it is. A browser waits for it (hydration sets it), so a
      // visitor of another locale never downloads the default's first. Inline (a helper call is not
      // folded) so production bundles drop it.
      if (
        typeof process !== "undefined" &&
        process.env.NODE_ENV !== "production" &&
        awaitedInTest()
      ) {
        return hooks.start(getLocale(), id);
      }
      known ??= new Promise<string>((resolve) => {
        settleKnown = resolve;
      });
      return known.then((settled) => hooks.start(settled, id));
    }
    const loading = hooks.start(locale, id);
    loading.catch(() => undefined);
    return loading;
  };
  return {
    define: (state) => {
      const locales = expected.get(state.id);
      if (locales === undefined) return;
      expected.delete(state.id);
      for (const target of locales) hooks.start(target, state.id).catch(() => undefined);
    },
    preload: (state) => (isBrowser() ? start(state.id) : undefined),
    replace: (state) => {
      dropCarried(state.id);
      for (const target of modules.drop(state.id)) {
        hooks.start(target, state.id).catch(() => undefined);
      }
    },
    load: (state, pick) =>
      loadPicked(hooks, modules, state.id, pick(choice.all(), getLocale(), choice.fallback)),
    settle: (next) => {
      if (locale === next) return;
      locale = next;
      for (const id of queued) hooks.start(next, id).catch(() => undefined);
      queued.clear();
      settleKnown?.(next);
      settleKnown = undefined;
      known = undefined;
    },
    expect: (target, ids) => {
      const loads: Promise<void>[] = [];
      for (const id of ids) {
        if (registry().byId.has(id)) {
          loads.push(hooks.start(target, id));
          continue;
        }
        let locales = expected.get(id);
        if (locales === undefined) {
          if (expected.size >= MAX_PATHS) continue;
          expected.set(id, (locales = new Set()));
        }
        locales.add(target);
      }
      // `getLocale` is read so a hydrating page with no list still settles on the active locale.
      locale ??= getLocale();
      return Promise.all(loads).then(() => undefined);
    },
  };
}

/** Removes the watcher of an instance that was collected (made on first use: tree-shaken). */
let unwatch: FinalizationRegistry<NamespaceWatcher> | undefined;

/**
 * Watch the realm's namespaces for an instance without keeping it alive: the registry is on
 * `globalThis`, so a watcher it held strongly would keep every instance ever created (a test's,
 * a server module a dev server evaluated again) and keep loading for it. Once the instance is
 * collected its watcher leaves the registry.
 */
function watchWeakly(target: NamespaceWatcher): void {
  const ref = new WeakRef(target);
  const watchers = registry().watchers;
  const forward =
    <TResult>(pick: (live: NamespaceWatcher) => (state: HandleState) => TResult) =>
    (state: HandleState): TResult | undefined => {
      const live = ref.deref();
      if (live !== undefined) return pick(live)(state);
      watchers.delete(watcher);
      return undefined;
    };
  const watcher: NamespaceWatcher = {
    define: forward((live) => live.define),
    preload: forward((live) => live.preload),
    replace: forward((live) => live.replace),
    load: (state, pick) => {
      const live = ref.deref();
      if (live !== undefined) return live.load?.(state, pick);
      watchers.delete(watcher);
      return undefined;
    },
  };
  watchers.add(watcher);
  unwatch ??= new FinalizationRegistry((collected) => {
    registry().watchers.delete(collected);
  });
  unwatch.register(target, watcher);
}

/** Keys of namespace arguments: handles resolve through the instance, names pass through. */
const keysOf = (intl: ErasedIntl, values: readonly unknown[]): string[] => {
  const keyOf: unknown = Reflect.get(intl, Symbol.for("typedintl.namespaceKey"));
  return values
    .slice(0, MAX_PATHS)
    .map((namespace) => (isFn(keyOf) ? String(keyOf(namespace)) : String(namespace)));
};

const noRead: Instance["read"] = () => undefined;
const noForget: Instance["forget"] = () => undefined;

/** What {@link createLocaleSwitch} needs from `namespaceSource`. */
interface LocaleSwitchDeps {
  readonly base: Instance["intl"];
  readonly starter: ReturnType<typeof createStarter>;
  readonly hooks: Pick<Hooks, "request" | "start">;
  readonly modules: Modules;
  readonly mounted: ReturnType<typeof createMounted>;
  readonly options: NamespaceRuntimeOptions;
  readonly isKnown: (locale: string) => boolean;
  /** Its `switching`, read at each switch, is told the locale asked for (the base is not told). */
  readonly asked: { readonly switching?: ((locale: string) => void) | undefined } | undefined;
}

/** An instance's locale switch: `setLocale`, and `prepare`, which starts its loads alone. */
interface LocaleSwitch {
  readonly setLocale: (locale: string) => Promise<void>;
  /**
   * Starts loading what a switch to `locale` loads, without switching: `<IntlProvider locale>`
   * calls it when it renders in a new locale (a link to another locale's URL), so the render joins
   * those loads instead of starting them. Once per locale until the instance switches; nothing on
   * a server, whose instance serves every request.
   */
  readonly prepare: (locale: string) => void;
}

/**
 * `setLocale` for an instance: load the namespaces the new locale needs first, so the switch does
 * not render keys. A newer switch supersedes an older one that is still loading.
 */
function createLocaleSwitch({
  base,
  starter,
  hooks,
  modules,
  mounted,
  options,
  isKnown,
  asked,
}: LocaleSwitchDeps): LocaleSwitch {
  let switches = 0;
  /** The locale `prepare` started last, until a switch. */
  let prepared: string | undefined;
  // Through the render hooks' loads (`start`): a render in `locale` meanwhile joins them.
  const loadFor = (locale: string, current: string): Promise<unknown> => {
    const names = options.localeSwitch === "loaded" ? undefined : mounted.namespaces();
    return Promise.allSettled(
      // And what loads without a render: an error page of the new locale has its words too.
      [...(names ?? modules.loadedPaths(current)), ...(registry().eager ?? [])].map(
        async (name) => {
          await hooks.start(locale, name);
          // The browser defers fallbacks to a miss; a switch loads those the locale's words
          // need now, so the first render in it shows no key.
          const fallbacks =
            modules.fallbacksFor(locale, name) ?? modules.deferredFallbacks(locale, name);
          await Promise.all(fallbacks.map((fallback) => hooks.request(fallback, name)));
        },
      ),
    );
  };
  return {
    setLocale: async (locale) => {
      asked?.switching?.(locale);
      const id = ++switches;
      prepared = undefined;
      const current = base.getLocale();
      if (locale !== current && isKnown(locale)) {
        starter.settle(locale);
        await loadFor(locale, current);
        if (id !== switches) return undefined;
      }
      await base.setLocale(locale);
      if (id === switches) starter.settle(base.getLocale());
      return undefined;
    },
    prepare: (locale) => {
      const current = base.getLocale();
      if (!isBrowser() || locale === prepared || locale === current || !isKnown(locale)) return;
      prepared = locale;
      loadFor(locale, current).catch(() => undefined);
    },
  };
}

/** Fallbacks load with their locale's namespaces on a server or when preloaded; the browser defers them. */
function fallbackPolicy(preload: boolean): FallbackPolicy {
  return {
    loadsWith:
      preload || !isBrowser() ? () => true : (locale, fallback) => isParent(locale, fallback),
    records: !preload,
  };
}

/**
 * The `load` source of an app whose namespaces are its catalog modules (`defineI18n` without
 * `messages`): each namespace's words load per locale through its handle. No base catalog loads:
 * every locale is ready, and namespaces load on demand.
 *
 * @internal
 */
export function namespaceSource(
  locales: readonly string[],
  defaultLocale: string,
  options: NamespaceRuntimeOptions = {},
): ResolvedSource {
  let linked: Instance | undefined;
  const instance = (): Instance | undefined => linked;
  const policy = fallbackPolicy(options.preloadFallbacks === true);
  const modules = createModules(instance, () => defaultLocale, policy);
  const hooks = createHooks(modules, instance, options.onRenderLoad ?? warnRenderLoad);
  const mounted = createMounted();
  const catalogs: Record<string, Record<string, unknown>> = {};
  for (const locale of locales) catalogs[locale] = {};
  return {
    catalogs,
    locales,
    load: modules.load,
    create: (intlOptions, syntax, outer) => {
      const { onMissing, fallbackLocale } = intlOptions;
      const known = intlOptions.locales;
      let read = noRead;
      let forget = noForget;
      const base = createIntlWith(
        onMissing
          ? { ...intlOptions, onMissing: hooks.onMissing(onMissing) }
          : { ...intlOptions, missing: hooks.missing(intlOptions.missing) },
        syntax,
        {
          loadsFallback: policy.loadsWith,
          reader: (reader) => {
            read = reader;
          },
          forgetter: (forgetter) => {
            forget = forgetter;
          },
        },
      );
      const choice = { all: () => Object.keys(known), fallback: defaultLocale };
      const starter = createStarter(hooks, modules, base.getLocale, choice);
      const intl = wrapViews({
        // `setLocale`, and `prepare` (a render in a new locale starts its loads).
        ...createLocaleSwitch({
          base,
          starter,
          hooks,
          modules,
          mounted,
          options,
          isKnown: (locale) => Object.hasOwn(known, locale),
          asked: outer,
        }),
        ensure: (locale, namespace) => {
          starter.settle(locale);
          return hooks.ensure(locale, namespace);
        },
        retain: mounted.retain,
        preloadNamespaces: async (locale, names) => {
          await Promise.all(keysOf(base, names).map((name) => base.loadNamespace(name, locale)));
        },
        expect: (locale, ids) => {
          starter.settle(locale);
          return starter.expect(locale, [...keysOf(base, ids), ...(registry().eager ?? [])]);
        },
      })(base);
      linked = {
        intl: base,
        chainFor: createChainResolver(known, fallbackLocale, intlOptions.defaultLocale),
        locales: known,
        read: (locale, path) => read(locale, path),
        forget: (locale, namespace) => {
          forget(locale, namespace);
        },
      };
      watchWeakly(starter);
      tracked.set(intl, { modules, policy, chainFor: linked.chainFor });
      return intl;
    },
  };
}

/** Whether `value` is a namespace handle. */
export const isNamespace = (value: unknown): boolean => handleState(value) !== undefined;

/**
 * The `load` of an app whose namespaces are its catalog modules: `useTranslations(checkout)` is
 * typed by the import it is given, and each namespace loads its words per locale through it. Its
 * own entry point, so an app with a whole catalog does not ship this runtime.
 *
 * @example
 * ```ts
 * import { namespaces } from "@typedintl/core/namespace";
 *
 * export const i18n = defineI18n({ config, load: namespaces() });
 * ```
 */
export function namespaces(options: NamespaceRuntimeOptions = {}): NamespacesSource {
  return {
    kind: "typedintl/namespaces",
    resolve: (locales, defaultLocale) => namespaceSource(locales, defaultLocale, options),
  };
}
