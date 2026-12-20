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
  // A locale without a file has nothing to wait for either: its fallbacks' words are here.
  for (const locale of Object.keys(locales)) done.add(`${locale}\0${id}`);
  return true;
}

/**
 * The namespace the `typedintl()` plugins put in place of an import of a catalog module that
 * default-exports `defineMessages({ ... }, { bundled: true })`. Not written by hand.
 *
 * @param id - The namespace's id.
 * @param locales - Every locale of the app and of the namespace's project, the main language first.
 * @param modules - Each locale's catalog module, for the locales that have one.
 * @returns The namespace.
 */
export function defineBundled(
  id: string,
  locales: readonly string[],
  modules: Readonly<Record<string, unknown>>,
): BundledNamespace<never> {
  const words: Record<string, CatalogObject> = {};
  for (const [locale, module] of Object.entries(modules)) {
    // The default export alone: a file without one is a mistake, not a file of other words.
    const found = isObj(module) ? wordsOfModule({ default: module["default"] }) : undefined;
    if (!isObj(found)) {
      throw new TypeError(
        `[typedintl] "${id}" has no words in ${locale}: the default export of its file is not an object`,
      );
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A catalog module's words
    words[locale] = found as CatalogObject;
  }
  // Defined anew each time it evaluates, unlike a namespace that loads: its words are here, and may
  // differ with the same files (a module one of them imports changed).
  const state: HandleState = {
    id,
    loaders: undefined,
    words: words[locales[0] ?? ""] ?? {},
    bundled: { locales, words },
    join: (...store) => join(id, ...store),
  };
  registry().byId.set(id, state);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The marker exists only in the type system
  return makeHandle(state) as BundledNamespace<never>;
}

const records = new WeakMap<object, Readonly<Record<string, object>>>();

/** Every locale's words: the main language's, under its parents' (furthest first), under its own. */
function recordOf({ locales, words }: BundledWords): Readonly<Record<string, object>> {
  const main: object = words[locales[0] ?? ""] ?? {};
  const record: Record<string, object> = {};
  for (const locale of locales) {
    const chain = [locale, ...parentLocales(locale, (parent) => Object.hasOwn(words, parent))];
    let merged = main;
    for (const candidate of chain.toReversed()) {
      const own = words[candidate];
      if (own !== undefined && own !== merged) merged = mergeObj({ ...merged }, own);
    }
    record[locale] = merged;
  }
  // In production too, unlike loaded words: plain data handed out, which every request of a server
  // and every translator of the namespace reads.
  deepFreeze(record, 0);
  return record;
}

/**
 * The words of a bundled namespace (`defineMessages({ ... }, { bundled: true })`) in every locale, as
 * plain data, synchronously: for what renders when nothing can load (an error page outside the
 * provider, a chunk that failed) and for a `missing` callback. No i18n instance is needed, so it
 * works at the top of a module and in the options `defineI18n` is given. Messages are as written,
 * placeholders included. A locale without a file of its own has its parents' words (`de` for
 * `de-CH`), then the main language's; so has a key a regional file leaves out.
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
  const bundled = state && (registry().byId.get(state.id)?.bundled ?? state.bundled);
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
  if (record === undefined) records.set(bundled, (record = recordOf(bundled)));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The words `TranslationOf` checked, by locale
  return record as Readonly<Record<RegisteredLocale, LocaleShape<TWords>>>;
}
