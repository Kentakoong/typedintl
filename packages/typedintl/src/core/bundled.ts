import { isObj, mergeObj, parentLocales } from "@typedintl/shared";
import {
  type BundledWords,
  deepFreeze,
  handleState,
  type HandleState,
  makeHandle,
  registry,
  wordsOfModule,
} from "./namespace.js";
import type {
  BundledNamespace,
  CatalogObject,
  LocaleShape,
  Namespace,
  RegisteredLocale,
} from "./types.js";

/** The definitions each instance's catalogs hold the words of, by id. */
const joined = new WeakMap<object, Map<string, HandleState>>();

/** The export of a words module that holds what its loader registers (`@typedintl/cli`). */
const COMPILED = "__typedintl_compiled";

/** Puts a bundled namespace's words into an instance, as if every locale had loaded them. */
function join(
  id: string,
  ...[catalogs, done, locales]: Parameters<NonNullable<HandleState["join"]>>
): boolean {
  // The current definition: a module a dev server has not run again holds the one before.
  const state = registry().byId.get(id);
  if (state?.bundled === undefined) return false;
  let held = joined.get(catalogs);
  if (held === undefined) joined.set(catalogs, (held = new Map<string, HandleState>()));
  if (held.get(id) === state) return false;
  held.set(id, state);
  for (const [locale, words] of Object.entries(state.bundled.words)) {
    catalogs.set(locale, { ...catalogs.get(locale), [id]: words });
  }
  // A locale without a file has nothing to wait for either: its fallbacks' words are here. One
  // whose words have not loaded (a browser build) is not done: the store loads it.
  for (const locale of Object.keys(locales)) {
    if (state.loaders?.[locale] === undefined || Object.hasOwn(state.bundled.words, locale)) {
      done.add(`${locale}\0${id}`);
    }
  }
  return true;
}

/**
 * The module a page carried for namespace `id` in `locale`, as its words and what its file
 * registers. From the page (the states `hydrateNamespaces` was given, where a locale's list may
 * hold them): an instance merges the words as it does any it was not told to trust, without
 * unsafe keys, and so does `bundledWords`.
 */
function carriedModule(locale: string, id: string): Record<string, unknown> | undefined {
  // After its `onLoadError`.
  for (const state of registry().carried?.slice(1) ?? []) {
    for (const list of isObj(state) ? Object.values(state) : []) {
      for (const entry of Array.isArray(list) ? list : []) {
        const byId: unknown = isObj(entry) && Object.hasOwn(entry, locale) ? entry[locale] : 0;
        const found: unknown = isObj(byId) && Object.hasOwn(byId, id) ? byId[id] : undefined;
        const pair: readonly unknown[] = Array.isArray(found) ? found : [];
        const [words, compiled] = pair;
        if (isObj(words)) return { default: words, [COMPILED]: compiled };
      }
    }
  }
  return undefined;
}

/** The words of a catalog module: its default export alone. */
const wordsOf = (module: unknown): CatalogObject | undefined => {
  const found = isObj(module) ? wordsOfModule({ default: module["default"] }) : undefined;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A catalog module's words
  return isObj(found) ? (found as CatalogObject) : undefined;
};

/** Asks every store of the realm to drop what it loaded of a namespace, and load it again. */
const reload = (state: HandleState): void => {
  for (const watcher of registry().watchers) watcher.replace(state);
};

/**
 * What starts the load of a locale's words, for each bundled namespace of a browser build. They
 * are there for what renders when nothing can load (an error page, a `missing` callback), which
 * nothing reads before it is needed: so they load in every locale the app loads a namespace in.
 */
const together = new Set<(locale: string) => void>();

/** Same well-known symbol as `namespace/runtime.ts`: words a page carried, by `locale\0id`. */
const SEEDED = Symbol.for("typedintl.seeded");

/** The realm's stores of carried words that are listened to. */
const heard = new WeakSet<object>();

/**
 * Listens to what the stores of the realm load. A store asks the realm's carried words for each
 * namespace it is about to load, by `locale\0id` (`carriedOr` in `namespace/runtime.ts`, whose
 * `get` comes before every load: this depends on it, and a test of `bundled-words.test.ts` fails
 * if a load skips it): at a page's hydration, and for what is on screen when the app switches
 * locale, before the switch happens. The bundled namespaces then
 * start loading in that locale too, without holding anything back: by the time an error page
 * renders in the new locale its words are there. Here, and not in a store, so an app without a
 * bundled namespace of a browser build has no code for it.
 */
