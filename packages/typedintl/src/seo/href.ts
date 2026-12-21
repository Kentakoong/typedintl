import { type IgnoredPaths, isIgnoredRoutedPath } from "./ignored-paths.js";
import { decodeUnreserved } from "./path-locale.js";
import type { LocalizedRouteHelpers } from "./routes.js";

/** Options for {@link localizeSiteHref}. */
export interface LocalizeSiteHrefOptions {
  /**
   * The paths the server's locale redirect answers itself and leaves alone: the `ignoredPaths` of
   * `resolveLocaleRoute` (prefixes, or a test of the path without its locale segment). Such a link,
   * and a file such as `/favicon.ico`, is returned as it is.
   */
  readonly ignoredPaths?: IgnoredPaths | undefined;
}

/** A path of this site: one `/`, then no second slash or backslash (`//host`, `/\host`). */
const SITE_PATH_RE = /^\/(?![/\\])/u;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001F\u007F]/u;
const SUFFIX_RE = /[?#]/u;

/**
 * A stored link as the address the server's locale redirect would send it to, so the link goes
 * there in one step: a page path that names no locale gets `locale` in front (`/explore` is
 * `/en/explore`), with its `?query#hash` kept, and a path that names a locale already keeps that
 * locale (`/TH/explore` is `/th/explore`, whatever `locale` is). A first segment that only looks
 * like a locale (`/xx/explore`) is a page path.
 *
 * Everything else is returned exactly as given: a path under `ignoredPaths` or a file, and what is
 * not a path of this site (an `http(s)` address, `mailto:`, `//host`, `/\host`, a `?query` or
 * `#hash` alone, an empty value, a value with a control character). It never turns such a value
 * into a followable address.
 *
 * Unlike `routes.localizeHref`, which sends any path to the locale it is given (a language
 * switcher), this keeps the locale a stored path names.
 *
 * @param routes - The routes from `defineLocalizedRoutes` (its prefix mode, trailing slash and
 * pathnames apply, as `withLocale` applies them).
 * @param href - The stored href.
 * @param locale - The locale of the page the link is on.
 * @param options - `ignoredPaths`.
 * @returns The href to link to.
 * @example
 * ```ts
 * localizeSiteHref(routes, "/explore?tab=new#top", "th"); // "/th/explore?tab=new#top"
 * localizeSiteHref(routes, "/en/explore", "th"); // "/en/explore"
 * localizeSiteHref(routes, "/api/health", "th", { ignoredPaths: ["/api"] }); // "/api/health"
 * ```
 */
export function localizeSiteHref<TLocale extends string>(
  routes: Pick<LocalizedRouteHelpers<TLocale>, "match" | "withLocale">,
  href: string,
  locale: TLocale,
  options?: LocalizeSiteHrefOptions,
): string {
  if (!SITE_PATH_RE.test(href) || CONTROL_RE.test(href)) return href;
  const cut = href.search(SUFFIX_RE);
  const named = routes.match(decodeUnreserved(cut === -1 ? href : href.slice(0, cut)));
  if (isIgnoredRoutedPath(named.pathname, options?.ignoredPaths)) return href;
  return routes.withLocale.unsafe(href, named.localeSource === "prefix" ? named.locale : locale);
}
