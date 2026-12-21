import { isFn, isObj } from "@typedintl/shared";
import { registry } from "../core/namespace.js";
import type { Namespace } from "../core/types.js";
import {
  type CarriedWords,
  type DehydratedNamespaces,
  isName,
  pageLocale,
  type StreamedNamespaces,
} from "./hydrate.js";
import { MAX_PATHS, type Modules, tracked } from "./runtime.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

/** What a namespace set reads of a `defineI18n()` result. */
export interface NamespaceSetI18n<TLocale extends string = string> {
  readonly intl: object;
  preload(
    this: void,
    locale: TLocale,
    options?: { readonly namespaces?: readonly (Namespace | string)[] | undefined },
  ): Promise<unknown>;
  isLocale(this: void, value: unknown): boolean;
}

/** The namespaces one request (one server render) used, for the page to hydrate with. */
export interface NamespaceSet<TLocale extends string = string> {
  /**
   * Loads namespaces in `locale` and records them for {@link NamespaceSet.dehydrate}. When every
   * one has loaded already (a warm server, the usual request), it records them and returns
   * `undefined`: no promise, nothing to wait for. A route loader can return it as it is.
   *
   * @param locale - A supported locale.
   * @param namespaces - Namespaces (imports of their default-locale catalog modules).
   * @returns `undefined` when they had all loaded, else a promise that resolves once they have.
   */
  preload(this: void, locale: TLocale, namespaces: readonly Namespace[]): Promise<void> | undefined;
  /**
   * Whether the locale has every one of the namespaces already, whoever loaded them. Starts no load
   * and records nothing.
   *
   * @param locale - A supported locale.
   * @param namespaces - Namespaces.
   * @returns `true` when a `preload` of them would load nothing.
   */
  isLoaded(this: void, locale: TLocale, namespaces: readonly Namespace[]): boolean;
  /**
   * Records a namespace this request rendered with. `<IntlProvider namespaceSet={set}>` calls it
   * for each `useTranslations(namespace)`.
   *
   * @param locale - The rendered locale (others are skipped).
   * @param namespace - The namespace's id.
   */
  record(this: void, locale: string, namespace: string): void;
  /**
   * The namespaces recorded so far, by locale (the page's locale first), with the fallback
   * namespaces the page needs: send them with the page and pass them to `hydrateNamespaces`.
   * Each locale's list ends with the words of the app's bundled namespaces in that locale, in its
   * parent languages and in the app's `fallbackLocale`, where they are not the main language's
   * (which a browser's code holds): the browser then requests no file for them. The page's locale has a list even when nothing was recorded in it, where
   * the request says which it is (`runWithLocale`, or the router integration's `locale`).
   *
   * @returns JSON-safe `{ [locale]: [...ids, words?] }`.
   */
  dehydrate(this: void): DehydratedNamespaces;
  /**
   * {@link NamespaceSet.dehydrate} now, as `preloaded`, and as `rendered` a promise of what the set
   * records from now until `finished` settles (for a framework that serializes page state before
   * it renders, as TanStack Start does).
   *
   * @param finished - Settles once the page rendered.
   * @returns The namespaces so far, and a promise of the ones recorded after them.
   */
  dehydrateUntil(this: void, finished: PromiseLike<unknown>): StreamedNamespaces;
}

/** One request's recorded namespaces of one locale, in order. */
interface Recorded {
  readonly list: string[];
  readonly names: Set<string>;
  /** Names whose fallbacks `dehydrate` still has to check. */
  unchecked: string[];
}

const warnAtCap = (): void => {
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  ) {
    console.warn(
      `[typedintl] createNamespaceSet() recorded ${MAX_PATHS} namespaces: the rest are not ` +
        "sent with the page (create one set per request)",
    );
  }
};

class Recorder {
  readonly recorded = new Map<string, Recorded>();