function hearLoads(): void {
  const found: unknown = Reflect.get(globalThis, SEEDED);
  const carried = found instanceof Map ? found : new Map<string, unknown>();
  if (carried !== found) Object.defineProperty(globalThis, SEEDED, { value: carried });
  if (heard.has(carried)) return;
  heard.add(carried);
  const get = carried.get.bind(carried);
  carried.get = (key: unknown): unknown => {
    const end = typeof key === "string" ? key.indexOf("\0") : -1;
    if (typeof key === "string" && end > 0) {
      // A page that hydrated since a file failed hears of it now: its own loads come through
      // here. Its `onLoadError` may throw, which is not this load's failure.
      try {
        tell();
      } catch {
        // Told.
      }
      for (const start of together) start(key.slice(0, end));
    }
    return get(key);
  };
}

/** What a locale's file is taken as when it could not load: its fallbacks' words are read. */
const NO_WORDS = { default: {} };

/** Failed files nothing was told of yet: no page had given an `onLoadError` when they failed. */
const untold: (readonly [error: unknown, failure: object])[] = [];

/**
 * Tells the page's `onLoadError` (`hydrateNamespaces`) of the failed files it has not heard of,
 * those that failed before it was there too. One at a time: what it throws is the caller's to
 * handle, and the rest are told with the next load. For a file's load (`own`, its failure), only
 * a throw about that file is: one about a file that failed earlier ends the telling, and is not
 * this load's failure.
 */
function tell(own?: object): void {
  const report = registry().carried?.[0];
  if (typeof report !== "function") return;
  for (let failure = untold.shift(); failure; failure = untold.shift()) {
    try {
      Reflect.apply(report, undefined, failure);
    } catch (error) {
      if (own && failure !== own) return;
      throw error;
    }
  }
}

/**
 * The loaders of a browser build's bundled namespace, as a store takes them: each other locale's
 * words load as any namespace's do, so a render in a locale whose words have not come waits for
 * them. A load that failed ends with no words of the locale: its fallbacks' show, the main
 * language's last, and nothing waits again. The failure goes to the page's `onLoadError`
 * (`hydrateNamespaces`), once until a load succeeds, and waits for one where no page gave it yet.
 * The file is asked for again once the browser is back online, each time the app loads a
 * namespace in its locale, and as it loads one in another locale, then at most once a second,
 * the wait doubling up to a minute while the file keeps failing; when it came, the stores load
 * the namespace anew.
 *
 * @param id - The namespace's id.
 * @param lazy - What loads each other locale's module (see {@link defineBundled}).
 * @param add - Keeps a module's words as the locale's.
 * @param state - The namespace as the stores see it, once it is defined.
 * @returns The loaders.
 */
function loadersOf(
  id: string,
  lazy: Readonly<Record<string, (carried?: unknown) => Promise<unknown>>>,
  add: (locale: string, module: unknown) => void,
  state: () => HandleState,
): Record<string, () => Promise<unknown>> {
  const loaders: Record<string, () => Promise<unknown>> = {};
  const retries: (() => void)[] = [];
  for (const [locale, load] of Object.entries(lazy)) {
    // One load for every instance of the page. The words the page carried, when it did, in
    // place of a request.
    let loading: Promise<unknown> | undefined;
    let waiting = false;
    /** A load failed, and none succeeded since: the stores hold the main language's words. */
    let failed = false;
    /** What waits for an `onLoadError` to tell of the failure. */
    let queued: (typeof untold)[number] | undefined;
    /** No load of another locale asks again before `until`: 1 s, doubling up to a minute. */
    let wait = 500;
    let until = 0;
    const again = (): void => {
      waiting = false;
      read().catch(() => undefined);
    };
    const lost = (error: unknown): unknown => {
      loading = undefined;
      if (!waiting && typeof addEventListener === "function") {
        waiting = true;
        addEventListener("online", again, { once: true });
      }
      // Once for each run of failures, to the page's `onLoadError` (`hydrateNamespaces`), now
      // or once a page gives one: what it throws fails the load, as it stops a page's hydration.
      if (!failed && untold.length < 64) {
        untold.push((queued = [error, { locale, namespaces: [id] }]));
      }
      failed = true;
      until = Date.now() + (wait = Math.min(wait * 2, 6e4));
      tell(queued ?? NO_WORDS);
      return NO_WORDS;
    };
    const read = (): Promise<unknown> =>
      (loading ??= load(carriedModule(locale, id))
        .then((module) => {
          add(locale, module);
          // The stores took the main language's words for these: they load the namespace anew.
          if (failed) {
            failed = false;
            wait = 500;
            // Nothing heard of the failure yet: there is none to tell of now.
            const at = queued === undefined ? -1 : untold.indexOf(queued);
            if (at >= 0) untold.splice(at, 1);
            reload(state());
          }
          return module;
        })
        .catch(lost));
    loaders[locale] = read;
    retries.push(() => {
      if (failed && Date.now() >= until) read().catch(() => undefined);
    });
  }
  together.add((locale) => {
    if (Object.hasOwn(loaders, locale)) loaders[locale]?.().catch(() => undefined);
    // With it, every file that failed, whatever its locale: one the loaded locale falls back to
    // (the app's `fallbackLocale`) is among them, and nothing here knows which. Not at every
    // load: a file that keeps failing is asked for less and less often (`until`).
    for (const retry of retries) retry();
  });
  hearLoads();
  return loaders;
}

