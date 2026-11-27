import type { LocalizedRouteHelpers } from "./routes.js";

/** One `<link rel="alternate" hreflang>` target. */
export interface HreflangAlternate {
  /** Locale tag, or `"x-default"`. */
  hreflang: string;
  /** Absolute URL of the localized page. */
  href: string;
}

/** OpenGraph locale fields. */
export interface OpenGraphLocaleMetadata {
  /** Current locale as an OpenGraph value, e.g. `"en_US"`. */
  locale: string;
  /** Other available locales as OpenGraph values. */
  alternateLocale: string[];
}

/** Result of {@link getSeoMetadata}. */
export interface SeoMetadata {
  /** Absolute canonical URL of the current page. */
  canonical: string;
  /** `hreflang` alternates, including `x-default` when the default locale is available. */
  alternates: HreflangAlternate[];
  /** Same alternates as a `{ hreflang: href }` map (the shape Next.js `alternates.languages` expects). */
  languages: Record<string, string>;
  /** OpenGraph locale metadata. */
  openGraph: OpenGraphLocaleMetadata;
}

/** Options for {@link getSeoMetadata}. */
export interface GetSeoMetadataOptions<TLocale extends string = string> {
  /** Site origin, e.g. `"https://example.com"`. */
  origin: string;
  /** Locale of the current page. */
  locale: TLocale;
  /** Canonical or localized pathname of the current page. */
  pathname: string;
  /** Route helpers from `defineLocalizedRoutes` (any route table). */
  routes: LocalizedRouteHelpers<TLocale>;
  /**
   * Restrict alternates to these locales (intersected with the locales the route supports).
   * @default undefined (all locales the route supports)
   */
  availableLocales?: readonly TLocale[] | undefined;
  /**
   * Values for dynamic route segments.
   * @default undefined
   */
  params?: Record<string, string> | undefined;
}

/** One `xhtml:link` alternate in a sitemap entry. */
export interface SitemapAlternate {
  /** Always `"alternate"`. */
  rel: "alternate";
  /** Locale tag, or `"x-default"`. */
  hreflang: string;
  /** Absolute URL of the localized page. */
  href: string;
}

/** One sitemap `<url>` entry. */
export interface SitemapEntry {
  /** Absolute URL (`<loc>`). */
  url: string;
  /** Locale of this URL. */
  locale: string;
  /** Localized pathname that `url` was built from. */
  pathname: string;
  /** Alternate-language links for this page. */
  "xhtml:link": SitemapAlternate[];
}

/** Options for {@link getSitemapEntries}. */
export interface GetSitemapEntriesOptions<TLocale extends string = string> {
  /** Site origin, e.g. `"https://example.com"`. */
  origin: string;
  /** Route helpers from `defineLocalizedRoutes` (any route table). */
  routes: LocalizedRouteHelpers<TLocale> & { readonly pathnames: object };
  /**
   * Route keys to include.
   * @default Object.keys(routes.pathnames)
   */
  paths?: readonly string[] | undefined;
  /**
   * Param sets per dynamic route key; each set yields one page. Dynamic routes without a set are skipped.
   * @default undefined
   */
  dynamicParams?: Record<string, readonly Record<string, string>[]> | undefined;
}

/** Joins origin and path; a path that escapes `origin` (e.g. `//evil.com`) falls back to the origin root. */
function toOriginUrl(origin: string, localizedPath: string): string {
  const base = new URL(origin);
  const url = new URL(localizedPath, base);
  return url.origin === base.origin ? url.toString() : new URL("/", base).toString();
}

/** Matches a region subtag: two letters (`US`) or three digits (`419`). */
const REGION_SUBTAG_RE = /^(?:[a-z]{2}|\d{3})$/iu;

/** Converts `en-US` to OpenGraph's `en_US` form (script and variant subtags are dropped). */
function toOgLocale(locale: string): string {
  const parts = locale.split("-");
  const language = parts[0] ?? locale;
  const region = parts.slice(1).find((part) => REGION_SUBTAG_RE.test(part));
  return region === undefined ? language : `${language}_${region.toUpperCase()}`;
}

function resolveAvailableLocales<TLocale extends string>(
  routes: LocalizedRouteHelpers<TLocale>,
  pathname: string,
  explicitAvailable?: readonly TLocale[],
): TLocale[] {
  const routeAvailable = routes.getAvailableLocales(pathname);
  if (!explicitAvailable) {
    return routeAvailable;
  }
  const allowed = new Set<TLocale>(explicitAvailable);
  return routeAvailable.filter((candidate) => allowed.has(candidate));
}

