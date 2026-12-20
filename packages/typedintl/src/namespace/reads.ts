import { isFn, isObj, own } from "@typedintl/shared";
import { type HandleState, handleState, preloadNamespaces, registry } from "../core/namespace.js";
import type { Namespace } from "../core/types.js";
import { SET_INFO, type SetInfo } from "./set.js";

// A route's code that runs outside components (TanStack's `beforeLoad`, `loader` and `head`, React
// Router's `loader`, `action` and `meta`) reads namespaces synchronously: their words must have
// loaded first. The `typedintl()` plugin finds, in each route module, the namespaces that code
// reaches through its imports, and hands them to the functions below, which load them before that
// code runs, in the locale the request or page is in. Nothing is listed by hand, nothing generated.

/** `route[READS]`: the namespaces a route's code reads outside components (`Symbol.for`). */
const READS = Symbol.for("typedintl.reads");
/** `route[USES]`: the namespaces the rest of a route's module uses (its component's code). */
const USES = Symbol.for("typedintl.uses");
/** Marks a function this module wrapped, so a route is wrapped once. */
const WRAPPED = Symbol.for("typedintl.readsWrapped");
/** `globalThis[REQUEST_LOCALE]()`: the request's locale, set by `runWithLocale` (server). */
const REQUEST_LOCALE = Symbol.for("typedintl.requestLocale");

/** Route params that name the locale, read before any other param. */
const LOCALE_PARAMS = ["locale", "lang", "language", "lng"];

/** What a route's code runs with: TanStack's `beforeLoad` options, React Router's loader args. */
type ReadContext = Readonly<Record<string, unknown>> | undefined;

/** The request's locale, on a server inside `runWithLocale` (`localeMiddleware` and the like). */
function requestLocale(): unknown {
  const read: unknown = Reflect.get(globalThis, REQUEST_LOCALE);
  return isFn(read) ? read() : undefined;
}

/**
 * The locales a route's reads load in: the route's locale param (`$locale`, else any param that is
 * a locale), the locale its context holds, and the request's; else the active one. More than one
 * only when they disagree, and loading a namespace in one more locale costs a request, not a key.
 */
function localesOf(
  context: ReadContext,
  isLocale: (value: unknown) => value is string,
  active: () => unknown,
): string[] {
  const out = new Set<string>();
  const params: unknown = context?.["params"];
  if (isObj(params)) {
    const named = LOCALE_PARAMS.map((key) => own(params, key)).filter((value) => isLocale(value));
    const any = Object.values(params).filter((value) => isLocale(value));
    for (const locale of named.length > 0 ? named : any) {
      out.add(locale);
    }
  }
  const routeContext: unknown = context?.["context"];
  const held: unknown = isObj(routeContext) ? own(routeContext, "locale") : undefined;
  if (isLocale(held)) out.add(held);
  const request = requestLocale();
  if (isLocale(request)) out.add(request);
  if (out.size === 0) {
    const fallback = active();
    if (isLocale(fallback)) out.add(fallback);
  }
  return [...out];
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
  const routeContext: unknown = context?.["context"];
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
 * Loads the namespaces a route's code reads, before it runs, in every instance of the realm (with
 * the fallbacks their words need), and records them on the request's namespace set when the
 * router context holds one: the page sends them, and the browser has them before it hydrates.
 *
 * @returns `undefined` when every one has loaded already, else a promise of the loads.
 */
function loadReads(reads: readonly unknown[], context: ReadContext): Promise<void> | undefined {
  const states = loadable(reads);
  if (states.length === 0) return undefined;
  const set = setIn(context);
  const loads: unknown[] = [];
  for (const watcher of registry().watchers) {
    for (const state of states) {
      loads.push(
        watcher.load?.(state, (locales, active) =>
          localesOf(
            context,
            (value): value is string =>
              typeof value === "string" &&
              locales.includes(value) &&
              (set === undefined || set.info.isLocale(value)),
            () => set?.info.active() ?? active,
          ),
        ),
      );
    }
  }
  if (set !== undefined) {
    // Recorded on the request's set too: the page sends them (with the fallbacks they need).
    const handles = reads.filter((value): value is Namespace => handleState(value) !== undefined);
    for (const locale of localesOf(context, set.info.isLocale, set.info.active)) {
      loads.push(set.preload(locale, handles));
    }
  }
  return settle(loads);
}

/** The namespaces tagged on a route, function or other value by {@link routeReads}. */
function readsOf(value: unknown): readonly unknown[] {
  const found: unknown = isObj(value) || isFn(value) ? Reflect.get(value, READS) : undefined;
  return Array.isArray(found) ? found : [];
}

