import { isFn, isObj } from "@typedintl/shared";
import type { BundledNamespace, CatalogObject, Namespace } from "./types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

/**
 * The words of a bundled namespace (`./bundled.ts`), in every locale.
 *
 * @internal
 */
export interface BundledWords {
  /** Every locale of the app and of the namespace's project, the main language first. */
  readonly locales: readonly string[];
  /** The words of each locale that has a file. */
  readonly words: Readonly<Record<string, CatalogObject>>;
}

/**
 * A namespace handle's state, under {@link HANDLE} (`Symbol.for`: the same in every bundle copy).
 * `words`: the default-locale messages, when the module was imported as it is (no bundler plugin).
 * `loaders`: one lazy module per locale, when the `typedintl()` plugin resolved the import.
 *
 * @internal
 */
export interface HandleState {
  /** Stable across server and browser builds under the plugin; `#<n>` for a handle without one. */
  id: string;
  readonly loaders: Readonly<Record<string, () => Promise<unknown>>> | undefined;
  readonly words: CatalogObject | undefined;
  /** Every locale's words, when the plugin bundled them with the code that imports the namespace. */
  readonly bundled?: BundledWords | undefined;
  /**
   * Puts the bundled words into an instance, as loaded (once): its catalogs, its loads that are done
   * (`locale\0namespace`), and its locales. Positional, since every app ships the call. `true`
   * when it changed the catalogs.
   */
  readonly join?:
    | ((
        catalogs: Map<string, Readonly<Record<string, unknown>>>,
        done: Set<string>,
        locales: object,
      ) => boolean)
    | undefined;
  /** What the plugin built the loaders from (a hash of the catalog files), when it says. */
  readonly revision?: string | undefined;
}

/** @internal */
export const HANDLE: unique symbol = Symbol.for("typedintl.namespace");

/** Reacts to namespaces as they register, are used, or are asked for ahead of time. */
export interface NamespaceWatcher {
  /** A module defined the namespace (its handle module evaluated). */
  readonly define: (state: HandleState) => void;
  /**
   * Code about to load (`import()`) asked for the namespace; load it in the active locale. Returns
   * the load it started or joined (once the page's locale is known), else `undefined`.
   */
  readonly preload: (state: HandleState) => Promise<void> | undefined;
  /** A namespace was defined again (hot update): drop what was loaded of it. */
  readonly replace: (state: HandleState) => void;
  /**
   * Code about to run reads the namespace (a route's loader or head): load it, in the locales
   * `pick` chooses from the instance's locales, its active one and its default one, and resolve
   * once it loaded.
   * `undefined` when there is nothing to wait for.
   */
  readonly load?: (
    state: HandleState,
    pick: (locales: readonly string[], active: string, fallback: string) => readonly string[],
  ) => Promise<void> | undefined;
  /**
   * Code about to load or run reads namespaces it names only by their words files: read the
   * files, in the page's locale (or the locales `pick` chooses, as for `load`), and load each
   * namespace they hold, now when a module defined it already, else as soon as one does. Resolves
   * once those defined by then loaded; `undefined` when there is nothing to wait for.
   */
  readonly files?: (
    group: WordsGroupState,
    pick?: (locales: readonly string[], active: string, fallback: string) => readonly string[],
  ) => Promise<void> | undefined;
}

/**
 * The words files of some namespaces: what a build's entry holds of the namespaces its lazy code
 * reads, instead of each one's definition (see `wordsFiles`).
 *
 * @internal
 */
export interface WordsGroupState {
  /** Reads the files of `locale`: the ids of the namespaces whose words they hold. */
  readonly open: (locale: string) => Promise<readonly string[]>;
}

const GROUP = Symbol.for("typedintl.wordsGroup");

/** @internal */
export function makeGroup(state: WordsGroupState): object {
  return Object.freeze(Object.defineProperty({}, GROUP, { value: state }));
}

/**
 * The state of a words-files group, or `undefined` for any other value.
 *
 * @internal
 */
export function groupState(value: unknown): WordsGroupState | undefined {
  const state: unknown = isObj(value) ? Reflect.get(value, GROUP) : undefined;
  return isObj(state) && isFn(state["open"])
    ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only `makeGroup` writes the slot
      (state as unknown as WordsGroupState)
    : undefined;
}

