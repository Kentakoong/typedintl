import { isFn, isObj } from "@typedintl/shared";
import { createElement, type ReactNode } from "react";
import type { ErrorBindingLike } from "../../core/define-types.js";
import type { SyntaxAdapter } from "../../core/index.js";
import type { ErrorRegistry } from "../../errors/registry/types.js";
import type {
  DefineLocalizedRoutesConfig,
  LocalizedRouteHelpers,
  LocalizedRoutes,
  PathnameEntry,
} from "../../seo/index.js";
import {
  retypeAtBoundary,
  toReactTranslationFn,
  type ErasedIntl,
  type ErasedReactTranslationFn,
} from "../react/internal.js";
import type { LocalizedLinkProps, NextIntlConfig, NextNavigationAdapter } from "./types.js";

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
  // Inline (not a helper call) so production bundles drop the message.
  if (typeof process !== "undefined" && process.env.NODE_ENV !== "production") {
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

/** Same well-known symbol as `core/define.ts`: the `createIntl` options of a `defineI18n` result. */
const I18N_SETUP = Symbol.for("typedintl.i18nSetup");

/** `createNextIntl` config with its generics erased. */
export type ErasedNextIntlConfig = NextIntlConfig<
  Record<string, object | undefined>,
  string,
  SyntaxAdapter
>;

/**
 * Normalize the two `createNextIntl` call forms: a config object, or a `defineI18n` result plus
 * routing options (its catalogs, `load`, syntax and fallbacks become the config).
 */
export function toNextIntlConfig(
  input: unknown,
  options: object | undefined,
): ErasedNextIntlConfig {
  const setup: unknown = isObj(input) ? Reflect.get(input, I18N_SETUP) : undefined;
  // The two overloads type both forms; `setup` is the createIntl options defineI18n stored.
  return retypeAtBoundary<ErasedNextIntlConfig>(isObj(setup) ? { ...setup, ...options } : input);
}

/** Same well-known symbol as `core/define.ts`: the `errors` binding of a `defineI18n` result. */
const ERROR_BINDING = Symbol.for("typedintl.errorBinding");

const isErrorBinding = (value: unknown): value is ErrorBindingLike =>
  isObj(value) && isObj(value["registry"]) && isFn(value["create"]);

/** The `errors` binding of a `defineI18n` result passed to `createNextIntl`, if any. */
export function errorBindingOf(input: unknown): ErrorBindingLike | undefined {
  const binding: unknown = isObj(input) ? Reflect.get(input, ERROR_BINDING) : undefined;
  return isErrorBinding(binding) ? binding : undefined;
}

export type { ErrorBindingLike, ErrorRegistry };

/** The instance for a requested locale (`undefined`: the active or request locale), loaded. */
export type IntlFor = (requested: string | undefined) => Promise<ErasedIntl>;

type TranslationsArg =
  | string
  | { readonly locale?: string | undefined; readonly namespace?: string | undefined };

/** `getTranslations` for both entries: the instance from `intlFor`, scoped to the namespace. */
export const createGetTranslations =
  (intlFor: IntlFor) =>
  async (arg?: TranslationsArg): Promise<ErasedReactTranslationFn> => {
    const options = typeof arg === "object" ? arg : undefined;
    const namespace = typeof arg === "string" ? arg : options?.namespace;
    const intl = await intlFor(options?.locale);
    return toReactTranslationFn(
      namespace !== undefined && namespace.length > 0 ? intl.t.scope(namespace) : intl.t,
    );
  };

/**
 * `getErrorClient` and `useErrorClient` for an `errors` binding (nothing without one).
 *
 * @param binding - The binding of the `defineI18n` result.
 * @param intlFor - Instance resolver of the entry.
 * @param useErrorClient - The entry's hook (the server one throws).
 * @returns The members to spread into the `createNextIntl` result.
 */
export function createErrorClients(
  binding: ErrorBindingLike | undefined,
  intlFor: IntlFor,
  useErrorClient: (binding: ErrorBindingLike) => unknown,
): object {
  if (binding === undefined) return {};
  return {
    getErrorClient: async (options?: { readonly locale?: string | undefined }) =>
      binding.create(await intlFor(options?.locale)),
    useErrorClient: () => useErrorClient(binding),
  };
}
