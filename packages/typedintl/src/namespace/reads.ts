import { isFn, isObj, own } from "@typedintl/shared";
import { groupState, type HandleState, handleState, registry } from "../core/namespace.js";
import type { Namespace } from "../core/types.js";
import { SET_INFO, type SetInfo } from "./set.js";

// A route's code that runs outside components (TanStack's `beforeLoad`, `loader` and `head`, React
// Router's `loader`, `action` and `meta`) reads namespaces synchronously: their words must have
// loaded first. The `typedintl()` plugin finds, in each route module, the namespaces that code
// reaches through its imports, and hands them to the functions below, which load them before that
// code runs, in the locale the route is in. Nothing is listed by hand, nothing generated.

/** `route[READS]`: every namespace a route's code outside components reads (`Symbol.for`). */
const READS = Symbol.for("typedintl.reads");
/** `route[USES]`: the namespaces the rest of a route's module uses (its component's code). */
const USES = Symbol.for("typedintl.uses");
/** Marks a function this module wrapped, so a route is wrapped once. */
const WRAPPED = Symbol.for("typedintl.readsWrapped");
/** `globalThis[LOCALE_STORAGE]`: the request locale's store, set by `runWithLocale` (server). */
const LOCALE_STORAGE = Symbol.for("typedintl.localeStorage");

/** Route params that name the locale (`$locale`, `$lang`). */
const LOCALE_PARAMS = ["locale", "lang"];
/**
 * TanStack route options that run outside components and are wrapped to load their own reads
 * first (`beforeLoad` is wrapped apart: it starts every read of the route).
 */
const AWAITING_OPTIONS = ["loader", "head", "scripts", "headers"] as const;

/** What a route's code runs with: TanStack's options for it, React Router's loader args. */
type ReadContext = Readonly<Record<string, unknown>> | undefined;

/** The request's locale, on a server inside `runWithLocale` (`localeMiddleware` and the like). */
function requestLocale(): unknown {
  const store: unknown = Reflect.get(globalThis, LOCALE_STORAGE);
  return isObj(store) && isFn(store["getStore"]) ? store["getStore"]() : undefined;
}

/** The locale a route's params name (`$locale`, `$lang`). */
function paramLocale(params: unknown, isLocale: (value: unknown) => boolean): unknown {
  if (!isObj(params)) return undefined;
  return LOCALE_PARAMS.map((key) => own(params, key)).find((value) => isLocale(value));
}

/** The router context a route's code sees: `context` (beforeLoad, loader), `match.context` (head). */
function routeContextOf(context: ReadContext): unknown {
  const match: unknown = context?.["match"];
  return context?.["context"] ?? (isObj(match) ? match["context"] : undefined);
}

/** An optional locale param in a route's id (`/{-$locale}/billing`). */
const OPTIONAL_LOCALE = /\{-\$(?:locale|lang)\}/u;

/** Whether the page's route (the deepest match, else the route a loader runs for) has one. */
function hasOptionalLocale(context: ReadContext, deepest: unknown): boolean {
  const route: unknown = context?.["route"];
  return [isObj(deepest) ? deepest["routeId"] : 0, isObj(route) ? route["id"] : 0].some(
    (id) => typeof id === "string" && OPTIONAL_LOCALE.test(id),
  );
}

/**
 * The deepest match of the pages `beforeLoad` ran for last in the browser, by `location.href`:
 * TanStack hands a loader no `matches`, so a root or pathless route's loader finds the page's
 * route here.
 */
const pages = new Map<string, unknown>();
/** Pages remembered at once: navigations and link preloads in flight. */
const MAX_PAGES = 32;

/** The address a route's code runs for (`location.href`). */
function hrefOf(context: ReadContext): string | undefined {
  const location: unknown = context?.["location"];
  const href: unknown = isObj(location) ? location["href"] : undefined;
  return typeof href === "string" ? href : undefined;
}

/** The page's deepest match: of `matches`, else the one its `beforeLoad` saw. */
function deepestOf(context: ReadContext): unknown {
  const matches: unknown = context?.["matches"];
  const href = hrefOf(context);
  if (!Array.isArray(matches)) return href === undefined ? undefined : pages.get(href);
  const deepest: unknown = matches.at(-1);
  // In the browser only: a server keeps no request's matches (their params and context) for the
  // next one, and its loaders read the request's locale.
  if (typeof window !== "undefined" && href !== undefined && pages.get(href) !== deepest) {
    if (pages.size >= MAX_PAGES) pages.clear();
    pages.set(href, deepest);
  }
  return deepest;
}