/** @internal */
export interface Registry {
  readonly byId: Map<string, HandleState>;
  readonly watchers: Set<NamespaceWatcher>;
}

const REGISTRY = Symbol.for("typedintl.namespaces");

/**
 * The namespaces of this realm, shared by every copy of typedintl in it (a server bundle and a
 * linked package): ids are global, as module paths are.
 *
 * @internal
 */
export function registry(): Registry {
  const found: unknown = Reflect.get(globalThis, REGISTRY);
  if (isObj(found)) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only this module writes the slot
    return found as unknown as Registry;
  }
  const created: Registry = { byId: new Map(), watchers: new Set() };
  Object.defineProperty(globalThis, REGISTRY, { value: created });
  return created;
}

let anonymous = 0;

// `defineMessages` gives words and no loaders, `defineNamespace` loaders and no words.
const isHandleState = (value: unknown): value is HandleState =>
  isObj(value) &&
  typeof value["id"] === "string" &&
  (isObj(value["loaders"]) || isObj(value["words"]));

/**
 * The state of a namespace handle, or `undefined` for any other value.
 *
 * @internal
 */
export function handleState(value: unknown): HandleState | undefined {
  if (!isObj(value) && !isFn(value)) return undefined;
  const state: unknown = Reflect.get(value, HANDLE);
  return isHandleState(state) ? state : undefined;
}

const KIND = "typedintl/namespace";

/** @internal */
export function makeHandle(state: HandleState): Namespace<never> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The words type exists only in the type system
  return Object.freeze(
    Object.defineProperty({ kind: KIND }, HANDLE, { value: state }),
  ) as unknown as Namespace<never>;
}

/**
 * Declare a namespace: `export default defineMessages({ ... })` in its main language's file (the
 * config's default locale). Code imports the namespace by a name with no language (`#locales/checkout`,
 * one `imports` entry in `package.json` pointing at the main language's file), and the import is
 * the namespace, passed by value: `useTranslations(checkout)` types `t` from the main language's
 * words, which cannot be read off it (`checkout.title` is a type error), because under the
 * `typedintl()` plugin the import is a handle that loads the words of the active locale. Without
 * the plugin (a test, a script) the handle carries the main language's words. Every other language
 * file default-exports its words as a plain object checked against the main one with
 * `satisfies TranslationOf<typeof checkout>`: same keys, same placeholders and tags. No `as const`
 * is needed.
 *
 * `defineMessages({ ... }, { bundled: true })` builds every locale's words into the code that imports
 * the namespace, for words that must be there when nothing could load: an error page, a `missing`
 * callback. `bundledWords(ns)` (`@typedintl/core/namespace`) reads them as plain data. Each importer
 * ships every locale, so keep such a namespace small.
 *
 * @param words - The messages, as they would be written in a catalog.
 * @param options - `{ bundled: true }`, written as it is (the plugins read it from the source).
 * @returns The namespace.
 * @example
 * ```ts
 * // locales/checkout/en.ts
 * import { defineMessages } from "@typedintl/core";
 * export default defineMessages({ title: "Checkout", total: "Total: {amount, number}" });
 *
 * // locales/checkout/de.ts
 * import type { TranslationOf } from "@typedintl/core";
 * import type checkout from "#locales/checkout";
 * export default {
 *   title: "Kasse",
 *   total: "Summe: {amount, number}",
 * } satisfies TranslationOf<typeof checkout>;
 *
 * // checkout.tsx
 * import checkout from "#locales/checkout";
 * const t = useTranslations(checkout);
 * ```
 */
export function defineMessages<const TWords extends CatalogObject>(
  words: TWords,
): Namespace<TWords>;
export function defineMessages<const TWords extends CatalogObject>(
  words: TWords,
  options: { readonly bundled: true },
): BundledNamespace<TWords>;
export function defineMessages(words: CatalogObject): Namespace {
  if (!isObj(words))
    throw new TypeError("[typedintl] defineMessages() takes an object of messages");
  anonymous++;
  const state: HandleState = { id: `#${anonymous}`, loaders: undefined, words };
  registry().byId.set(state.id, state);
  return makeHandle(state);
}

