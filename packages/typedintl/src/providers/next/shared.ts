import { createElement, Fragment, type ReactNode } from "react";
import type { CatalogObject, TranslationFn } from "../../core/index.js";
import type {
  DefineLocalizedRoutesConfig,
  LocalizedRoutes,
  PathnameEntry,
} from "../../seo/index.js";
import type { LocalizedLinkProps, NextNavigationAdapter } from "./types.js";

export const isExternalHref = (href: string): boolean => /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href);

export const prefixFallback = (href: string, locale?: string): string => {
  if (!locale || isExternalHref(href) || !href.startsWith("/")) return href;
  return href === "/" ? `/${locale}` : `/${locale}${href}`;
};

const wrapOut = (v: unknown) => (Array.isArray(v) ? createElement(Fragment, null, ...v) : v);

type UntypedTranslationFn = ((...args: unknown[]) => unknown) & {
  match: (...args: unknown[]) => unknown;
  scope: (s: string) => UntypedTranslationFn;
};

export const wrapT = (
  fn: TranslationFn<CatalogObject, string>,
): TranslationFn<CatalogObject, string> => {
  const raw = fn as unknown as UntypedTranslationFn;
  return Object.assign((...args: unknown[]) => wrapOut(raw(...args)), raw, {
    match: (...args: unknown[]) => wrapOut(raw.match(...args)),
    scope: (s: string) => wrapT(raw.scope(s) as unknown as TranslationFn<CatalogObject, string>),
  }) as unknown as TranslationFn<CatalogObject, string>;
};

export const isLocalizedRoutes = <
  TLocale extends string,
  TPathnames extends Record<string, PathnameEntry<TLocale>>,
>(
  v: LocalizedRoutes<TLocale, TPathnames> | DefineLocalizedRoutesConfig<TLocale, TPathnames>,
): v is LocalizedRoutes<TLocale, TPathnames> =>
  typeof (v as LocalizedRoutes).withLocale === "function";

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
