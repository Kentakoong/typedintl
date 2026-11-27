import type { LocalizedRoutes } from "./routes.js";

export interface HreflangAlternate {
  hreflang: string;
  href: string;
}

export interface OpenGraphLocaleMetadata {
  locale: string;
  alternateLocale: string[];
}

export interface SeoMetadata {
  canonical: string;
  alternates: HreflangAlternate[];
  languages: Record<string, string>;
  openGraph: OpenGraphLocaleMetadata;
}

export interface GetSeoMetadataOptions<TLocale extends string = string> {
  origin: string;
  locale: TLocale;
  pathname: string;
  routes: LocalizedRoutes<TLocale>;
  availableLocales?: readonly TLocale[] | undefined;
  params?: Record<string, string> | undefined;
}

export interface SitemapAlternate {
  rel: "alternate";
  hreflang: string;
  href: string;
}

export interface SitemapEntry {
  url: string;
  locale: string;
  pathname: string;
  "xhtml:link": SitemapAlternate[];
}

export interface GetSitemapEntriesOptions<TLocale extends string = string> {
  origin: string;
  routes: LocalizedRoutes<TLocale>;
  paths?: readonly string[] | undefined;
  dynamicParams?: Record<string, readonly Record<string, string>[]> | undefined;
}

function toOriginUrl(origin: string, localizedPath: string): string {
  return new URL(localizedPath, origin).toString();
}

function toOgLocale(locale: string): string {
  return locale.replaceAll("-", "_");
}

function resolveAvailableLocales<TLocale extends string>(
  routes: LocalizedRoutes<TLocale>,
  pathname: string,
  explicitAvailable?: readonly TLocale[],
): TLocale[] {
  const routeAvailable = routes.getAvailableLocales(pathname);
  if (!explicitAvailable) {
    return routeAvailable;
  }
  const allowed = new Set<TLocale>(explicitAvailable);
  return routeAvailable.filter((loc) => allowed.has(loc));
}

/**
 * Generates canonical URL, `hreflang` alternates (with `x-default` emitted only
 * when the page is available in `routes.defaultLocale`), and OpenGraph locale
 * metadata for a localized page.
 */
export function getSeoMetadata<TLocale extends string = string>(
  options: GetSeoMetadataOptions<TLocale>,
): SeoMetadata {
  const { origin, locale, pathname, routes, availableLocales, params } = options;

  const available = resolveAvailableLocales(routes, pathname, availableLocales);
  const canonicalPath = routes.withLocale(pathname, locale, params);
  const canonical = toOriginUrl(origin, canonicalPath);

  const alternates: HreflangAlternate[] = [];
  const languages: Record<string, string> = {};

  for (const loc of available) {
    const href = toOriginUrl(origin, routes.withLocale(pathname, loc, params));
    alternates.push({ hreflang: loc, href });
    languages[loc] = href;
  }

  if (available.includes(routes.defaultLocale)) {
    const defaultHref = toOriginUrl(
      origin,
      routes.withLocale(pathname, routes.defaultLocale, params),
    );
    alternates.push({ hreflang: "x-default", href: defaultHref });
    languages["x-default"] = defaultHref;
  }

  const alternateLocale = available.filter((loc) => loc !== locale).map((loc) => toOgLocale(loc));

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

function isDynamicTemplate(path: string): boolean {
  return path.includes("[") || path.includes(":");
}

/**
 * Generates localized sitemap entries with `xhtml:link` `rel="alternate"`
 * `hreflang` links (and conditional `x-default` when available in `defaultLocale`).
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

    const xhtmlLinks: SitemapAlternate[] = available.map((loc) => ({
      rel: "alternate",
      hreflang: loc,
      href: toOriginUrl(origin, routes.withLocale(target.pathname, loc, target.params)),
    }));

    if (available.includes(routes.defaultLocale)) {
      xhtmlLinks.push({
        rel: "alternate",
        hreflang: "x-default",
        href: toOriginUrl(
          origin,
          routes.withLocale(target.pathname, routes.defaultLocale, target.params),
        ),
      });
    }

    for (const loc of available) {
      const localizedPath = routes.withLocale(target.pathname, loc, target.params);
      const url = toOriginUrl(origin, localizedPath);
      if (seenUrls.has(url)) {
        continue;
      }
      seenUrls.add(url);

      entries.push({
        url,
        locale: loc,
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
