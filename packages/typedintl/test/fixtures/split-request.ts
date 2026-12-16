import { defineI18n, lazyMessages } from "../../src/core/index.js";
import { createNamespaceSet, splitCatalog, splitNamespaces } from "../../src/split/index.js";

/**
 * A warm server request on a large split catalog, as a TanStack Start app runs it: 500 namespace
 * modules (25 areas of 20, 20 keys each) in `en` and `th`, every one loaded by earlier requests.
 * Each request creates a namespace set, preloads the global namespaces and the route's (two
 * `beforeLoad`s), renders a few keys and dehydrates the list. The eager app bundles the same
 * catalogs and runs the same request without the namespace set.
 */
export const AREAS = 25;
export const PER_AREA = 20;
const KEYS = 20;
const LOCALES = ["en", "th"] as const;

type Locale = (typeof LOCALES)[number];
type Catalog = Record<string, Record<string, Record<string, string>>>;

const namespaceOf = (index: number): string =>
  `area${Math.floor(index / PER_AREA)}.ns${index % PER_AREA}`;

export const NAMESPACES: readonly string[] = Array.from({ length: AREAS * PER_AREA }, (_, index) =>
  namespaceOf(index),
);

const moduleOf = (locale: string, namespace: string): Record<string, string> =>
  Object.fromEntries(
    Array.from({ length: KEYS }, (_, key) => [`k${key}`, `${locale} ${namespace} ${key} {name}`]),
  );

function catalogOf(locale: string): Catalog {
  const catalog: Catalog = {};
  for (const namespace of NAMESPACES) {
    const [area = "", ns = ""] = namespace.split(".");
    (catalog[area] ??= {})[ns] = moduleOf(locale, namespace);
  }
  return catalog;
}

/** `import.meta.glob` (lazy) of one locale's namespace modules, already evaluated once loaded. */
function lazyGlob(locale: string): Record<string, () => Promise<unknown>> {
  const modules: Record<string, () => Promise<unknown>> = {};
  for (const namespace of NAMESPACES) {
    const module = { default: moduleOf(locale, namespace), [Symbol.toStringTag]: "Module" };
    modules[`./locales/${namespace.replace(".", "/")}/${locale}.ts`] = () =>
      Promise.resolve(module);
  }
  return modules;
}

const PATTERN = "locales/{namespace}/{locale}.ts";

export function eagerApp() {
  return defineI18n({
    locales: LOCALES,
    messages: catalogOf("en"),
    load: { th: catalogOf("th") },
  });
}

export function splitApp() {
  const locales: Record<Locale, () => Promise<unknown>> = {
    en: () => Promise.resolve({ default: splitCatalog(lazyGlob("en"), { pattern: PATTERN }) }),
    th: () => Promise.resolve({ default: splitCatalog(lazyGlob("th"), { pattern: PATTERN }) }),
  };
  return defineI18n({
    locales: LOCALES,
    messages: lazyMessages<Catalog>(),
    load: splitNamespaces(locales),
  });
}

/** The namespaces one request preloads: `globals` app-wide ones, the rest the route's. */
export function routeNamespaces(total: number, globals = 45): readonly [string[], string[]] {
  const global = NAMESPACES.slice(0, Math.min(globals, total));
  const route = NAMESPACES.slice(200, 200 + total - global.length);
  return [global, route];
}

/** Keys a page renders: a few per preloaded group. */
export function renderedKeys([global, route]: readonly [string[], string[]]): string[] {
  return [...global.slice(0, 3), ...route.slice(0, 5)].map((namespace) => `${namespace}.k7`);
}

type SplitI18n = ReturnType<typeof splitApp>;
type EagerI18n = ReturnType<typeof eagerApp>;

/** Calls `t` with keys built at runtime (outside the catalog's key type). */
const anyT = (intl: { t: unknown }, key: string): unknown =>
  typeof intl.t === "function" ? Reflect.apply(intl.t, undefined, [key, { name: "Ada" }]) : "";

/**
 * One warm split request: two route preloads (awaited only when they return a promise, as a
 * router does with a loader's result), the page's keys, then the dehydrated state.
 */
export async function splitRequest(
  i18n: SplitI18n,
  groups: readonly [string[], string[]],
  keys: readonly string[],
): Promise<unknown> {
  const set = createNamespaceSet(i18n);
  // Route by route, as a router runs nested loaders' preloads.
  const global = set.preload("th", groups[0]);
  if (global !== undefined) await global;
  const route = set.preload("th", groups[1]);
  if (route !== undefined) await route;
  const view = i18n.forLocale("th");
  for (let index = 0; index < keys.length; index++) anyT(view, keys[index] ?? "");
  return set.dehydrate();
}

/**
 * The same request as TanStack Start runs it with `setupNamespaceHydration`: the state is taken
 * before the render (`dehydrateUntil`), and what the render recorded resolves after it.
 */
export async function splitRequestStreamed(
  i18n: SplitI18n,
  groups: readonly [string[], string[]],
  keys: readonly string[],
): Promise<unknown> {
  const set = createNamespaceSet(i18n);
  const global = set.preload("th", groups[0]);
  if (global !== undefined) await global;
  const route = set.preload("th", groups[1]);
  if (route !== undefined) await route;
  const { promise, resolve } = Promise.withResolvers<void>();
  const state = set.dehydrateUntil(promise);
  const view = i18n.forLocale("th");
  for (let index = 0; index < keys.length; index++) anyT(view, keys[index] ?? "");
  resolve();
  return [state.preloaded, await state.rendered];
}

/** The same request without waiting (a warm request records synchronously): allocations. */
export function splitRequestSync(
  i18n: SplitI18n,
  groups: readonly [string[], string[]],
  keys: readonly string[],
): unknown {
  const set = createNamespaceSet(i18n);
  void set.preload("th", groups[0]);
  void set.preload("th", groups[1]);
  const view = i18n.forLocale("th");
  for (let index = 0; index < keys.length; index++) anyT(view, keys[index] ?? "");
  return set.dehydrate();
}

/** The eager request: the whole locale is in memory, so there is nothing to preload or send. */
export function eagerRequest(i18n: EagerI18n, keys: readonly string[]): unknown {
  const view = i18n.forLocale("th");
  for (let index = 0; index < keys.length; index++) anyT(view, keys[index] ?? "");
  return view;
}

/** A split app with every namespace of `th` (and its `en` fallback) loaded. */
export async function warmSplitApp(): Promise<SplitI18n> {
  const i18n = splitApp();
  await i18n.preload("th", { namespaces: NAMESPACES });
  return i18n;
}
