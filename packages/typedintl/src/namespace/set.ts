import { isFn } from "@typedintl/shared";
import type { Namespace } from "../core/types.js";
import { type DehydratedNamespaces, isName, type StreamedNamespaces } from "./hydrate.js";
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
   *
   * @returns JSON-safe `{ [locale]: ids }`.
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

  dehydrate(): DehydratedNamespaces {
    if (this.fallbacks && this.modules !== undefined) this.addFallbacks(this.modules);
    const state: Record<string, readonly string[]> = {};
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
  const keysOf = (namespaces: readonly unknown[]): string[] =>
    namespaces.map((namespace) => (isFn(keyOf) ? String(keyOf(namespace)) : String(namespace)));
  const isLoaded = (locale: string, namespaces: readonly unknown[]): boolean =>
    i18n.isLocale(locale) &&
    modules !== undefined &&
    keysOf(namespaces).every((id) => modules.isComplete(locale, id));
  const dehydrate = (): DehydratedNamespaces => recorder.dehydrate();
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
          dehydrate();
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