/**
 * The namespace the `typedintl()` plugins put in place of an import of a catalog module that
 * default-exports `defineMessages({ ... }, { bundled: true })`. Not written by hand.
 *
 * @param id - The namespace's id.
 * @param locales - Every locale of the app and of the namespace's project, the main language first.
 * @param modules - Each locale's catalog module, for the locales that have one (in a browser
 *   build, the main language's alone).
 * @param lazy - In a browser build, what loads each other locale's catalog module: the browser
 *   holds the words of the page's locale, not every locale's. Each is given the module a page
 *   carried for the locale, when one did (`hydrateNamespaces`), and answers with it or with the
 *   file's. A store loads them as it loads any namespace: a page names the ones it carried, a
 *   switch loads those on screen, and a render in a locale whose words have not come waits, for
 *   as long as the request takes. With them it loads the locales the locale falls back to (the
 *   app's `fallbackLocale`), which no missing key would ask for: the main language's words are
 *   there.
 * @returns The namespace.
 */
export function defineBundled(
  id: string,
  locales: readonly string[],
  modules: Readonly<Record<string, unknown>>,
  lazy?: Readonly<Record<string, (carried?: unknown) => Promise<unknown>>>,
): BundledNamespace<never> {
  const words: Record<string, CatalogObject> = {};
  const compiled: Record<string, unknown> = {};
  const add = (locale: string, module: unknown): void => {
    // The default export alone: a file without one is a mistake, not a file of other words.
    const found = wordsOf(module);
    if (found === undefined) {
      throw new TypeError(
        `[typedintl] "${id}" has no words in ${locale}: the default export of its file is not an object`,
      );
    }
    words[locale] = found;
    if (isObj(module) && module[COMPILED] !== undefined) compiled[locale] = module[COMPILED];
  };
  for (const [locale, module] of Object.entries(modules)) add(locale, module);
  const main = locales[0] ?? "";
  // Defined anew each time it evaluates, unlike a namespace that loads: its words are here, and may
  // differ with the same files (a module one of them imports changed).
  const state: HandleState = {
    id,
    loaders: undefined,
    words: words[main] ?? {},
    bundled: { locales, words, compiled },
    join: (...store) => join(id, ...store),
  };
  const shared = registry();
  if (lazy === undefined) {
    shared.byId.set(id, state);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The marker exists only in the type system
    return makeHandle(state) as BundledNamespace<never>;
  }
  // To a store, a namespace that loads in every locale but the main one, whose words the
  // import joins to an instance at once (`join`, which a store's state does not have).
  const loaded: HandleState = {
    id,
    loaders: loadersOf(id, lazy, add, () => loaded),
    words: undefined,
    bundled: { locales, words, compiled, carried: (locale) => wordsOf(carriedModule(locale, id)) },
  };
  shared.byId.set(id, loaded);
  // The stores that are there load it in the page's locale, ahead of a render.
  for (const watcher of shared.watchers) watcher.preload(loaded)?.catch(() => undefined);
  // The import names every locale that has words, the main language too.
  const every = { [main]: () => Promise.resolve(modules[main]), ...loaded.loaders };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The marker exists only in the type system
  return makeHandle({
    ...state,
    loaders: every,
    bundled: loaded.bundled,
  }) as BundledNamespace<never>;
}

const records = new WeakMap<object, Readonly<Record<string, object>>>();