  constructor(
    private readonly i18n: NamespaceSetI18n,
    private readonly modules: Modules | undefined,
    private readonly fallbacks: boolean,
  ) {}

  record(locale: string, namespaces: readonly string[]): void {
    if (!this.i18n.isLocale(locale)) return;
    const entry = this.entryOf(locale);
    for (const namespace of namespaces) {
      if (entry.list.length >= MAX_PATHS) {
        warnAtCap();
        return;
      }
      if (entry.names.has(namespace) || this.modules?.known(namespace) === false) continue;
      entry.names.add(namespace);
      entry.list.push(namespace);
      if (this.fallbacks) entry.unchecked.push(namespace);
    }
  }

  dehydrate(): Record<string, (string | CarriedWords)[]> {
    if (this.fallbacks && this.modules !== undefined) this.addFallbacks(this.modules);
    const state: Record<string, (string | CarriedWords)[]> = {};
    for (const [locale, entry] of this.recorded) state[locale] = entry.list.slice();
    return state;
  }

  /** Records the same namespace of each fallback whose words the locale's module lacks. */
  private addFallbacks(modules: Modules): void {
    const pending: [string, string][] = [];
    for (const [locale, entry] of this.recorded) {
      const names = entry.unchecked;
      entry.unchecked = [];
      for (const namespace of names) {
        for (const fallback of modules.fallbacksFor(locale, namespace) ?? []) {
          pending.push([fallback, namespace]);
        }
      }
    }
    for (const [locale, namespace] of pending) this.record(locale, [namespace]);
    for (const entry of this.recorded.values()) entry.unchecked = [];
  }

  private entryOf(locale: string): Recorded {
    let entry = this.recorded.get(locale);
    if (entry === undefined) {
      entry = { list: [], names: new Set(), unchecked: [] };
      this.recorded.set(locale, entry);
    }
    return entry;
  }
}

/**
 * Adds, to each locale's list of `state`, the bundled namespaces that have words in that locale,
 * in a parent of it (`de` for `de-CH`) or in `fallback` (the app's `fallbackLocale`), other than
 * the main language, which the browser's code holds: their names, so the browser loads them before it hydrates, and then those words, so
 * that load requests no file. Every bundled namespace the server holds: one is there for what
 * renders when nothing can load (an error page), which no request reads until it fails.
 */
function carryBundled(state: Record<string, (string | CarriedWords)[]>, fallback: unknown): void {
  const sent = new Set<string>();
  for (const [locale, list] of Object.entries(state)) {
    const carried: Record<string, Record<string, readonly [object, unknown?]>> = {};
    // The locale, then each parent (`de-CH`, `de`), then the app's `fallbackLocale`: the browser
    // loads a bundled namespace in each of them, as the server reads it.
    const files: string[] = [];
    for (let file = locale; file !== ""; file = file.slice(0, Math.max(file.lastIndexOf("-"), 0))) {
      files.push(file);
    }
    if (typeof fallback === "string") files.push(fallback);
    for (const { id, bundled } of registry().byId.values()) {
      if (bundled === undefined) continue;
      for (const file of files) {
        const words = Object.hasOwn(bundled.words, file) ? bundled.words[file] : undefined;
        if (words === undefined || file === bundled.locales[0]) continue;
        if (!list.includes(id)) list.push(id);
        const key = `${file}\0${id}`;
        if (sent.has(key)) continue;
        sent.add(key);
        (carried[file] ??= {})[id] = Object.hasOwn(bundled.compiled, file)
          ? [words, bundled.compiled[file]]
          : [words];
      }
    }
    if (Object.keys(carried).length > 0) list.push(carried);
  }
}

const NAMESPACE_KEY = Symbol.for("typedintl.namespaceKey");

/**
 * `set[SET_INFO]`: how a route's reads find the locales of a set's instance (`./reads.ts`), on a
 * set found in a router context (`Symbol.for`: the same in every bundle copy).
 *
 * @internal
 */
