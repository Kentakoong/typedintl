import { isFn, isObj, own } from "@typedintl/shared";

/** Longest namespace name a page or request may send. */
export const MAX_PATH = 512;
/** Most namespaces one set records per locale, and one hydration loads. */
export const MAX_PATHS = 4096;

/** A namespace name, which may come from a request or a page: 1 to 512 characters. */
export const isName = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_PATH;

/** What the namespace helpers need from a `defineI18n()` result. */
export interface NamespacePreloader {
  readonly intl: object;
  preload(
    locale: string,
    options?: { readonly namespaces?: readonly string[] | undefined },
  ): Promise<unknown>;
  isLocale(value: unknown): boolean;
}

/** The namespaces a request loaded, by locale: `NamespaceSet.dehydrate()` output. */
export type DehydratedNamespaces = Readonly<Record<string, readonly string[]>>;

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

/** Preloads the namespaces of `state`, spending `budget` names: unknown locales are skipped. */
function preloadAll(
  i18n: NamespacePreloader,
  state: unknown,
  budget: { left: number },
): Promise<unknown> {
  const loads: Promise<unknown>[] = [];
  if (isObj(state)) {
    for (const [locale, paths] of Object.entries(state)) {
      if (!i18n.isLocale(locale) || !Array.isArray(paths)) continue;
      const namespaces = [...new Set(paths.slice(0, budget.left))].filter((path) => isName(path));
      budget.left -= namespaces.length;
      loads.push(i18n.preload(locale, { namespaces }));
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
 * @returns Resolves once they loaded (rejects when a load fails; a rendered list that never
 * arrives, because the server failed, counts as empty).
 */
export async function hydrateNamespaces(i18n: NamespacePreloader, state: unknown): Promise<void> {
  if (!isObj(state)) return;
  const budget = { left: MAX_PATHS };
  const preloaded = own(state, "preloaded");
  const rendered = own(state, "rendered");
  // A locale's list is an array, never an object or a promise: the two forms cannot be confused.
  if (isObj(preloaded) && isThenable(rendered)) {
    await Promise.all([
      preloadAll(i18n, preloaded, budget),
      Promise.resolve(rendered).then(
        (late) => preloadAll(i18n, late, budget),
        () => undefined,
      ),
    ]);
    return;
  }
  await preloadAll(i18n, state, budget);
}