function tag(target: object, reads: readonly unknown[]): void {
  if (!Object.isExtensible(target)) return;
  Object.defineProperty(target, READS, { value: reads, configurable: true });
}

/** Every route {@link routeReads} tagged (a dev server's edits add more), and an index by id. */
const tagged: object[] = [];
let byId: Map<string, object> | undefined;

function routeOfId(id: unknown): object | undefined {
  if (typeof id !== "string") return undefined;
  let found = byId?.get(id);
  if (found === undefined && byId?.size !== tagged.length) {
    byId = new Map();
    for (const route of tagged) {
      const routeId: unknown = Reflect.get(route, "id");
      // The last one tagged with an id is the current one (a module evaluated again).
      if (typeof routeId === "string") byId.set(routeId, route);
    }
    found = byId.get(id);
  }
  return found;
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
    if (other !== undefined && other !== route)
      loadReads(readsOf(other), context)?.catch(() => undefined);
  }
}

type BeforeLoad = (this: unknown, context: ReadContext) => unknown;

/** A TanStack route's `beforeLoad` that loads the route's reads first. */
function wrapBeforeLoad(route: object, original: BeforeLoad | undefined): BeforeLoad {
  const wrapped: BeforeLoad = function (this: unknown, context) {
    startMatches(route, context);
    // Words its component's code uses (a toast it fires later) start too, in the browser only.
    const uses: unknown = Reflect.get(route, USES);
    if (Array.isArray(uses)) preloadNamespaces(uses);
    const pending = loadReads(readsOf(route), context);
    if (pending === undefined) return original?.call(this, context);
    return pending.then(() => original?.call(this, context));
  };
  Object.defineProperty(wrapped, WRAPPED, { value: true });
  return wrapped;
}

/**
 * The plugin calls this in each TanStack route module (`export const Route = ...`) whose code
 * outside components reads namespaces: the route's `beforeLoad` then loads them first, in the
 * locale of the route (its `$locale` param, its context's `locale`, the request's, else the active
 * one), through the request's namespace set when the router context holds one. Its `loader` and
 * `head` run after `beforeLoad`, so they read loaded words. Not written by hand.
 *
 * @param route - The route (`createFileRoute(...)(...)`, `createRootRoute(...)`).
 * @param reads - The namespaces its `beforeLoad`, `loader`, `head` and the like reach.
 * @param uses - The other namespaces its module reaches (its component's): started, not awaited.
 * @returns `route`.
 */
export function routeReads<TRoute>(
  route: TRoute,
  reads: readonly unknown[],
  uses: readonly unknown[] = [],
): TRoute {
  if (!isObj(route) && !isFn(route)) return route;
  tag(route, reads);
  if (!tagged.includes(route)) tagged.push(route);
  if (Object.isExtensible(route)) {
    Object.defineProperty(route, USES, { value: uses, configurable: true });
  }
  const options: unknown = Reflect.get(route, "options");
  if (isObj(options)) {
    const current: unknown = options["beforeLoad"];
    if (!(isFn(current) && Reflect.get(current, WRAPPED) === true)) {
      options["beforeLoad"] = wrapBeforeLoad(route, isFn(current) ? current : undefined);
    }
  }
  return route;
}

/**
 * The plugin wraps each React Router route module's `loader`, `clientLoader`, `action` and
 * `clientAction` with this: the namespaces that module's code outside components reads (its
 * `meta` included, which runs after the loaders) load first, in the locale of its params, the
 * request's, else the active one. Not written by hand.
 *
 * @param fn - The exported function.
 * @param reads - The namespaces the module's loaders, actions and `meta` reach.
 * @returns A function that loads them, then calls `fn` with the same arguments: its result, or a
 *   promise of it while they load (React Router awaits either).
 */
export function withReads<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => TResult,
  reads: readonly unknown[],
): (...args: TArgs) => TResult | Promise<TResult> {
  // What the plugin wraps is whatever the module exported: anything but a function stays as it is.
  const exported: unknown = fn;
  if (!isFn(exported) || Reflect.get(exported, WRAPPED) === true) return fn;
  const wrapped = function (this: unknown, ...args: TArgs): TResult | Promise<TResult> {
    const [first] = args;
    const pending = loadReads(reads, isObj(first) ? first : undefined);
    if (pending === undefined) return fn.apply(this, args);
    return pending.then(() => fn.apply(this, args));
  };
  Object.defineProperty(wrapped, WRAPPED, { value: true });
  tag(wrapped, reads);
  return wrapped;
}

/**
 * Under Vitest the plugin awaits this in each route module: the namespaces its code outside
 * components reads load in every locale of every instance before the test reads `Route` or calls
 * `meta`, as the router would have loaded them before calling it. Not written by hand.
 *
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
