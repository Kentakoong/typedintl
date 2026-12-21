import { createElement, Fragment, type ReactNode } from "react";
import type { CatalogObject, IntlInstance, TranslationFn } from "../../core/index.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

/**
 * An intl instance with its catalog, locale, and syntax generics erased. This is the shape
 * stored in React context and in the Next.js per-locale caches.
 */
export type ErasedIntl = IntlInstance<CatalogObject, string, string>;

/** A rich-text-aware translation function with its catalog and syntax generics erased. */
export type ErasedReactTranslationFn = TranslationFn<CatalogObject, string, ReactNode>;

/**
 * The one sanctioned type assertion for the React and Next.js providers.
 *
 * Why it exists: a React context (and the Next.js request caches) can hold only a single,
 * non-generic value type, so the intl instance is stored with its catalog/locale/syntax
 * generics erased (`ErasedIntl`). The public hooks (`useTranslations<TCatalog>()`,
 * `useLocale<TLocale>()`, `createReactIntl(intl)`) re-attach those generics on the way out.
 * TypeScript cannot prove that round trip, because the generics are invariant and
 * `TranslationFn` is an overloaded, conditional type. The value itself is never transformed
 * here: this is purely a compile-time re-labelling at the provider boundary, routed through
 * one function so every such site is greppable and justified in one place.
 *
 * Do not use it for anything that changes the runtime shape of a value.
 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-parameters -- see JSDoc above: variance erasure at the provider/context boundary
export const retypeAtBoundary = <TTarget>(value: unknown): TTarget => value as TTarget;

function isReactNodeList(value: unknown): value is readonly ReactNode[] {
  return Array.isArray(value);
}

/** Wrap rich-text segment arrays in a keyless `Fragment` so React never warns about keys. */
const renderRichText = (value: unknown): unknown =>
  isReactNodeList(value) ? createElement(Fragment, null, ...value) : value;

type LooseTranslationFn = ((key: unknown, params: unknown) => unknown) & {
  readonly match: (key: unknown, value: unknown, params: unknown) => unknown;
  readonly scope: (namespace: unknown, subtree?: string) => object;
};

/**
 * Wrap a core translation function so rich-text results (segment arrays) render as a
 * `ReactNode`. Every other member (`list`, `map`, ...) is copied through unchanged, and
 * `scope()` returns a wrapped function too, one per namespace for the life of the wrapper (as
 * the core `t.scope()` does), so `t.scope("a")` keeps its identity across renders until `t`
 * itself changes. The wrappers take the core functions' fixed arity (rather than `...args`), so
 * a `t()` call allocates no rest array.
 */
export const toReactTranslationFn = (translate: unknown): ErasedReactTranslationFn => {
  const loose = retypeAtBoundary<LooseTranslationFn>(translate);
  // Keyed by the core scoped translator (one per namespace, bounded by its own memo), and per
  // wrapper: `useTranslations` makes a new `t` when its output changes, and its scopes follow.
  // Created on first use: most translators never scope.
  let scopes: WeakMap<object, ErasedReactTranslationFn> | undefined;
  return retypeAtBoundary<ErasedReactTranslationFn>(
    Object.assign((key: unknown, params: unknown) => renderRichText(loose(key, params)), loose, {
      match: (key: unknown, value: unknown, params: unknown) =>
        renderRichText(loose.match(key, value, params)),
      // Every argument passes through: `t.scope(namespace, "errors")` scopes below `errors`.
      scope: (namespace: unknown, subtree?: string) => {
        const core =
          subtree === undefined ? loose.scope(namespace) : loose.scope(namespace, subtree);
        scopes ??= new WeakMap<object, ErasedReactTranslationFn>();
        let scoped = scopes.get(core);
        if (scoped === undefined) {
          scoped = toReactTranslationFn(core);
          scopes.set(core, scoped);
        }
        return scoped;
      },
    }),
  );
};

/**
 * Observe a promise we intentionally do not await (for example `setLocale()` started from an
 * effect or a navigation call) so a failed catalog load never becomes an unhandled rejection.
 * The failure is reported with `console.error` in development and swallowed in production;
 * the previous locale simply stays active.
 */
export const reportRejection = (promise: Promise<unknown>): void => {
  promise.catch((error: unknown) => {
    // Inline (not a helper call) so production bundles drop the message.
    if (
      typeof process === "object" &&
      typeof Deno !== "object" &&
      process.env.NODE_ENV !== "production"
    )
      console.error("[typedintl] Failed to switch locale:", error);
  });
};

/** Options of `useErrorClient`. */
export interface UseErrorClientOptions {
  /**
   * Wait (suspend) for a registry given as a loader, so the component never renders the generic
   * copy for a code the registry knows. It needs React 19 (`use()`) and a `Suspense` boundary.
   * By default the hook neither loads nor waits: it renders again when the registry arrives, and on
   * the server and during hydration it renders the generic copy, so the correct message in the
   * server-rendered HTML needs `suspense: true`.
   * @default false
   */
  readonly suspense?: boolean | undefined;
}
