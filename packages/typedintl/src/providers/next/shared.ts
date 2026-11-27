import { isFn, isObj } from "@typedintl/shared";
import { createElement, Fragment, type ReactNode } from "react";
import type { CatalogObject, TranslationFn } from "../../core/index.js";
import type {
  DefineLocalizedRoutesConfig,
  LocalizedRoutes,
  PathnameEntry,
} from "../../seo/index.js";
import type { LocalizedLinkProps, NextNavigationAdapter } from "./types.js";

const EXTERNAL_HREF_RE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/iu;

export const isExternalHref = (href: string): boolean => EXTERNAL_HREF_RE.test(href);

export const prefixFallback = (href: string, locale?: string): string => {
  if (
    locale === undefined ||
    locale.length === 0 ||
    isExternalHref(href) ||
    !href.startsWith("/")
  ) {
    return href;
  }
  return href === "/" ? `/${locale}` : `/${locale}${href}`;
};

function isReactNodeList(v: unknown): v is readonly ReactNode[] {
  return Array.isArray(v);
}

const wrapOut = (v: unknown): unknown =>
  isReactNodeList(v) ? createElement(Fragment, null, ...v) : v;

type UntypedTranslationFn = ((...args: unknown[]) => unknown) & {
  match: (...args: unknown[]) => unknown;
  scope: (s: string) => unknown;
};

export const wrapT = (
  fn: TranslationFn<CatalogObject, string>,
): TranslationFn<CatalogObject, string> => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Wrapping overloaded TranslationFn to intercept rich-text arrays
  const raw = fn as unknown as UntypedTranslationFn;
  const wrapped = Object.assign((...args: unknown[]) => wrapOut(raw(...args)), raw, {
    match: (...args: unknown[]) => wrapOut(raw.match(...args)),
    scope: (s: string) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Re-wrap scoped TranslationFn overload
      return wrapT(raw.scope(s) as TranslationFn<CatalogObject, string>);
    },
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Preserve overloaded TranslationFn signature after Proxy/assign wrapping
  return wrapped as unknown as TranslationFn<CatalogObject, string>;
};

export const isLocalizedRoutes = <
  TLocale extends string,
  TPathnames extends Record<string, PathnameEntry<TLocale>>,
>(
  v: LocalizedRoutes<TLocale, TPathnames> | DefineLocalizedRoutesConfig<TLocale, TPathnames>,
): v is LocalizedRoutes<TLocale, TPathnames> => isObj(v) && isFn(v["withLocale"]);

export function renderBoundLink<
  TLocale extends string,
  TPathnames extends Record<string, PathnameEntry<TLocale>>,
>(
  props: LocalizedLinkProps<TLocale>,
  routes: LocalizedRoutes<TLocale, TPathnames>,
  activeLocale: TLocale,
  adapter?: NextNavigationAdapter<TLocale>,
): ReactNode {
  const {
    href,
    locale,
    params,
    routes: overrideRoutes,
    prefetch,
    replace,
    scroll,
    shallow,
    ...rest
  } = props;
  const activeRoutes = overrideRoutes ?? routes;
  const resolvedHref = isExternalHref(href)
    ? href
    : activeRoutes.withLocale(href, locale ?? activeLocale, params);

  if (adapter?.Link) {
    return createElement(adapter.Link, {
      ...rest,
      href: resolvedHref,
      ...(prefetch !== undefined && { prefetch }),
      ...(replace !== undefined && { replace }),
      ...(scroll !== undefined && { scroll }),
      ...(shallow !== undefined && { shallow }),
    });
  }
  return createElement("a", { ...rest, href: resolvedHref });
}
