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
 * registers. From the page: an instance merges the words as it does any it was not told to trust,
 * without unsafe keys, and so does `bundledWords`.
 */
function carriedModule(locale: string, id: string): unknown {
  for (const entry of registry().carried ?? []) {
    const byId = Object.hasOwn(entry, locale) ? entry[locale] : undefined;
    const found: unknown = isObj(byId) && Object.hasOwn(byId, id) ? byId[id] : undefined;
    const pair: readonly unknown[] = Array.isArray(found) ? found : [];
    const [words, compiled] = pair;
    if (isObj(words)) return { default: words, [COMPILED]: compiled };
  }
  return undefined;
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
 *   file's. The store loads them in the page's locale and in the locale of a switch before it
 *   happens, and a render in a locale whose words have not come waits for them.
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
    const found = isObj(module) ? wordsOfModule({ default: module["default"] }) : undefined;
    if (!isObj(found)) {
      throw new TypeError(
        `[typedintl] "${id}" has no words in ${locale}: the default export of its file is not an object`,
      );
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A catalog module's words
    words[locale] = found as CatalogObject;
    if (isObj(module) && module[COMPILED] !== undefined) compiled[locale] = module[COMPILED];
  };
  for (const [locale, module] of Object.entries(modules)) add(locale, module);
  let loaders: Record<string, () => Promise<unknown>> | undefined;
  if (lazy !== undefined) {
    loaders = {};
    // The main language's too, as a load that is done: the store reads every locale one way.
    for (const [locale, module] of Object.entries(modules)) {
      loaders[locale] = () => Promise.resolve(module);
    }
    for (const [locale, load] of Object.entries(lazy)) {
      // One load for every instance of the page; one that failed is tried again when asked.
      // The words the page carried, when it did, in place of a request.
      let loading: Promise<unknown> | undefined;
      loaders[locale] = () =>
        (loading ??= load(carriedModule(locale, id)).then(
          (module) => {
            add(locale, module);
            return module;
          },
          (error: unknown) => {
            loading = undefined;
            throw error;
          },
        ));
    }
  }
  // Defined anew each time it evaluates, unlike a namespace that loads: its words are here, and may
  // differ with the same files (a module one of them imports changed).
  const state: HandleState = {
    id,
    loaders,
    words: words[locales[0] ?? ""] ?? {},
    bundled: { locales, words, compiled },
    // With loaders too: the main language's words are read at once, with no load.
    join: (...store) => join(id, ...store),
  };
  const shared = registry();
  shared.byId.set(id, state);
  if (loaders === undefined) shared.eager?.delete(id);
  else if (shared.eager?.has(id) !== true) {
    // The stores load it in the page's locale: those to come, and those that are there.
    (shared.eager ??= new Set()).add(id);
    for (const watcher of shared.watchers) watcher.preload(state)?.catch(() => undefined);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The marker exists only in the type system
  return makeHandle(state) as BundledNamespace<never>;
}

const records = new WeakMap<object, Readonly<Record<string, object>>>();

/** A locale's words: the main language's, under its parents' (furthest first), under its own. */
function wordsIn({ locales, words }: BundledWords, locale: string): object {
  const main: object = words[locales[0] ?? ""] ?? {};
  const chain = [locale, ...parentLocales(locale, (parent) => Object.hasOwn(words, parent))];
  let merged = main;
  for (const candidate of chain.toReversed()) {
    const own = words[candidate];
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
  const read = new Map<string, readonly [loaded: number, words: object]>();
  for (const locale of bundled.locales) {
    Object.defineProperty(record, locale, {
      enumerable: true,
      get: () => {
        const loaded = Object.keys(bundled.words).length;
        let found = read.get(locale);
        if (found?.[0] !== loaded) {
          found = [loaded, wordsIn(bundled, locale)];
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
 * page brings its own locale's with it, and another locale's load when the app switches to it
 * (the switch waits for them). This is plain data and cannot wait: an entry whose locale has not
 * loaded is the main language's words. Read an entry when it is needed (`copy[locale]`), not once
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
