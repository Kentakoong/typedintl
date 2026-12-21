// Browser-safe path reading, shared by the server's routing (`@typedintl/core/server`) and
// `pathLocale` (`@typedintl/core/seo`): no `node:` import, no `Intl` canonicalization.

/** `basePath` as `/a/b`: one leading slash, no trailing one; `""` for the site root. */
export function normalizeBasePath(basePath: string | undefined): string {
  const trimmed = (basePath ?? "").trim().replaceAll(/^\/+|\/+$/gu, "");
  return trimmed.length === 0 ? "" : `/${trimmed}`;
}

/**
 * `pathname` without the normalized `base`: `/` for the base itself, `undefined` for a path
 * outside it (`/admins` is not under `/admin`).
 */
export function stripBase(pathname: string, base: string): string | undefined {
  if (base.length === 0) return pathname;
  if (pathname === base) return "/";
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : undefined;
}

/** First segment of a pathname, e.g. `fr` for `/fr/about`; `undefined` for `/` or `""`. */
export function firstSegment(pathname: string): string | undefined {
  const trimmed = pathname.startsWith("/") ? pathname.slice(1) : pathname;
  if (trimmed.length === 0) return undefined;
  const slashIdx = trimmed.indexOf("/");
  return slashIdx === -1 ? trimmed : trimmed.slice(0, slashIdx);
}

/**
 * An escape of an RFC 3986 unreserved character: `-`, `.`, a digit, a letter, `_` or `~`. Each
 * means the character itself (RFC 3986 §6.2.2.2: `/%65n` is `/en`).
 */
const UNRESERVED_ESCAPE_RE = /%(?:2[de]|3\d|[46][1-9a-f]|[57][\da]|5f|7e)/giu;

/**
 * `path` with the escapes of unreserved characters decoded. Every other escape stays as written,
 * so `%2F` never becomes a separator.
 */
export const decodeUnreserved = (path: string): string =>
  path.replaceAll(UNRESERVED_ESCAPE_RE, (escape) => decodeURIComponent(escape));

/** Where a `?query` or `#hash` starts. */
const SUFFIX_RE = /[?#]/u;

/** Options for {@link pathLocale}. */
export interface PathLocaleOptions<TLocale extends string = string> {
  /** Supported locales. */
  readonly locales: readonly TLocale[];
  /**
   * Path the app is served under, e.g. `"/admin"`: the locale is the first segment after it, and a
   * path outside it names none.
   * @default "" (the site root)
   */
  readonly basePath?: string | undefined;
}

/**
 * The locale a pathname's first segment after the base path names, read as the server's routing
 * reads it: ignoring case, with escapes of unreserved characters decoded (`/TH/x` and `/%74h/x` are
 * `th`), and an alias tag as the tag it stands for (`/iw` is `he`). Small and browser-safe: no route
 * table, no server code. For the page a shell,
 * an error page or a link is drawn in, on the server or in the browser.
 *
 * @param pathname - A pathname (`/admin/th/courses`); a `?query` or `#hash` is ignored.
 * @param options - Supported locales and the base path.
 * @returns The configured locale, or `undefined` when the segment names none or the path is outside
 * the base path.
 * @example
 * ```ts
 * pathLocale("/admin/th/courses", { locales: ["en", "th"], basePath: "/admin" }); // "th"
 * pathLocale(location.pathname, { locales }) ?? defaultLocale;
 * ```
 */
export function pathLocale<const TLocale extends string>(
  pathname: string,
  options: PathLocaleOptions<TLocale>,
): TLocale | undefined {
  const cut = pathname.search(SUFFIX_RE);
  const path = decodeUnreserved(cut === -1 ? pathname : pathname.slice(0, cut));
  const inner = stripBase(
    path.startsWith("/") ? path : `/${path}`,
    normalizeBasePath(options.basePath),
  );
  return inner === undefined ? undefined : segmentLocale(firstSegment(inner), options.locales);
}

/**
 * The locale a path segment names (internal: `pathLocale` and `localizeSiteHref` read it alike).
 * Compared canonical, as routing compares tags: case aside, an alias is the tag it stands for.
 */
export function segmentLocale<const TLocale extends string>(
  segment: string | undefined,
  locales: readonly TLocale[],
): TLocale | undefined {
  const canonical = segment === undefined ? "" : canonicalTag(segment.trim());
  return canonical === ""
    ? undefined
    : locales.find((locale) => canonicalTag(locale) === canonical);
}

/** `tag` in canonical form (`iw` → `he`, `tl` → `fil`), as routing compares tags; "" when it is none. */
function canonicalTag(tag: string): string {
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? "";
  } catch {
    return "";
  }
}
