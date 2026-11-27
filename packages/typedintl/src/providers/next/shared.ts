import { isFn, isObj } from "@typedintl/shared";
import { createElement, type ReactNode } from "react";
import type {
  DefineLocalizedRoutesConfig,
  LocalizedRouteHelpers,
  LocalizedRoutes,
  PathnameEntry,
} from "../../seo/index.js";
import { isDevelopment } from "../react/internal.js";
import type { LocalizedLinkProps, NextNavigationAdapter } from "./types.js";

const EXTERNAL_HREF_RE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/iu;
const URL_SCHEME_RE = /^[a-z][a-z\d+.-]*$/u;
const NAVIGABLE_SCHEMES: ReadonlySet<string> = new Set(["http", "https", "mailto", "tel"]);

/** True for absolute (`scheme:`) and protocol-relative (`//host`) hrefs. */
export const isExternalHref = (href: string): boolean => EXTERNAL_HREF_RE.test(href);

/**
 * True when `href` uses a scheme other than http(s)/mailto/tel (e.g. `javascript:`, `data:`).
 * Browsers ignore ASCII whitespace and control characters inside a scheme
 * (`"java\tscript:"`), so those are stripped before checking.
 */
export const isUnsafeHref = (href: string): boolean => {
  const colonIndex = href.indexOf(":");
  if (colonIndex === -1) return false;
  let scheme = "";
  for (const char of href.slice(0, colonIndex)) {
    if (char > " ") scheme += char;
  }
  scheme = scheme.toLowerCase();
  return URL_SCHEME_RE.test(scheme) && !NAVIGABLE_SCHEMES.has(scheme);
};

const warnUnsafeHref = (href: string): void => {
  if (isDevelopment()) {
    console.warn(
      `[typedintl] Refusing to navigate to "${href}": only http(s), mailto, and tel URLs are allowed. The link was rendered without an href.`,
    );
  }
};

/** Prefix a root-relative `href` with `/{locale}` when no route table is available. */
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

/**
 * Resolve the href a localized link or router call should use.
 *
 * - Unsafe schemes (`javascript:`, `data:`, ...) return `undefined` (and warn in development):
 *   React 18 does not block them, so the link renders without navigating.
 * - Other external, hash-only (`#top`), and query-only (`?page=2`) hrefs pass through unchanged.
 * - Everything else is localized with `localize`.
 */
export const resolveLocalizedHref = (
  href: string,
  localize: (pathname: string) => string,
): string | undefined => {
  if (isUnsafeHref(href)) {
    warnUnsafeHref(href);
    return undefined;
  }
  return isExternalHref(href) || href.startsWith("#") || href.startsWith("?")
    ? href
    : localize(href);
};

/**
 * `getPathname()` for both entries: external hrefs pass through, others are localized, and unsafe
 * schemes (`javascript:`, `data:`, ... in any case) throw, since the result is typically handed to
 * `redirect()` or rendered.
 */
export const localizePathname = <TLocale extends string>(
  routes: LocalizedRouteHelpers<TLocale>,
  options: {
    readonly href: string;
    readonly locale: TLocale;
    readonly params?: Record<string, string> | undefined;
  },
): string => {
  const { href, locale, params } = options;
  if (isUnsafeHref(href)) {
    throw new Error(
      `[typedintl] getPathname(): refusing "${href}": only http(s), mailto, and tel URLs are allowed`,
    );
  }
  return isExternalHref(href) ? href : routes.withLocale.unsafe(href, locale, params);
};

/** Distinguish a built `LocalizedRoutes` object from its config. */
export const isLocalizedRoutes = <
  TLocale extends string,
  TPathnames extends Record<string, PathnameEntry<TLocale>>,
>(
  value: LocalizedRoutes<TLocale, TPathnames> | DefineLocalizedRoutesConfig<TLocale, TPathnames>,
): value is LocalizedRoutes<TLocale, TPathnames> => isObj(value) && isFn(value["withLocale"]);

/**
 * Render a localized `<a>` (or the adapter's `Link`) for both the client and server entries.
 *
 * @param props - Link props; `props.routes` overrides `boundRoutes`.
 * @param boundRoutes - Route table of a `createLocalizedNavigation` instance, if any.
 * @param activeLocale - Locale used when `props.locale` is omitted.
 * @param adapter - Optional Next.js adapter supplying a `Link` component.
 */
export function renderLocalizedLink<TLocale extends string>(
  props: LocalizedLinkProps<TLocale>,
  boundRoutes: LocalizedRouteHelpers<TLocale> | undefined,
  activeLocale: TLocale | undefined,
  adapter?: NextNavigationAdapter<TLocale>,
): ReactNode {
  const { href, locale, params, routes, prefetch, replace, scroll, shallow, ...anchorProps } =
    props;
  const activeRoutes = routes ?? boundRoutes;
  const requested = locale ?? activeLocale;
  const targetLocale = requested !== undefined && requested.length > 0 ? requested : undefined;
  const resolvedHref = resolveLocalizedHref(href, (pathname) =>
    activeRoutes && targetLocale !== undefined
      ? activeRoutes.withLocale.unsafe(pathname, targetLocale, params)
      : prefixFallback(pathname, targetLocale),
  );

  if (adapter?.Link && resolvedHref !== undefined) {
    return createElement(adapter.Link, {
      ...anchorProps,
      href: resolvedHref,
      ...(prefetch !== undefined && { prefetch }),
      ...(replace !== undefined && { replace }),
      ...(scroll !== undefined && { scroll }),
      ...(shallow !== undefined && { shallow }),
    });
  }
  return createElement("a", { ...anchorProps, href: resolvedHref });
}