/**
 * The namespace the `typedintl()` plugins put in place of a default-locale catalog import: an id
 * (the same in the server and browser builds) and a loader per locale. Not written by hand.
 *
 * @param id - The namespace's id.
 * @param loaders - `locale → () => import(<that locale's catalog module>)`.
 * @param revision - What the loaders were built from (a hash of the catalog files). A second
 *   definition of the same revision is the same namespace, not a hot update: Next.js evaluates the
 *   module once in its server-component graph and once in its server-rendering graph.
 * @returns The namespace (the same handle state for every module defining the id).
 */
export function defineNamespace(
  id: string,
  loaders: Readonly<Record<string, () => Promise<unknown>>>,
  revision?: string,
): Namespace<never> {
  const shared = registry();
  const known = shared.byId.get(id);
  if (revision !== undefined && known?.revision === revision) return makeHandle(known);
  const state: HandleState = { id, loaders, words: undefined, revision };
  shared.byId.set(id, state);
  // A hot update defines it again: loaded words of the old modules are stale.
  if (known !== undefined && known.loaders !== loaders) {
    for (const watcher of shared.watchers) watcher.replace(state);
  } else if (known === undefined) {
    for (const watcher of shared.watchers) watcher.define(state);
  }
  return makeHandle(state);
}

/**
 * The namespace an import of its catalog module resolves to (the plugin calls it in the module
 * that import resolves to). Evaluating a module starts no load: a module can evaluate long before
 * it renders (a route's loader sits in the entry of a file-routed app), so the page's list, the
 * `import()` that loads a module (hoisting) and the render itself start loads.
 *
 * @param namespace - A namespace.
 * @returns `namespace`.
 */
export function startNamespace<TNamespace>(namespace: TNamespace): TNamespace {
  return namespace;
}

/**
 * Starts loading namespaces in the active locale of every instance, ahead of the code that renders
 * with them: the plugin calls it beside each `import()` with the namespaces the imported module
 * reaches, so the words load with the chunk instead of after it. Does nothing on a server.
 *
 * @param namespaces - Namespaces.
 */
export function preloadNamespaces(namespaces: readonly unknown[]): void {
  const shared = registry();
  if (shared.watchers.size === 0) return;
  for (const namespace of namespaces) {
    const state = handleState(namespace);
    const group = state === undefined ? groupState(namespace) : undefined;
    if (group !== undefined) collecting?.groups.push(group);
    for (const watcher of shared.watchers) {
      let loading: Promise<void> | undefined;
      if (state !== undefined) loading = watcher.preload(state);
      else if (group !== undefined) loading = watcher.files?.(group);
      if (loading !== undefined) collecting?.loads.push(loading);
    }
  }
}

/**
 * The loads {@link preloadNamespaces} starts while {@link loadWithWords} runs its callback, and
 * the words files it was asked for.
 */
let collecting: { readonly loads: Promise<void>[]; readonly groups: WordsGroupState[] } | undefined;

/**
 * Whether a caller waits for the loads being started, under Vitest (`loadWithWords` running its
 * callback): they load in the active locale then, as a test may never know a page's locale.
 *
 * @internal
 */
export const awaitedInTest = (): boolean =>
  collecting !== undefined && globalThis.process?.env["VITEST"] !== undefined;

/**
 * Loads a module with `import()` and resolves once the words of the namespaces it reaches loaded
 * too, so code that runs right after (outside React: a callback, a web component) reads them.
 * The `typedintl()` plugins start those namespaces' loads beside each `import()` they see (they
 * hoist `preloadNamespaces([...])` into it); this waits for the loads that `load` started. In the
 * browser only, in the page's locale (once it is known; under Vitest, in the active one until then:
 * a test that renders no provider and sets no locale gets the default's); on a server, or without
 * the plugin, it is the `import()` alone (load words there with `i18n.preload(locale, { namespaces })`).
 *
 * @param load - `() => import("./module")`, written as is so the plugin sees the `import()`.
 * @returns The module, once its namespaces loaded; rejects when one fails to load.
 * @example
 * ```ts
 * const { chartTitle } = await loadWithWords(() => import("./chart"));
 * document.title = chartTitle(); // reads `t.scope(chart)`: loaded, not the key
 * ```
 */
