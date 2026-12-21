import { normalizeBasePath } from "./path-locale.js";

/** Paths the locale redirect leaves alone: prefixes (`"/api"`) or a test of the path. */
export type IgnoredPaths = readonly string[] | ((pathname: string) => boolean);

/** Whether `pathname` is one of the `ignored` prefixes or under one, ignoring case (internal). */
export function isIgnoredPath(pathname: string, ignored: IgnoredPaths | undefined): boolean {
  if (ignored === undefined) return false;
  if (typeof ignored === "function") return ignored(pathname);
  const path = pathname.toLowerCase();
  return ignored.some((entry) => {
    const prefix = normalizeBasePath(entry).toLowerCase();
    return prefix.length > 0 && (path === prefix || path.startsWith(`${prefix}/`));
  });
}

/**
 * A file, not a page: a static asset's extension (`/favicon.ico`, `/assets/app.js`), or a path
 * under `/.well-known`. Any other dot is a page's (`/users/john.doe`, `/blog/node.js-tips`).
 */
const isFilePath = (pathname: string): boolean =>
  /\.(?:7z|a?png|aac|apk|avif|bmp|bz2|c?js|css|csv|cur|(?:doc|ppt|xls)x|dmg|epub|eot|exe|flac|gif|gl(?:b|tf)|gz|heic|html?|ics|ico|jfif|jpe?g|jsonld?|jxl|m4[av]|map|md|mjs|mov|mp[34]|og[gv]|opus|otf|pdf|rar|rss|srt|svgz?|tar|tgz|tiff?|ttf|txt|vtt|wasm|wav|web[amp]|webmanifest|woff2?|xml|ya?ml|zip)$|^\/\.well-known(?:\/|$)/iu.test(
    pathname,
  );

/**
 * Whether the locale redirect leaves `routed` (the path without the locale segment) alone
 * (internal): a function decides alone, else a file or an ignored prefix.
 */
export function isIgnoredRoutedPath(routed: string, ignored: IgnoredPaths | undefined): boolean {
  return typeof ignored === "function"
    ? ignored(routed)
    : isFilePath(routed) || isIgnoredPath(routed, ignored);
}

/** A `.` or `..` segment, plain or escaped, between slashes (or backslashes, which URLs read as slashes). */
export const DOT_SEGMENT_RE = /(?:^|[/\\])(?:\.|%2e){1,2}(?:[/\\]|$)/iu;

/** The localized path (internal): base, locale, then the rest, with no repeated slashes. */
export function localizedPath(
  base: string,
  locale: string,
  rest: string,
  trailingSlash: boolean,
): string {
  const path = `${base}/${locale}${rest}`.replaceAll(/\/{2,}/gu, "/");
  if (trailingSlash) return path.endsWith("/") ? path : `${path}/`;
  return path.length > 1 && path.endsWith("/") ? path.replace(/\/+$/u, "") : path;
}