/** The locales a route's reads choose from when nothing in the route names one. */
interface Fallbacks {
  /** The instance's active locale. */
  readonly active: () => unknown;
  /** Its default locale. */
  readonly fallback?: unknown;
}

/**
 * The locale a route's reads load in: its locale param (of the deepest match, which holds every
 * param of the page), else the locale its router context holds, else the request's. With none of
 * those, a path that left out its optional locale param (`{-$locale}`) is in the default locale,
 * whatever locale the page before it was in; any other route is in the active one.
 */
function localeOf(
  context: ReadContext,
  isLocale: (value: unknown) => value is string,
  { active, fallback }: Fallbacks,
): string | undefined {
  const deepest = deepestOf(context);
  const routeContext = routeContextOf(context);
  const candidates = [
    () => paramLocale(isObj(deepest) ? deepest["params"] : undefined, isLocale),
    () => paramLocale(context?.["params"], isLocale),
    () => (isObj(routeContext) ? own(routeContext, "locale") : undefined),
    requestLocale,
    () => (hasOptionalLocale(context, deepest) ? fallback : undefined),
    active,
  ];
  for (const candidate of candidates) {
    const value = candidate();
    if (isLocale(value)) return value;
  }
  return undefined;
}

/** The slot `createNamespaceSet` gives a set. */
const isSetInfo = (value: unknown): value is SetInfo =>
  isObj(value) && isFn(value["isLocale"]) && isFn(value["active"]);

/** A namespace set in a router context (`createNamespaceSet`), whatever key holds it. */
function setIn(context: ReadContext):
  | {
      readonly preload: (locale: string, namespaces: readonly Namespace[]) => unknown;
      readonly info: SetInfo;
    }
  | undefined {
  const routeContext = routeContextOf(context);
  if (!isObj(routeContext)) return undefined;
  for (const value of Object.values(routeContext)) {
    if (!isObj(value)) continue;
    const info: unknown = Reflect.get(value, SET_INFO);
    const preload: unknown = value["preload"];
    if (isSetInfo(info) && isFn(preload)) {
      return { preload: (locale, namespaces) => preload(locale, namespaces), info };
    }
  }
  return undefined;
}

/** The namespaces of `reads` that load (a bundled one is in the code). */
const loadable = (reads: readonly unknown[]): HandleState[] =>
  reads.flatMap((value) => {
    const state = handleState(value);
    return state === undefined || state.join !== undefined ? [] : [state];
  });

const settle = (loads: readonly unknown[]): Promise<void> | undefined => {
  const pending = loads.filter(
    (load): load is PromiseLike<unknown> => isObj(load) && isFn(load["then"]),
  );
  // A load that fails leaves the read to render its key, as before: the route itself still runs.
  return pending.length === 0
    ? undefined
    : Promise.all(pending).then(
        () => undefined,
        () => undefined,
      );
};

/**
 * Loads the namespaces a route's code reads, before it runs, in every instance of the realm, and
 * records them on the request's namespace set when the router context holds one: the page sends
 * them, and the browser has them before it hydrates.
 *
 * @returns `undefined` when every one has loaded already, else a promise of the loads.
 */
function loadReads(reads: readonly unknown[], context: ReadContext): Promise<void> | undefined {
  const states = loadable(reads);
  // Namespaces a build names by their words files (a route's component's, in the browser).
  const groups = reads.flatMap((value) => groupState(value) ?? []);
  if (states.length === 0 && groups.length === 0) return undefined;
  const set = setIn(context);
  const pick = (locales: readonly string[], active: string, fallback: string): string[] => {
    const locale = localeOf(
      context,
      (value): value is string =>
        typeof value === "string" &&
        locales.includes(value) &&
        (set === undefined || set.info.isLocale(value)),
      { active: () => set?.info.active() ?? active, fallback },
    );
    return locale === undefined ? [] : [locale];
  };
  const loads: unknown[] = [];
  for (const watcher of registry().watchers) {
    for (const state of states) loads.push(watcher.load?.(state, pick));
    for (const group of groups) loads.push(watcher.files?.(group, pick));
  }
  const locale = set === undefined ? undefined : localeOf(context, set.info.isLocale, set.info);
  if (set !== undefined && locale !== undefined && states.length > 0) {
    const handles = reads.filter((value): value is Namespace => handleState(value) !== undefined);
    loads.push(set.preload(locale, handles));
  }
  return settle(loads);
}

