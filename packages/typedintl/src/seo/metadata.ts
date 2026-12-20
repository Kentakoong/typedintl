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
  /**
   * `hreflang` alternates, including `x-default` when the default locale is available. A locale
   * whose URL another locale shares (`prefixMode: "never"` without localized pathnames) is left out:
   * one URL cannot be the page in two languages.
   */
  alternates: HreflangAlternate[];
  /** Same alternates as a `{ hreflang: href }` map (the shape Next.js `alternates.languages` expects). */
  languages: Record<string, string>;
  /** OpenGraph locale metadata. */
  openGraph: OpenGraphLocaleMetadata;
}

/** Options for {@link getSeoMetadata}. */
export interface GetSeoMetadataOptions<TLocale extends string = string> {
  /**
   * Site origin, e.g. `"https://example.com"`. A path is kept as the base path of every URL
   * (`"https://example.com/shop"` for a Next.js `basePath` of `/shop`).
   */
  origin: string;
  /** Locale of the current page. */
  locale: TLocale;
  /**
   * Canonical or localized pathname of the current page: a route key (with `params`) or a concrete
   * path. Any string is accepted (it is not checked against the route table); a path that is no
   * route is used as written.
   */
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

/** How often a page changes, as the sitemap protocol spells it. */
export type SitemapChangeFrequency =
  | "always"
  | "hourly"
  | "daily"
  | "weekly"
  | "monthly"
  | "yearly"
  | "never";

/**
 * One sitemap `<url>` entry, in the shape Next.js `app/sitemap.ts` returns (`MetadataRoute.Sitemap`
 * items), so `getSitemapEntries()` can be returned from it as is.
 */
export interface SitemapEntry {
  /** Absolute URL (`<loc>`). */
  url: string;
  /** Locale of this URL. */
  locale: string;
  /** Localized pathname that `url` was built from. */
  pathname: string;
  /** Alternate-language URLs (`xhtml:link rel="alternate"`), keyed by `hreflang`, with `x-default`. */
  alternates: { languages: Record<string, string> };
  /** `<lastmod>`, from the `lastModified` option. */
  lastModified?: Date | string | undefined;
  /** `<changefreq>`, from the `changeFrequency` option. */
  changeFrequency?: SitemapChangeFrequency | undefined;
  /** `<priority>`, from the `priority` option. */
  priority?: number | undefined;
}

/** The page a sitemap field is computed for. */
export interface SitemapPage<TLocale extends string = string> {
  /** Route key (`"/blog/[slug]"`). */
  routeKey: string;
  /** The param set of a dynamic route. */
  params: Record<string, string> | undefined;
  /** Locale of the entry. */
  locale: TLocale;
}

/** A value for every entry, or one computed per page (`undefined` leaves the field out). */
export type SitemapField<TValue, TLocale extends string = string> =
  | TValue
  | ((page: SitemapPage<TLocale>) => TValue | undefined);

/** Options for {@link getSitemapEntries}. */
export interface GetSitemapEntriesOptions<TLocale extends string = string> {
  /** Site origin, e.g. `"https://example.com"`; a path is kept as the base path of every URL. */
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
  /** `lastModified` of each entry. */
  lastModified?: SitemapField<Date | string, TLocale> | undefined;
  /** `changeFrequency` of each entry. */
  changeFrequency?: SitemapField<SitemapChangeFrequency, TLocale> | undefined;
  /** `priority` of each entry, from 0 to 1. */
  priority?: SitemapField<number, TLocale> | undefined;
}

// The lookbehind starts a match only at the start of a run, so a long run that does not end the
// string is not rescanned from each of its positions (quadratic).
const TRAILING_SLASHES_RE = /(?<!\/)\/+$/u;

/**
 * Joins origin (and its path, kept as a base path) with a localized path; a path that escapes
 * `origin` (e.g. `//evil.com`) falls back to the origin root.
 */
function toOriginUrl(origin: string, path: string, trailingSlash: boolean): string {
  const base = new URL(origin);
  const basePath = base.pathname.replace(TRAILING_SLASHES_RE, "");
  const url = new URL(
    path === "/" && basePath !== ""
      ? `${basePath}${trailingSlash ? "/" : ""}`
      : `${basePath}${path}`,
    base,
  );
  return url.origin === base.origin ? url.toString() : new URL("/", base).toString();
}

/** Matches a region subtag: two letters (`US`) or three digits (`419`). */
const REGION_SUBTAG_RE = /^(?:[a-z]{2}|\d{3})$/iu;

/**
 * The likely region of a tag without one (`en` → `US`, `zh-Hant` → `TW`: CLDR likely subtags), or
 * `undefined`. Arabic is `AR`, as Open Graph's (Facebook's) locale list names it, not its likely
 * `EG`.
 */
function likelyRegion(tag: string, language: string): string | undefined {
  const lower = language.toLowerCase();
  if (lower === "ar") return "AR";
  // An undetermined language has no likely territory of its own (CLDR's `und` → `en-US` is a default).
  if (lower === "und") return undefined;
  try {
    return new Intl.Locale(tag).maximize().region;
  } catch {
    return undefined;
  }
}

/**
 * Converts a locale to Open Graph's `language_TERRITORY` form: `en-US` → `en_US`, and a tag
 * without a region gets its likely territory (`en` → `en_US`, `zh-Hant` → `zh_TW`; `und` gets none). Script and
 * variant subtags are dropped (`zh-Hant-TW` → `zh_TW`).
 */
function toOgLocale(locale: string): string {
  const parts = locale.split("-");
  const language = parts[0] ?? locale;
  const region =
    parts.slice(1).find((part) => REGION_SUBTAG_RE.test(part)) ?? likelyRegion(locale, language);
  return region === undefined ? language : `${language}_${region.toUpperCase()}`;
}

/**
 * `hreflang` to URL for each locale in `available` whose URL no other one shares, then `x-default`
 * (the default locale's URL) when the default locale is among them.
 */
function alternateLanguages<TLocale extends string>(
  urlFor: (locale: TLocale) => string,
  available: readonly TLocale[],
  defaultLocale: TLocale,
): Record<string, string> {
  const hrefs = available.map((locale) => urlFor(locale));
  const languages: Record<string, string> = {};
  for (const [index, href] of hrefs.entries()) {
    const locale = available[index];
    if (locale !== undefined && hrefs.indexOf(href) === hrefs.lastIndexOf(href)) {
      languages[locale] = href;
    }
  }
  const defaultHref = languages[defaultLocale];
  if (defaultHref !== undefined) languages["x-default"] = defaultHref;
  return languages;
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
  const urlFor = (target: TLocale): string =>
    toOriginUrl(origin, routes.withLocale.unsafe(pathname, target, params), routes.trailingSlash);

  const routeAvailable = routes.getAvailableLocales(pathname);
  const available = availableLocales
    ? routeAvailable.filter((candidate) => availableLocales.includes(candidate))
    : routeAvailable;
  const languages = alternateLanguages(urlFor, available, routes.defaultLocale);

  return {
    canonical: urlFor(locale),
    alternates: Object.entries(languages).map(([hreflang, href]) => ({ hreflang, href })),
    languages,
    openGraph: {
      locale: toOgLocale(locale),
      alternateLocale: available
        .filter((candidate) => candidate !== locale)
        .map((candidate) => toOgLocale(candidate)),
    },
  };
}

/** True for route keys containing `[param]` or `:param` segments. */
function isDynamicTemplate(path: string): boolean {
  return path.includes("[") || path.includes(":");
}

/** A sitemap field's value for `page`. */
const fieldOf = <TValue extends Date | string | number, TLocale extends string>(
  field: SitemapField<TValue, TLocale> | undefined,
  page: SitemapPage<TLocale>,
): TValue | undefined => (typeof field === "function" ? field(page) : field);

/**
 * Generates localized sitemap entries with `hreflang` alternates (`alternates.languages`, with
 * `x-default` when the page is available in `defaultLocale`), in the shape Next.js `app/sitemap.ts`
 * returns.
 *
 * @param options - Origin, routes, optional route keys / dynamic param sets, and per-entry fields.
 * @returns One entry per localized URL, deduplicated by URL.
 * @example
 * ```ts
 * // app/sitemap.ts
 * export default function sitemap(): MetadataRoute.Sitemap {
 *   return getSitemapEntries({ origin: "https://example.com", routes, changeFrequency: "weekly" });
 * }
 * ```
 */
export function getSitemapEntries<TLocale extends string = string>(
  options: GetSitemapEntriesOptions<TLocale>,
): SitemapEntry[] {
  const { origin, routes, paths, dynamicParams } = options;
  const entries: SitemapEntry[] = [];
  const seenUrls = new Set<string>();

  for (const routeKey of paths ?? Object.keys(routes.pathnames)) {
    const paramSets = dynamicParams?.[routeKey] ?? [];
    // A dynamic route without param sets has no concrete URL.
    if (paramSets.length === 0 && isDynamicTemplate(routeKey)) continue;
    for (const params of paramSets.length > 0 ? paramSets : [undefined]) {
      const available = routes.getAvailableLocales(routeKey);
      const pathFor = (locale: TLocale): string =>
        routes.withLocale.unsafe(routeKey, locale, params);
      const urlFor = (locale: TLocale): string =>
        toOriginUrl(origin, pathFor(locale), routes.trailingSlash);
      const languages = alternateLanguages(urlFor, available, routes.defaultLocale);

      for (const locale of available) {
        const url = urlFor(locale);
        if (seenUrls.has(url)) continue;
        seenUrls.add(url);
        const page: SitemapPage<TLocale> = { routeKey, params, locale };
        const lastModified = fieldOf(options.lastModified, page);
        const changeFrequency = fieldOf(options.changeFrequency, page);
        const priority = fieldOf(options.priority, page);
        entries.push({
          url,
          locale,
          pathname: pathFor(locale),
          alternates: { languages: { ...languages } },
          ...(lastModified === undefined ? {} : { lastModified }),
          ...(changeFrequency === undefined ? {} : { changeFrequency }),
          ...(priority === undefined ? {} : { priority }),
        });
      }
    }
  }

  return entries;
}
