import { isFn, isObj } from "@typedintl/shared";
import type { CatalogObject, Namespace } from "./types.js";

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
  /** What the plugin built the loaders from (a hash of the catalog files), when it says. */
  readonly revision?: string | undefined;
}

/** @internal */
export const HANDLE: unique symbol = Symbol.for("typedintl.namespace");

/** Reacts to namespaces as they register, are used, or are asked for ahead of time. */
export interface NamespaceWatcher {
  /** A module defined the namespace (its handle module evaluated). */
  readonly define: (state: HandleState) => void;
  /** A module that renders with the namespace evaluated. */
  readonly use: (state: HandleState) => void;
  /** Code about to load (`import()`) asked for the namespace; load it in the active locale. */
  readonly preload: (state: HandleState) => void;
  /** A namespace was defined again (hot update): drop what was loaded of it. */
  readonly replace: (state: HandleState) => void;
}

/** @internal */
export interface Registry {
  readonly byId: Map<string, HandleState>;
  /** Ids of namespaces a module that renders with them evaluated. */
  readonly used: Set<string>;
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
  const created: Registry = { byId: new Map(), used: new Set(), watchers: new Set() };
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

function makeHandle(state: HandleState): Namespace<never> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The words type exists only in the type system
  return Object.freeze(
    Object.defineProperty({ kind: KIND }, HANDLE, { value: state }),
  ) as unknown as Namespace<never>;
}

/**
 * Declare the default-locale catalog of a namespace: `export default defineMessages({ ... })` in
 * its catalog module (`locales/checkout/en.ts`). The import is the namespace, passed by value:
 * `useTranslations(checkout)` types `t` from its words, and the words cannot be read off it
 * (`checkout.title` is a type error), because under the `typedintl()` plugin the import is a handle
 * that loads the words of the active locale. Without the plugin (a test, a script) the handle
 * carries these words, so English renders with no load. Other locales stay plain objects:
 * `export default { ... } satisfies LocaleShape<typeof en>`. No `as const` is needed.
 *
 * @param words - The messages, as they would be written in a catalog.
 * @returns The namespace.
 * @example
 * ```ts
 * // locales/checkout/en.ts
 * import { defineMessages } from "@typedintl/core";
 * export default defineMessages({ title: "Checkout", total: "Total: {amount, number}" });
 *
 * // checkout.tsx
 * import checkout from "./locales/checkout/en";
 * const t = useTranslations(checkout);
 * ```
 */
export function defineMessages<const TWords extends CatalogObject>(
  words: TWords,
): Namespace<TWords> {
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
 * Marks a namespace as used by a module that just evaluated (the plugin calls it in the module an
 * import of the catalog resolves to). Returns the namespace.
 *
 * @param namespace - A namespace.
 * @returns `namespace`.
 */
export function startNamespace<TNamespace>(namespace: TNamespace): TNamespace {
  const state = handleState(namespace);
  if (state !== undefined) {
    const shared = registry();
    if (!shared.used.has(state.id)) {
      shared.used.add(state.id);
      for (const watcher of shared.watchers) watcher.use(state);
    }
  }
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
    if (state !== undefined) for (const watcher of shared.watchers) watcher.preload(state);
  }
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