/** The namespaces tagged on a route by {@link routeReads}. */
function readsOf(value: object): readonly unknown[] {
  const found: unknown = Reflect.get(value, READS);
  return Array.isArray(found) ? found : [];
}

/**
 * Every route {@link routeReads} tagged, and an index by id. Ids are read late (a file route has
 * one once the route tree is built); a module evaluated again (a dev server's edit) replaces its
 * route, and the old one is dropped when the index is rebuilt.
 */
let tagged: object[] = [];
let byId = new Map<string, object>();
let indexed = 0;

function routeOfId(id: unknown): object | undefined {
  if (typeof id !== "string") return undefined;
  if (indexed !== tagged.length || !byId.has(id)) {
    const next = new Map<string, object>();
    const unnamed: object[] = [];
    for (const route of tagged) {
      const routeId: unknown = Reflect.get(route, "id");
      if (typeof routeId === "string") next.set(routeId, route);
      else unnamed.push(route);
    }
    byId = next;
    tagged = [...unnamed, ...next.values()];
    indexed = tagged.length;
  }
  return byId.get(id);
}

/**
 * Starts the reads of every other matched route: TanStack runs `beforeLoad` from the root down,
 * one after another, so a nested route's words load beside its parents' instead of after them.
 */
function startMatches(route: object, context: ReadContext): void {
  const matches: unknown = context?.["matches"];
  if (!Array.isArray(matches)) return;
  for (const match of matches) {
    const other = isObj(match) ? routeOfId(match["routeId"]) : undefined;
    if (other !== undefined && other !== route) void loadReads(readsOf(other), context);
  }
}

/** Whether TanStack cancelled the navigation (`abortController`) while the words loaded. */
function aborted(context: ReadContext): boolean {
  const controller: unknown = context?.["abortController"];
  const signal: unknown = isObj(controller) ? controller["signal"] : undefined;
  return isObj(signal) && signal["aborted"] === true;
}

type BeforeLoad = (this: unknown, context: ReadContext) => unknown;

/**
 * A TanStack route's `beforeLoad` that starts every read of the route (and of the other matched
 * routes), and waits only for those of `beforeLoad` itself: its loader and head wait for their
 * own, so the loader's data loads beside the words.
 */
function wrapBeforeLoad(
  route: object,
  original: BeforeLoad | undefined,
  ownReads: readonly unknown[],
): BeforeLoad {
  const wrapped: BeforeLoad = function (this: unknown, context) {
    startMatches(route, context);
    // Words its component's code uses (a toast it fires later) start too, in the browser only,
    // in the route's locale: a link to another locale's page loads them once, not twice.
    const uses: unknown = Reflect.get(route, USES);
    if (Array.isArray(uses) && typeof window !== "undefined") void loadReads(uses, context);
    void loadReads(readsOf(route), context);
    const pending = loadReads(ownReads, context);
    if (pending === undefined) return original?.call(this, context);
    return pending.then(() => (aborted(context) ? undefined : original?.call(this, context)));
  };
  Object.defineProperty(wrapped, WRAPPED, { value: true });
  return wrapped;
}

const isWrapped = (value: unknown): boolean => isFn(value) && Reflect.get(value, WRAPPED) === true;

/** Wraps a TanStack option (`loader`, `head`...) to load its reads first; a `{ handler }` loader too. */
function wrapOption(
  options: Record<string, unknown>,
  key: string,
  reads: readonly unknown[],
  beside: readonly unknown[] = [],
): void {
  const value = options[key];
  if (isFn(value)) {
    options[key] = withReads(value, reads, beside);
  } else if (isObj(value) && isFn(value["handler"])) {
    options[key] = { ...value, handler: withReads(value["handler"], reads, beside) };
  }
}

/** The loader of a route that has none and waits for its component's words. */
const noLoader = (): void => {};

/**
 * Wraps the options that wait for their own reads. `waited` are the words the route's components
 * use, in the browser: no server render sends a page the browser builds its words (a client
 * navigation, a route with `ssr: false`, an app without a server), so the loader's result waits
 * for them, as the router waits for the component's code, and the page never shows a fallback
 * for words. The loader itself starts at once: only its result waits.
 */
function wrapAwaiting(
  options: Record<string, unknown>,
  reads: Readonly<Record<string, readonly unknown[]>>,
  waited: readonly unknown[],
): void {
  if (waited.length > 0) options["loader"] ??= noLoader;
  for (const key of AWAITING_OPTIONS) {
    const optionReads = reads[key] ?? [];
    const beside = key === "loader" ? waited : [];
    if (optionReads.length + beside.length > 0) wrapOption(options, key, optionReads, beside);
  }
}

