import { decodeUnreserved, firstSegment, normalizeBasePath, stripBase } from "./path-locale.js";
import {
  DOT_SEGMENT_RE,
  type IgnoredPaths,
  isIgnoredRoutedPath,
  localizedPath,
} from "./route-rules.js";
import type { LocalizedRouteHelpers } from "./routes.js";

/** Options for {@link localizeSiteHref}. */
export interface LocalizeSiteHrefOptions {
  /**
   * The path the app is served under, as the router's `basePath` (`"/admin"`): the locale goes
   * after it, and a path outside it is returned as given.
   * @default "" (the site root)
   */
  readonly basePath?: string | undefined;
  /**
   * The paths the server's locale redirect answers itself and leaves alone: the `ignoredPaths` of
   * `resolveLocaleRoute` (prefixes, or a test of the path without its base path and locale). Such
   * a link, and a file such as `/favicon.ico`, is returned as it is.
   */
  readonly ignoredPaths?: IgnoredPaths | undefined;
}

/** A path of this site: one `/`, then no second slash or backslash (`//host`, `/\host`). */
const SITE_PATH_RE = /^\/(?![/\\])/u;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001F\u007F]/u;
const SUFFIX_RE = /[?#]/u;

/**
 * The path of a stored href as a router's request has it, and its `?query#hash`: `\` read as `/`
 * and dot segments resolved. `undefined` for what is not a path of this site.
 */
function sitePath(href: string): { raw: string; suffix: string } | undefined {
  if (!SITE_PATH_RE.test(href) || CONTROL_RE.test(href)) return undefined;
  const cut = href.search(SUFFIX_RE);
  const suffix = cut === -1 ? "" : href.slice(cut);
  const raw = (cut === -1 ? href : href.slice(0, cut)).replaceAll("\\", "/");
  if (!DOT_SEGMENT_RE.test(raw)) return { raw, suffix };
  try {
    return { raw: new URL(`http://localhost${raw}`).pathname, suffix };
  } catch {
    return undefined;
  }
}

/**
 * A stored link as the address `resolveLocaleRoute`'s redirect would send it to, so the link goes
 * there in one step. It answers as the router does, for the same path, `basePath`, `ignoredPaths`
 * and trailing-slash setting:
 * - a page path that names no locale gets `locale` in front (`/explore` is `/th/explore`), with
 *   its `?query#hash` kept;
 * - a path that names a locale in its plain spelling is returned exactly as given, whatever
 *   `locale` is (the router sends no redirect: `/th/x/` and `/en/explore` stay as they are);
 * - a locale spelled in another case or with escapes gets the redirect's plain spelling
 *   (`/TH/explore` is `/th/explore`);
 * - a first segment that only looks like a locale (`/xx/explore`) is a page path;
 * - a path under `ignoredPaths`, a file, a path outside `basePath`, and what is not a path of
 *   this site (an `http(s)` address, `mailto:`, `//host`, `/\host`, a `?query` or `#hash` alone,
 *   an empty value, a value with a leading space or a control character) is returned as given.
 *
 * It does not sanitize: a value that is not a path of this site comes back unchanged, so a caller
 * that renders hrefs from untrusted input must validate them itself. A result that differs from
 * its input always starts with a single `/` and a locale or the base path, never `//` or `/\`.
 *
 * Unlike the router it needs `prefixMode: "always"` routes: the redirect has no prefix mode, and
 * the default locale is written with its prefix too (any other mode throws). It does not
 * translate `pathnames`: use `withLocale` for a typed route. And unlike `routes.localizeHref`,
 * which sends any path to the locale it is given (a language switcher), it keeps the locale a
 * stored path names.
 *
 * @param routes - The routes from `defineLocalizedRoutes`, with `prefixMode: "always"`: its
 * locales name the locale segment and its `trailingSlash` ends the redirect's path.
 * @param href - The stored href.
 * @param locale - The locale of the page the link is on.
 * @param options - `basePath` and `ignoredPaths`.
 * @returns The href to link to.
 * @throws {Error} When `routes` has another prefix mode than `"always"`.
 * @example
 * ```ts
 * localizeSiteHref(routes, "/explore?tab=new#top", "th"); // "/th/explore?tab=new#top"
 * localizeSiteHref(routes, "/en/explore", "th"); // "/en/explore"
 * localizeSiteHref(routes, "/api/health", "th", { ignoredPaths: ["/api"] }); // "/api/health"
 * localizeSiteHref(routes, "/app/explore", "th", { basePath: "/app" }); // "/app/th/explore"
 * ```
 */
export function localizeSiteHref<TLocale extends string>(
  routes: Pick<LocalizedRouteHelpers<TLocale>, "match" | "prefixMode" | "trailingSlash">,
  href: string,
  locale: TLocale,
  options?: LocalizeSiteHrefOptions,
): string {
  if (routes.prefixMode !== "always") {
    throw new Error(
      `[typedintl] localizeSiteHref follows the locale redirect, which always writes the locale: use routes with prefixMode "always" (got "${routes.prefixMode}")`,
    );
  }
  const split = sitePath(href);
  if (split === undefined) return href;
  const { raw, suffix } = split;
  const decoded = decodeUnreserved(raw);
  const base = normalizeBasePath(options?.basePath);
  const inner = stripBase(decoded, base);
  if (inner === undefined) return href;
  const segment = firstSegment(inner);
  const match = routes.match(inner);
  const named = segment !== undefined && match.localeSource === "prefix";
  // Where the rest starts: after the base and the locale segment (decoded, as long as written).
  const at = base.length + (named ? segment.length + 1 : 0);
  const routed = decoded.slice(at) || "/";
  if (isIgnoredRoutedPath(routed, options?.ignoredPaths)) return href;
  const target = named ? match.locale : locale;
  const plain = raw.startsWith(decoded.slice(0, at));
  // The router sends no redirect for a path that names the locale exactly, as written.
  if (segment === target && plain) return href;
  const rest = (plain && raw.slice(at)) || routed;
  return `${localizedPath(base, target, rest, routes.trailingSlash)}${suffix}`;
}
