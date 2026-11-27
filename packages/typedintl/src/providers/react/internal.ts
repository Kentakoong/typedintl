import { createElement, Fragment, type ReactNode } from "react";
import type { CatalogObject, IntlInstance, TranslationFn } from "../../core/index.js";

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

type LooseTranslationFn = ((...args: readonly unknown[]) => unknown) & {
  readonly match: (...args: readonly unknown[]) => unknown;
  readonly scope: (namespace: string) => unknown;
};

/**
 * Wrap a core translation function so rich-text results (segment arrays) render as a
 * `ReactNode`. Every other member (`list`, `map`, ...) is copied through unchanged, and
 * `scope()` returns a wrapped function too.
 */
export const toReactTranslationFn = (translate: unknown): ErasedReactTranslationFn => {
  const loose = retypeAtBoundary<LooseTranslationFn>(translate);
  return retypeAtBoundary<ErasedReactTranslationFn>(
    Object.assign((...args: readonly unknown[]) => renderRichText(loose(...args)), loose, {
      match: (...args: readonly unknown[]) => renderRichText(loose.match(...args)),
      scope: (namespace: string) => toReactTranslationFn(loose.scope(namespace)),
    }),
  );
};

/** True outside production builds. Bundlers statically replace `process.env.NODE_ENV`. */
export const isDevelopment = (): boolean =>
  typeof process !== "undefined" && process.env.NODE_ENV !== "production";

/**
 * Observe a promise we intentionally do not await (for example `setLocale()` started from an
 * effect or a navigation call) so a failed catalog load never becomes an unhandled rejection.
 * The failure is reported with `console.error` in development and swallowed in production;
 * the previous locale simply stays active.
 */
export const reportRejection = (promise: Promise<unknown>): void => {
  promise.catch((error: unknown) => {
    if (isDevelopment()) console.error("[typedintl] Failed to switch locale:", error);
  });
};