/**
 * The plugin calls this in each TanStack route module (`export const Route = ...`) whose code
 * outside components reads namespaces. The route's `beforeLoad` starts them all, in the route's
 * locale (its `$locale` or `$lang` param, its context's `locale`, the request's, else the active
 * one; a path without its optional `{-$locale}` param: the default one), through the request's
 * namespace set when the router context holds one, and waits for its own; its `loader`, `head`,
 * `scripts` and `headers` each wait for theirs. In the browser the `loader` also waits for the
 * words the route's component uses. Not written by hand.
 *
 * @internal
 * @param route - The route (`createFileRoute(...)(...)`, `createRootRoute(...)`).
 * @param reads - By option (`beforeLoad`, `loader`, `head`, `scripts`, `headers`, and `other`:
 *   started only), the namespaces its code reaches.
 * @param uses - The other namespaces its module reaches (its component's): started by
 *   `beforeLoad`, and awaited by the `loader` in the browser.
 * @returns `route`.
 */
export function routeReads<TRoute>(
  route: TRoute,
  reads: Readonly<Record<string, readonly unknown[]>>,
  uses: readonly unknown[] = [],
): TRoute {
  if (!isObj(route) && !isFn(route)) return route;
  if (!Object.isExtensible(route)) return route;
  const all = [...new Set(Object.values(reads).flat())];
  Object.defineProperty(route, READS, { value: all, configurable: true });
  Object.defineProperty(route, USES, { value: uses, configurable: true });
  if (!tagged.includes(route)) tagged.push(route);
  const options: unknown = Reflect.get(route, "options");
  if (!isObj(options) || isWrapped(options["beforeLoad"])) return route;
  const current: unknown = options["beforeLoad"];
  options["beforeLoad"] = wrapBeforeLoad(
    route,
    isFn(current) ? current : undefined,
    reads["beforeLoad"] ?? [],
  );
  wrapAwaiting(options, reads, typeof window === "undefined" ? [] : uses);
  return route;
}

/**
 * The plugin wraps each React Router route module's `loader`, `clientLoader`, `action` and
 * `clientAction` with this, and a TanStack route's `loader` and `head`: the namespaces that code
 * reads (a React Router module's `meta` included, which runs after its loaders) load first, in the
 * locale of its params (`locale`, `lang`), the request's, else the active one. The function's own
 * properties (`clientLoader.hydrate`) are kept. Not written by hand.
 *
 * @internal
 * @param fn - The exported function.
 * @param reads - The namespaces the code reaches.
 * @param beside - Namespaces the result waits for too, but `fn` does not: a route's component's
 *   words, which load beside its loader's data.
 * @returns A function that loads them, then calls `fn` with the same arguments: its result, or a
 *   promise of it while they load (React Router and TanStack await either).
 */
export function withReads<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => TResult,
  reads: readonly unknown[],
  beside: readonly unknown[] = [],
): (...args: TArgs) => TResult | Promise<TResult> {
  // What the plugin wraps is whatever the module exported: anything but a function stays as it is.
  const exported: unknown = fn;
  if (!isFn(exported) || isWrapped(exported)) return fn;
  const wrapped = function (this: unknown, ...args: TArgs): TResult | Promise<TResult> {
    const [first] = args;
    const context = isObj(first) ? first : undefined;
    const pending = loadReads(reads, context);
    // Started before `fn`, and never awaited by it: the data loads beside these words.
    const words = loadReads(beside, context);
    const result =
      pending === undefined ? fn.apply(this, args) : pending.then(() => fn.apply(this, args));
    // A rejection of `fn` (a redirect) ends the wait at once: the words never reject.
    return words === undefined ? result : Promise.all([result, words]).then(([value]) => value);
  };
  Object.assign(wrapped, fn);
  Object.defineProperty(wrapped, WRAPPED, { value: true });
  return wrapped;
}

/**
 * Under Vitest the plugin awaits this in each route module: the namespaces its code outside
 * components reads load in every locale of every instance before the test reads `Route` or calls
 * `meta`, as the router would have loaded them before calling it. Not written by hand.
 *
 * @internal
 * @param reads - The namespaces the module's route code reaches.
 * @returns A promise of their loads.
 */
export function readsLoaded(reads: readonly unknown[]): Promise<void> {
  const loads: unknown[] = [];
  for (const watcher of registry().watchers) {
    for (const state of loadable(reads)) loads.push(watcher.load?.(state, (locales) => locales));
  }
  return settle(loads) ?? Promise.resolve();
}