export async function loadWithWords<TModule>(load: () => Promise<TModule>): Promise<TModule> {
  const started: NonNullable<typeof collecting> = { loads: [], groups: [] };
  const previous = collecting;
  collecting = started;
  let module: Promise<TModule>;
  try {
    module = load();
  } finally {
    collecting = previous;
  }
  const [loaded] = await Promise.all([module, ...started.loads]);
  // Namespaces named by their words files are defined by the module itself: their words, read
  // already, load now that it evaluated.
  if (started.groups.length > 0) {
    const defined: Promise<void>[] = [];
    for (const watcher of registry().watchers) {
      for (const group of started.groups) {
        const loading = watcher.files?.(group);
        if (loading !== undefined) defined.push(loading);
      }
    }
    await Promise.all(defined);
  }
  return loaded;
}

/** The default locale's words of a handle that loaded them (`Symbol.for`: one slot per realm). */
const DEFAULT_WORDS = Symbol.for("typedintl.defaultWords");

/**
 * Freezes loaded words, deeply, in development: every instance of a realm (each request of a
 * server) reads the same module objects, so a write to them (which would change what every other
 * request renders) throws there. Production leaves them as they are, as React does with props.
 *
 * @internal
 */
export function freezeWords<TValue>(value: TValue): TValue {
  // Inline (not `isDev()`) so production bundles drop the walk.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  )
    deepFreeze(value, 0);
  return value;
}

/**
 * Freezes an object, and every object and array in it.
 *
 * @internal
 */
export function deepFreeze(value: unknown, depth: number): void {
  // What is no object counts as frozen.
  if (!Object.isFrozen(value) && typeof value === "object" && depth <= 64) {
    for (const item of Object.values(Object.freeze(value) ?? {})) deepFreeze(item, depth + 1);
  }
}

/**
 * Keeps the default locale's words of a namespace the runtime loaded, for {@link defaultWords}.
 *
 * @internal
 */
export function rememberDefaultWords(state: HandleState, words: object): void {
  if (!Object.hasOwn(state, DEFAULT_WORDS)) {
    Object.defineProperty(state, DEFAULT_WORDS, { value: words });
  }
}

/**
 * The default locale's words of a namespace, as plain data, synchronously: for code outside the
 * runtime (a fatal error document, a 404, an email, a build script). Typed as the words, deeply
 * frozen.
 *
 * Synchronous when the words are in memory: a handle carries them when no bundler plugin compiled
 * its import (a Node script or service, as source or bundled by esbuild and the like with no typedintl
 * plugin; tests, Vitest without the plugin), and under the plugins (or Node's
 * `--import @typedintl/cli/register`), whose handles carry loaders only, once the default locale's
 * module of the namespace loaded in any instance of the realm. Load it first where it may not
 * have: `await i18n.preload(i18n.defaultLocale, { namespaces: [checkout] })` (at startup for an
 * error page, in the handler on a server). Throws when the words are not in memory.
 *
 * @param namespace - A namespace (the import of its default-locale module).
 * @returns Its default-locale words.
 * @example
 * ```ts
 * import errors from "#locales/errors";
 * await i18n.preload(i18n.defaultLocale, { namespaces: [errors] });
 * renderFatalPage(defaultWords(errors).fatal.title);
 * ```
 */
export function defaultWords<TWords>(namespace: Namespace<TWords>): TWords {
  const state = handleState(namespace);
  const words: unknown = state && (state.words ?? Reflect.get(state, DEFAULT_WORDS));
  if (!isObj(words)) {
    throw new TypeError(
      `[typedintl] defaultWords(): "${state?.id}" has not loaded its default locale (preload it)`,
    );
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The words of the handle's type, frozen
  return freezeWords(words) as TWords;
}

/**
 * The words of a loaded catalog module: its default export, unwrapped from `defineMessages`.
 *
 * @internal
 */
export function wordsOfModule(module: unknown): unknown {
  const value = isObj(module) && "default" in module ? module["default"] : module;
  const state = handleState(value);
  return state === undefined ? value : state.words;
}