/** A locale's words: the main language's, under its parents' (furthest first), under its own. */
function wordsIn({ locales, words, carried }: BundledWords, locale: string): object {
  const main: object = words[locales[0] ?? ""] ?? {};
  // A locale that has not loaded (a browser build): what a page carried of it.
  const read = (from: string): CatalogObject | undefined =>
    Object.hasOwn(words, from) ? words[from] : carried?.(from);
  const chain = [locale, ...parentLocales(locale, (parent) => read(parent) !== undefined)];
  let merged = main;
  for (const candidate of chain.toReversed()) {
    const own = read(candidate);
    if (own !== undefined && own !== merged) merged = mergeObj({ ...merged }, own);
  }
  return merged;
}

/** Every locale's words (see {@link wordsIn}). */
function recordOf(bundled: BundledWords): Readonly<Record<string, object>> {
  const record: Record<string, object> = {};
  for (const locale of bundled.locales) record[locale] = wordsIn(bundled, locale);
  // In production too, unlike loaded words: plain data handed out, which every request of a server
  // and every translator of the namespace reads.
  deepFreeze(record, 0);
  return record;
}

/**
 * Every locale's words of a namespace whose locales load (a browser build): each entry is read
 * when asked for, from the locales that loaded by then.
 */
function liveRecordOf(bundled: BundledWords): Readonly<Record<string, object>> {
  const record: Record<string, object> = {};
  /** What each locale's entry was, and how many locales had loaded then. */
  const read = new Map<string, readonly [loaded: number, words: object, page: unknown]>();
  for (const locale of bundled.locales) {
    Object.defineProperty(record, locale, {
      enumerable: true,
      get: () => {
        // Read again once another locale loaded, or another page's state came.
        const page = registry().carried;
        const loaded = Object.keys(bundled.words).length + (page?.length ?? 0) * 1e6;
        let found = read.get(locale);
        if (found?.[0] !== loaded || found[2] !== page) {
          found = [loaded, wordsIn(bundled, locale), page];
          deepFreeze(found[1], 0);
          read.set(locale, found);
        }
        return found[1];
      },
    });
  }
  return Object.freeze(record);
}

/**
 * The words of a bundled namespace (`defineMessages({ ... }, { bundled: true })`) in every locale, as
 * plain data, synchronously: for what renders when nothing can load (an error page outside the
 * provider, a chunk that failed) and for a `missing` callback. No i18n instance is needed, so it
 * works at the top of a module and in the options `defineI18n` is given. Messages are as written,
 * placeholders included. A locale without a file of its own has its parents' words (`de` for
 * `de-CH`), then the main language's; so has a key a regional file leaves out.
 *
 * A server holds every locale's words. A browser build holds the main language's, a server-rendered
 * page brings its own locale's with it, and another locale's load when a component reads the
 * namespace in it or the app asks (`intl.loadNamespace(namespace)`), and as the app loads any
 * namespace in that locale (a switch to it, which does not wait). This is plain data and cannot
 * wait: an entry whose locale has not loaded, or whose file could not be fetched, is the main
 * language's words. Read an entry when it is needed (`copy[locale]`), not once
 * at the top of a module; a translator (`useTranslations(namespace)`) waits for the words instead.
 *
 * The bundler plugin (Node's `--import @typedintl/cli/register`) puts the words there. Without it
 * the import holds the main language's words only, and this throws rather than answer with those.
 *
 * @param namespace - A bundled namespace (the import of its main-language module).
 * @returns Its words by locale.
 * @example
 * ```ts
 * import fatal from "#locales/fatal"; // defineMessages({ ... }, { bundled: true })
 * const copy = bundledWords(fatal);
 * document.body.textContent = copy[locale].title;
 * ```
 */
export function bundledWords<TWords>(
  namespace: BundledNamespace<TWords>,
): Readonly<Record<RegisteredLocale, LocaleShape<TWords>>> {
  const state = handleState(namespace satisfies Namespace);
  // The current definition: a module a dev server has not run again holds the one before.
  const current = state && (registry().byId.get(state.id) ?? state);
  const bundled = current?.bundled ?? state?.bundled;
  if (bundled === undefined) {
    throw new TypeError(
      // `undefined` when a language file of the namespace imports the caller, through others or not.
      `[typedintl] bundledWords(): ${
        state
          ? `"${state.id}" was not compiled with every locale's words (its file needs defineMessages(words, { bundled: true }), and the import the plugin)`
          : "got no namespace (an import cycle?)"
      }`,
    );
  }
  let record = records.get(bundled);
  if (record === undefined) {
    record = current?.loaders === undefined ? recordOf(bundled) : liveRecordOf(bundled);
    records.set(bundled, record);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The words `TranslationOf` checked, by locale
  return record as Readonly<Record<RegisteredLocale, LocaleShape<TWords>>>;
}
