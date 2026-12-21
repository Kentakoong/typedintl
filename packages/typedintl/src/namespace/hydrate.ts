import { isFn, isObj, own } from "@typedintl/shared";
import { registry } from "../core/namespace.js";

/** Same well-known symbol as `runtime.ts`. */
const EXPECT = Symbol.for("typedintl.expect");

/** Longest namespace name a page or request may send. */
export const MAX_PATH = 512;
/** Most namespaces one set records per locale, and one hydration loads. */
export const MAX_PATHS = 4096;

/** A namespace name, which may come from a request or a page: 1 to 512 characters. */
export const isName = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_PATH;

/**
 * `set[PAGE_LOCALE]()`: the locale of the page a namespace set belongs to, from the router
 * integration it was set up with (`setupNamespaceHydration`'s `locale` function).
 *
 * @internal
 */
const PAGE_LOCALE = Symbol.for("typedintl.pageLocale");

/** `globalThis[LOCALE_STORAGE]`: the request locale's store, set by `runWithLocale` (server). */
const LOCALE_STORAGE = Symbol.for("typedintl.localeStorage");

/**
 * The locale of the page `namespaces` belongs to, where the page names none: what its router
 * integration says, else the request's, on a server inside `runWithLocale` (`localeMiddleware`
 * and the like).
 *
 * @internal
 */
export function pageLocale(namespaces: object): unknown {
  const named: unknown = Reflect.get(namespaces, PAGE_LOCALE);
  if (isFn(named)) return named();
  const store: unknown = Reflect.get(globalThis, LOCALE_STORAGE);
  return isObj(store) && isFn(store["getStore"]) ? store["getStore"]() : undefined;
}

/** What the namespace helpers need from a `defineI18n()` result. */
export interface NamespacePreloader {
  readonly intl: object;
  // `never[]`: any app's `preload` takes it (its names are typed by its catalog or namespaces).
  preload(
    this: void,
    locale: string,
    options?: { readonly namespaces?: readonly never[] | undefined },
  ): Promise<unknown>;
  isLocale(this: void, value: unknown): boolean;
}

/**
 * The words a page carries for its bundled namespaces (`defineMessages(words, { bundled: true })`)
 * in its locale: by locale (the page's, and those it falls back through), then by namespace id,
 * the words and, where the build compiled them, what their file registers. The browser then
 * requests no file for them.
 */
export type CarriedWords = Readonly<
  Record<string, Readonly<Record<string, readonly [words: object, compiled?: unknown]>>>
>;

/**
 * The namespaces a request loaded, by locale: `NamespaceSet.dehydrate()` output. A locale's list
 * may end with the bundled words the page carries for it ({@link CarriedWords}): the locale's,
 * its parent languages' and the app's `fallbackLocale`'s.
 */
export type DehydratedNamespaces = Readonly<Record<string, readonly (string | CarriedWords)[]>>;

/**
 * `NamespaceSet.dehydrateUntil()` output: the namespaces recorded before the page rendered, sent
 * first, and a promise of the ones recorded while it rendered (only those), which a streaming
 * serializer (TanStack Start's seroval) sends once it settles.
 */
export interface StreamedNamespaces {
  readonly preloaded: DehydratedNamespaces;
  readonly rendered: Promise<DehydratedNamespaces>;
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  isObj(value) && isFn(value["then"]);

/** A namespace load that failed while hydrating: the locale and the namespaces it asked for. */
export interface NamespaceLoadFailure {
  readonly locale: string;
  readonly namespaces: readonly string[];
}

/** Options for {@link hydrateNamespaces}. */
export interface HydrateNamespacesOptions {
  /**
   * Called with each load that fails, instead of rejecting: the promise then resolves once every
   * load settled, so the page hydrates with what loaded. A namespace that failed loads again when
   * a component asks for it. A throw from here rejects the promise.
   *
   * Also called when a file of a bundled namespace fails in a browser build, while the page
   * hydrates or later (a switch to another language): once per file, until it loads. The words of
   * the language's fallbacks show meanwhile, the main language's last. A file that failed before
   * the first call, and has not loaded since, is told to that call's `onLoadError` with the
   * page's next load: a throw from it there is ignored (the failure is not that load's, nor the
   * page's), and the other files that wait are told with the load after.
   */
  readonly onLoadError?: ((error: unknown, failure: NamespaceLoadFailure) => void) | undefined;
}

/** Preloads the namespaces of `state`, spending `budget` names: unknown locales are skipped. */
function preloadAll(
  i18n: NamespacePreloader,
  state: unknown,
  budget: { left: number },
  onLoadError: HydrateNamespacesOptions["onLoadError"],
): Promise<unknown> {
  const loads: Promise<unknown>[] = [];
  if (isObj(state)) {
    registry().carried?.push(state);
    for (const [locale, paths] of Object.entries(state)) {
      if (!i18n.isLocale(locale) || !Array.isArray(paths)) continue;
      const namespaces = [...new Set(paths.slice(0, budget.left))].filter((path) => isName(path));
      budget.left -= namespaces.length;
      // The namespace runtime loads the defined ones now and each other one once its module runs.
      const expect: unknown = Reflect.get(i18n.intl, EXPECT);
      const load: Promise<unknown> = isFn(expect)
        ? Promise.resolve(Reflect.apply(expect, i18n.intl, [locale, namespaces]))
        : // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A whole catalog's lazy namespace names, as its `preload` takes them
          i18n.preload(locale, { namespaces: namespaces as never[] });
      loads.push(
        onLoadError === undefined
          ? load
          : load.catch((error: unknown) => {
              onLoadError(error, { locale, namespaces });
            }),
      );
    }
  }
  return Promise.all(loads);
}

/**
 * Load the namespaces a server render used, before hydrating: `NamespaceSet.dehydrate()` output,
 * or `NamespaceSet.dehydrateUntil()` output, whose preloaded namespaces start loading at once and
 * whose rendered ones load as soon as they arrive (it resolves once both loaded). `state` comes
 * from the page, so it is validated: unknown locales, names that are not 1 to 512 characters long
 * and anything past 4096 names are skipped; names no module holds load nothing.
 *
 * @param i18n - The `defineI18n()` result.
 * @param state - The dehydrated namespaces.
 * @param options - `onLoadError`, to report a failed load instead of rejecting.
 * @returns Resolves once they loaded (a rendered list that never arrives, because the server
 * failed, counts as empty). Without `onLoadError`, rejects when a load fails.
 */
export async function hydrateNamespaces(
  i18n: NamespacePreloader,
  state: unknown,
  options: HydrateNamespacesOptions = {},
): Promise<void> {
  if (!isObj(state)) return;
  const { onLoadError } = options;
  // What the page sent, kept as it is in place of what the call before kept (so it does not
  // grow): a bundled namespace of a browser build finds there the words the page carried of it,
  // and where to report a file that failed (`defineBundled`, which checks what it takes). All
  // this module does for them.
  registry().carried = [onLoadError];
  const budget = { left: MAX_PATHS };
  const preloaded = own(state, "preloaded");
  const rendered = own(state, "rendered");
  // A locale's list is an array, never an object or a promise: the two forms cannot be confused.
  if (isObj(preloaded) && isThenable(rendered)) {
    await Promise.all([
      preloadAll(i18n, preloaded, budget, onLoadError),
      Promise.resolve(rendered).then(
        (late) => preloadAll(i18n, late, budget, onLoadError),
        () => undefined,
      ),
    ]);
    return;
  }
  await preloadAll(i18n, state, budget, onLoadError);
}
