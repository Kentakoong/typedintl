import { vi } from "vitest";
import { type CatalogObject, defineMessages, type Namespace } from "../../src/core/index.js";
import { defineNamespace } from "../../src/namespace/index.js";

/** Catalog modules of one namespace: the default locale's (`en`) words and any other locale's. */
export type NamespaceFiles<TEn extends CatalogObject> = { readonly en: TEn } & Readonly<
  Record<string, CatalogObject>
>;

/** Replaces one import: return a promise to use instead of the module, `undefined` to keep it. */
export type ImportHook = (path: string) => Promise<unknown> | undefined;

/** Namespace modules of one test app, as the `typedintl()` plugin defines them. */
export interface NamespaceModules {
  /** `<name>/<locale>` of each import, in order. */
  readonly calls: string[];
  /** The id of a namespace this app defined, by its name. */
  readonly id: (name: string) => string;
  /**
   * A namespace whose locale modules import lazily (`defineNamespace(id, loaders)`), the default
   * locale's exporting `defineMessages(words)` and the others plain objects.
   */
  readonly namespace: <const TEn extends CatalogObject>(
    name: string,
    files: NamespaceFiles<TEn>,
  ) => Namespace<TEn>;
  /** Imports run through `hook` from now on (failures, delays). */
  readonly intercept: (hook: ImportHook | undefined) => void;
}

let apps = 0;

/**
 * Namespace modules for one test: ids are unique to it (the registry of namespaces is global to
 * the realm, as module paths are), and every import is recorded in `calls`.
 *
 * @returns The modules' factory and their imports.
 */
export function namespaceModules(): NamespaceModules {
  apps += 1;
  const prefix = `app${apps}/`;
  const calls: string[] = [];
  let hook: ImportHook | undefined;
  const id = (name: string): string => `${prefix}${name}`;
  const importOf = (path: string, exported: unknown): Promise<unknown> => {
    calls.push(path);
    return hook?.(path) ?? Promise.resolve({ default: exported, [Symbol.toStringTag]: "Module" });
  };
  return {
    calls,
    id,
    intercept: (next) => {
      hook = next;
    },
    namespace: <const TEn extends CatalogObject>(name: string, files: NamespaceFiles<TEn>) => {
      const loaders: Record<string, () => Promise<unknown>> = {};
      for (const [locale, words] of Object.entries(files)) {
        loaders[locale] = () =>
          importOf(`${name}/${locale}`, locale === "en" ? defineMessages(words) : words);
      }
      // `Namespace<never>` widens to the words of the default locale's module, as an import does.
      const handle: Namespace<TEn> = defineNamespace(id(name), loaders);
      return handle;
    },
  };
}

/** Lets pending imports and merges settle. */
export const flush = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** Runs `make` as in a browser (`window` defined while it runs). */
export function inBrowser<T>(make: () => T): T {
  vi.stubGlobal("window", {});
  try {
    return make();
  } finally {
    vi.unstubAllGlobals();
  }
}

const ENSURE = Symbol.for("typedintl.ensure");
const RETAIN = Symbol.for("typedintl.retain");

/**
 * `view[ENSURE](id)`: the promise a render suspends on, or `undefined` once loaded (when the hook
 * hands back the fulfilled promise of the last load, which a replayed render reads at once).
 */
export function ensure(view: object, id: string): unknown {
  const hook: unknown = Reflect.get(view, ENSURE);
  if (typeof hook !== "function") return "no hook";
  const found: unknown = Reflect.apply(hook, undefined, [id]);
  const fulfilled = found instanceof Promise && Reflect.get(found, "status") === "fulfilled";
  return fulfilled ? undefined : found;
}

/** `intl[RETAIN](id)`: marks a namespace a mounted `useTranslations` reads; returns its release. */
export function retain(intl: object, id: string): () => void {
  const hook: unknown = Reflect.get(intl, RETAIN);
  const release: unknown = typeof hook === "function" ? Reflect.apply(hook, undefined, [id]) : 0;
  return () => {
    if (typeof release === "function") Reflect.apply(release, undefined, []);
  };
}

const PREPARE = Symbol.for("typedintl.prepareLocale");

/** `intl[PREPARE](locale)`: what `<IntlProvider locale>` calls when it renders in a new locale. */
export function prepare(intl: object, locale: string): void {
  const hook: unknown = Reflect.get(intl, PREPARE);
  if (typeof hook === "function") Reflect.apply(hook, undefined, [locale]);
}