/**
 * Generates canonical URL, `hreflang` alternates (with `x-default` emitted only
 * when the page is available in `routes.defaultLocale`), and OpenGraph locale
 * metadata for a localized page.
 *
 * @param options - Origin, current locale and pathname, and the routes object.
 * @returns Canonical URL, alternates, a `languages` map and OpenGraph locales.
 * @example
 * ```ts
 * const routes = defineLocalizedRoutes({ locales: ["en", "de"], defaultLocale: "en", prefixMode: "as-needed" });
 * const seo = getSeoMetadata({ origin: "https://example.com", locale: "de", pathname: "/about", routes });
 * seo.canonical; // "https://example.com/de/about"
 * ```
 */
export function getSeoMetadata<TLocale extends string = string>(
  options: GetSeoMetadataOptions<TLocale>,
): SeoMetadata {
  const { origin, locale, pathname, routes, availableLocales, params } = options;

  const available = resolveAvailableLocales(routes, pathname, availableLocales);
  const canonicalPath = routes.withLocale.unsafe(pathname, locale, params);
  const canonical = toOriginUrl(origin, canonicalPath);

  const alternates: HreflangAlternate[] = [];
  const languages: Record<string, string> = {};

  for (const availableLocale of available) {
    const href = toOriginUrl(origin, routes.withLocale.unsafe(pathname, availableLocale, params));
    alternates.push({ hreflang: availableLocale, href });
    languages[availableLocale] = href;
  }

  if (available.includes(routes.defaultLocale)) {
    const defaultHref = toOriginUrl(
      origin,
      routes.withLocale.unsafe(pathname, routes.defaultLocale, params),
    );
    alternates.push({ hreflang: "x-default", href: defaultHref });
    languages["x-default"] = defaultHref;
  }

  const alternateLocale = available
    .filter((candidate) => candidate !== locale)
    .map((candidate) => toOgLocale(candidate));

  return {
    canonical,
    alternates,
    languages,
    openGraph: {
      locale: toOgLocale(locale),
      alternateLocale,
    },
  };
}

/** True for route keys containing `[param]` or `:param` segments. */
function isDynamicTemplate(path: string): boolean {
  return path.includes("[") || path.includes(":");
}

/**
 * Generates localized sitemap entries with `xhtml:link` `rel="alternate"`
 * `hreflang` links (and conditional `x-default` when available in `defaultLocale`).
 *
 * @param options - Origin, routes, and optional route keys / dynamic param sets.
 * @returns One entry per localized URL, deduplicated by URL.
 * @example
 * ```ts
 * const entries = getSitemapEntries({ origin: "https://example.com", routes, paths: ["/", "/about"] });
 * ```
 */
export function getSitemapEntries<TLocale extends string = string>(
  options: GetSitemapEntriesOptions<TLocale>,
): SitemapEntry[] {
  const { origin, routes, paths, dynamicParams } = options;
  const routeKeys = paths ? [...paths] : Object.keys(routes.pathnames);

  const targets: Array<{
    pathname: string;
    params?: Record<string, string> | undefined;
  }> = [];

  for (const key of routeKeys) {
    const paramSets = dynamicParams?.[key];
    if (paramSets && paramSets.length > 0) {
      for (const params of paramSets) {
        targets.push({ pathname: key, params });
      }
    } else if (!isDynamicTemplate(key)) {
      targets.push({ pathname: key });
    }
  }

  const entries: SitemapEntry[] = [];
  const seenUrls = new Set<string>();

  for (const target of targets) {
    const available = routes.getAvailableLocales(target.pathname);
    if (available.length === 0) {
      continue;
    }

    const xhtmlLinks: SitemapAlternate[] = available.map((availableLocale) => ({
      rel: "alternate",
      hreflang: availableLocale,
      href: toOriginUrl(
        origin,
        routes.withLocale.unsafe(target.pathname, availableLocale, target.params),
      ),
    }));

    if (available.includes(routes.defaultLocale)) {
      xhtmlLinks.push({
        rel: "alternate",
        hreflang: "x-default",
        href: toOriginUrl(
          origin,
          routes.withLocale.unsafe(target.pathname, routes.defaultLocale, target.params),
        ),
      });
    }

    for (const availableLocale of available) {
      const localizedPath = routes.withLocale.unsafe(
        target.pathname,
        availableLocale,
        target.params,
      );
      const url = toOriginUrl(origin, localizedPath);
      if (seenUrls.has(url)) {
        continue;
      }
      seenUrls.add(url);

      entries.push({
        url,
        locale: availableLocale,
        pathname: localizedPath,
        "xhtml:link": xhtmlLinks.map((link) => ({
          rel: link.rel,
          hreflang: link.hreflang,
          href: link.href,
        })),
      });
    }
  }

  return entries;
}