export const SET_INFO = Symbol.for("typedintl.namespaceSet");

/** What {@link SET_INFO} holds. @internal */
export interface SetInfo {
  readonly isLocale: (value: unknown) => value is string;
  /** The instance's active locale (a server's default one: a request renders in its own). */
  readonly active: () => string | undefined;
  /** Its default locale. */
  readonly fallback?: unknown;
}

/**
 * Track the namespaces one request uses, so the server sends the list with the page and the
 * browser loads exactly those before hydrating. Create one per request (in the router context);
 * pass it to `<IntlProvider namespaceSet={set}>` so each `useTranslations(namespace)` records its
 * namespace. Nothing lists namespaces ahead: the render records what it read.
 *
 * @param i18n - The `defineI18n()` result.
 * @returns The request's set.
 * @example
 * ```ts
 * const namespaces = createNamespaceSet(i18n);
 * const router = createRouter({ routeTree, context: { namespaces } });
 * setupNamespaceHydration(router, { i18n, namespaces });
 * ```
 */
export function createNamespaceSet<TLocale extends string>(
  i18n: NamespaceSetI18n<TLocale>,
): NamespaceSet<TLocale> {
  const tracking = tracked.get(i18n.intl);
  const modules = tracking?.modules;
  const recorder = new Recorder(i18n, modules, tracking?.policy.records === true);
  const { recorded } = recorder;
  const keyOf: unknown = Reflect.get(i18n.intl, NAMESPACE_KEY);
  // What `defineI18n` was given (`Symbol.for`: the same in every bundle copy).
  const setup: unknown = Reflect.get(i18n, Symbol.for("typedintl.i18nSetup"));
  const keysOf = (namespaces: readonly unknown[]): string[] =>
    namespaces.map((namespace) => (isFn(keyOf) ? String(keyOf(namespace)) : String(namespace)));
  const isLoaded = (locale: string, namespaces: readonly unknown[]): boolean =>
    i18n.isLocale(locale) &&
    modules !== undefined &&
    keysOf(namespaces).every((id) => modules.isComplete(locale, id));
  const dehydrate = (): DehydratedNamespaces => {
    const state = recorder.dehydrate();
    // The page's locale too, where the request or its router says it: a page that read only
    // bundled namespaces recorded none.
    const page: unknown = pageLocale(set);
    if (typeof page === "string" && i18n.isLocale(page)) state[page] ??= [];
    carryBundled(state, isObj(setup) ? setup["fallbackLocale"] : undefined);
    return state;
  };
  const getLocale: unknown = Reflect.get(i18n.intl, "getLocale");
  const info: SetInfo = {
    isLocale: (value): value is string => typeof value === "string" && i18n.isLocale(value),
    active: () => {
      const locale: unknown = isFn(getLocale) ? getLocale() : undefined;
      return typeof locale === "string" ? locale : undefined;
    },
    fallback: Reflect.get(i18n, "defaultLocale"),
  };
  const set: NamespaceSet<TLocale> = {
    preload: (locale, namespaces) => {
      const ids = keysOf(namespaces);
      if (isLoaded(locale, namespaces)) {
        recorder.record(locale, ids);
        return undefined;
      }
      return i18n.preload(locale, { namespaces: ids }).then(() => {
        recorder.record(locale, ids);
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
      const sent = new Map<string, number>();
      for (const [locale, entry] of recorded) sent.set(locale, entry.list.length);
      const rendered = Promise.resolve(finished)
        .then(
          () => undefined,
          () => undefined,
        )
        .then(() => {
          recorder.dehydrate();
          const late: Record<string, readonly string[]> = {};
          for (const [locale, entry] of recorded) {
            const from = sent.get(locale) ?? 0;
            if (entry.list.length > from) late[locale] = entry.list.slice(from);
          }
          return late;
        });
      return { preloaded, rendered };
    },
  };
  Object.defineProperty(set, SET_INFO, { value: info });
  return set;
}
