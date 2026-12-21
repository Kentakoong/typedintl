import { isSafeKey } from "@typedintl/shared";
import { parseCookie } from "cookie";
import {
  canonicalizeLocale,
  canonicalTag,
  getLocaleIndex,
  lookupLocale,
  matchLocale,
  negotiate,
  negotiateLocale,
  negotiateOne,
  type LocaleIndex,
  type LocaleIndexEntry,
  type MatchLocaleOptions,
} from "../core/locale-match.js";
import {
  decodeUnreserved,
  firstSegment,
  normalizeBasePath,
  stripBase,
} from "../seo/path-locale.js";

export { decodeUnreserved, firstSegment, normalizeBasePath, stripBase };
export { canonicalizeLocale, matchLocale, negotiateLocale, type MatchLocaleOptions };

/** One parsed `Accept-Language` entry. */
export interface AcceptLanguageEntry {
  /** Canonicalized BCP 47 tag, e.g. `"en-US"`. */
  locale: string;
  /** Quality factor in `(0, 1]`. */
  quality: number;
}

/** Where a detected locale came from. */
export type LocaleSource = "preferred" | "path" | "cookie" | "accept-language" | "default";

/** Configuration for {@link detectLocale} and {@link detectLocaleDetails}. */
export interface DetectLocaleConfig<TLocale extends string = string> {
  /** Supported locales; the result is always one of these. */
  locales: readonly TLocale[];
  /** Locale returned when nothing else matches; must be one of `locales`. */
  defaultLocale: NoInfer<TLocale>;
  /** Explicit user choice (e.g. from account settings); checked first. */
  preferred?: string | null | undefined;
  /**
   * Name of the cookie holding the locale.
   * @default "locale"
   */
  cookieName?: string | undefined;
  /**
   * Pathname to inspect instead of the one parsed from `request.url`.
   * @default undefined (parsed from `request.url`)
   */
  pathname?: string | undefined;
  /**
   * Path the app is served under, e.g. `"/admin"`: the locale is the first segment after it
   * (`/admin/th/courses` names `th`), and a path outside it names no locale.
   * @default "" (the site root)
   */
  basePath?: string | undefined;
  /**
   * Skip detection from the first path segment.
   * @default false
   */
  ignorePath?: boolean | undefined;
  /**
   * Skip detection from the cookie.
   * @default false
   */
  ignoreCookie?: boolean | undefined;
  /**
   * Skip detection from the `Accept-Language` header.
   * @default false
   */
  ignoreAcceptLanguage?: boolean | undefined;
}

/** Result of {@link detectLocaleDetails}. */
export interface DetectLocaleResult<TLocale extends string = string> {
  /** The detected locale, one of `config.locales`. */
  locale: TLocale;
  /** The step of the priority chain that produced `locale`. */
  source: LocaleSource;
}

/** Header length cap: bounds parsing and cache-key size for hostile requests. */
const MAX_ACCEPT_LANGUAGE_LENGTH = 4096;
/** Entry cap: bounds per-request work for hostile `Accept-Language` headers. */
const MAX_ACCEPT_LANGUAGE_ENTRIES = 32;
/** Separates the parts of a composite cache key; cannot occur in a locale tag or header. */
const KEY_SEPARATOR = "\0";

/**
 * Checks whether `locale` is a valid BCP-47 locale tag and, when
 * `supportedLocales` is given, whether it is exactly one of them.
 *
 * With a literal `supportedLocales` union the value narrows to that union;
 * matching is exact (`"FR"` is not `"fr"`), so the narrowed type is sound.
 * Use {@link detectLocale} for case-insensitive negotiation.
 *
 * @param locale - Value to check.
 * @param supportedLocales - When given, the tag must also equal one of these exactly.
 * @returns `true` when valid (and supported, if a list was given).
 * @example
 * ```ts
 * if (isValidLocale(cookieValue, ["en", "th"])) cookieValue; // "en" | "th"
 * ```
 */
export function isValidLocale<const TLocale extends string>(
  locale: unknown,
  supportedLocales: readonly TLocale[] & (string extends TLocale ? never : unknown),
): locale is TLocale;
export function isValidLocale(locale: string, supportedLocales?: readonly string[]): boolean;
export function isValidLocale(
  locale: unknown,
  supportedLocales?: readonly string[],
): locale is string;
export function isValidLocale(locale: unknown, supportedLocales?: readonly string[]): boolean {
  // `_` is no BCP 47 separator: a valid tag is written with `-`.
  if (typeof locale !== "string" || locale.includes("_") || canonicalTag(locale) === undefined) {
    return false;
  }
  return supportedLocales === undefined || supportedLocales.includes(locale);
}

/** Case-insensitive dedupe keeping the first (highest-quality) entry per locale. */
function dedupeByLocale(entries: readonly AcceptLanguageEntry[]): AcceptLanguageEntry[] {
  const seen = new Set<string>();
  const deduped: AcceptLanguageEntry[] = [];
  for (const entry of entries) {
    const key = entry.locale.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(entry);
    }
  }
  return deduped;
}

/** Reads one `q=` value; `undefined` means the value is invalid or not acceptable (q=0). */
function parseQValue(rawQuality: string): number | undefined {
  if (rawQuality.length === 0) return undefined;
  const parsedQuality = Number(rawQuality);
  // q=0 means "not acceptable" (RFC 9110), so the entry is dropped like an invalid one.
  if (!Number.isFinite(parsedQuality) || parsedQuality <= 0 || parsedQuality > 1) return undefined;
  return parsedQuality;
}

/** Quality from the `;`-separated parameters after the tag (default 1); `undefined` when invalid. */
function parseQuality(segments: readonly string[]): number | undefined {
  let quality = 1;
  for (const segment of segments.slice(1)) {
    const param = segment.trim();
    const eqIdx = param.indexOf("=");
    if (eqIdx === -1) continue;
    if (param.slice(0, eqIdx).trim().toLowerCase() !== "q") continue;
    const parsedQuality = parseQValue(param.slice(eqIdx + 1).trim());
    if (parsedQuality === undefined) return undefined;
    quality = parsedQuality;
  }
  return quality;
}

/**
 * Parses an HTTP `Accept-Language` header into canonicalized BCP-47 entries
 * sorted by descending `q` quality factor (ignoring `q=0` and invalid tags).
 * Input is capped at 4096 characters and 32 entries to bound per-request work.
 *
 * @param header - Raw `Accept-Language` header value.
 * @returns Deduplicated entries, best quality first; `[]` for empty or missing headers.
 * @example
 * ```ts
 * parseAcceptLanguage("fr;q=0.5, en-US"); // [{ locale: "en-US", quality: 1 }, { locale: "fr", quality: 0.5 }]
 * ```
 */
export function parseAcceptLanguage(header: string | null | undefined): AcceptLanguageEntry[] {
  if (header == null || typeof header !== "string" || header.length === 0) {
    return [];
  }

  const parsed: AcceptLanguageEntry[] = [];
  const parts = header.slice(0, MAX_ACCEPT_LANGUAGE_LENGTH).split(",", MAX_ACCEPT_LANGUAGE_ENTRIES);

  for (const rawPart of parts) {
    const segments = rawPart.split(";");
    const rawTag = segments[0]?.trim();
    if (rawTag === undefined || rawTag.length === 0) {
      continue;
    }

    const canonical = canonicalTag(rawTag);
    if (canonical === undefined) {
      continue;
    }

    const quality = parseQuality(segments);
    if (quality === undefined) {
      continue;
    }

    parsed.push({ locale: canonical, quality });
  }

  parsed.sort((first, second) => second.quality - first.quality);

  return dedupeByLocale(parsed);
}

/** A `.` or `..` segment, plain or escaped, between slashes (or backslashes, which URLs read as slashes). */
const DOT_SEGMENT_RE = /(?:^|[/\\])(?:\.|%2e){1,2}(?:[/\\]|$)/iu;

/**
 * The request's pathname, or `explicitPathname` (with a leading slash added when it has none) as
 * written; one with a dot segment (`..`, `%2e%2e`) is resolved as a request's path is, so decoding
 * escapes later never makes a `..`. `undefined` when the URL does not parse.
 */
export function requestPathname(request: Request, explicitPathname?: string): string | undefined {
  const path =
    explicitPathname === undefined || explicitPathname.startsWith("/")
      ? explicitPathname
      : `/${explicitPathname}`;
  if (path !== undefined && !DOT_SEGMENT_RE.test(path)) return path;
  try {
    // The origin is written in, so a leading `//` stays part of the path, never a host.
    return new URL(path === undefined ? request.url : `http://localhost${path}`, "http://localhost")
      .pathname;
  } catch {
    return undefined;
  }
}

/** First path segment after the base path, e.g. `fr` for `/fr/about` (or `/%66r/about`). */
function getPathFirstSegment(request: Request, config: DetectLocaleConfig): string | undefined {
  const pathname = requestPathname(request, config.pathname);
  if (pathname === undefined) return undefined;
  const inner = stripBase(decodeUnreserved(pathname), normalizeBasePath(config.basePath));
  return inner === undefined ? undefined : firstSegment(inner);
}

/** Reads one cookie; own-property check plus `isSafeKey` stop `__proto__`-style names from hitting the prototype. */
function readCookie(header: string | null, name: string): string | undefined {
  if (header === null || header.length === 0 || !isSafeKey(name)) {
    return undefined;
  }
  const cookies = parseCookie(header);
  let value = Object.hasOwn(cookies, name) ? cookies[name] : undefined;
  if (value === undefined) {
    return undefined;
  }
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = value.slice(1, -1);
  }
  return value;
}

/** Index of the supported locale negotiated for one explicit value (cookie, preference), or -1. */
function negotiateValue(
  value: string | null | undefined,
  entries: readonly LocaleIndexEntry[],
  defaultLocale: string,
): number {
  return value == null || value.length === 0 ? -1 : negotiateOne(value, entries, defaultLocale);
}

/**
 * Index in `locales` of the locale a path segment names exactly, ignoring case, or -1: `/en-route`
 * is not `en`.
 */
export function segmentLocaleIndex(
  segment: string | undefined,
  locales: readonly string[],
): number {
  // A path segment names a locale as written with `-`: `/en_US` is a page, not `en-US`.
  const canonical =
    segment === undefined || segment.includes("_") ? undefined : canonicalTag(segment);
  return canonical === undefined
    ? -1
    : lookupLocale(canonical, getLocaleIndex(locales).entries, false);
}

/** Index of the locale named by the first path segment after the base path, or -1. */
function pathIndex(request: Request, config: DetectLocaleConfig): number {
  if (config.ignorePath === true) return -1;
  return segmentLocaleIndex(getPathFirstSegment(request, config), config.locales);
}

/** Index of the locale stored in the locale cookie, or -1. */
function cookieIndex(request: Request, config: DetectLocaleConfig, index: LocaleIndex): number {
  if (config.ignoreCookie === true) return -1;
  const value = readCookie(request.headers.get("cookie"), config.cookieName ?? "locale");
  return negotiateValue(value, index.entries, config.defaultLocale);
}

/** Index negotiated from `Accept-Language` (memoized per default locale and header), or -1. */
function acceptLanguageIndex(
  request: Request,
  config: DetectLocaleConfig,
  index: LocaleIndex,
): number {
  if (config.ignoreAcceptLanguage === true || index.entries.length === 0) return -1;
  const header = request.headers.get("accept-language");
  if (header === null || header.length === 0) return -1;
  const { defaultLocale } = config;
  const cacheKey = `${defaultLocale}${KEY_SEPARATOR}${header.slice(0, MAX_ACCEPT_LANGUAGE_LENGTH)}`;
  return index.negotiated.get(cacheKey, () =>
    negotiate(
      parseAcceptLanguage(header).map((entry) => entry.locale),
      index.entries,
      defaultLocale,
    ),
  );
}

/**
 * Detects the request locale along with the matched source using the priority
 * chain: `preferred -> path -> cookie -> Accept-Language -> defaultLocale`.
 *
 * @param request - Web-Standard request.
 * @param config - Supported locales, default and per-source switches.
 * @returns The locale (always one of `config.locales`) and the source that produced it.
 * @example
 * ```ts
 * const { locale, source } = detectLocaleDetails(request, {
 *   locales: ["en", "fr"],
 *   defaultLocale: "en",
 * });
 * ```
 */
export function detectLocaleDetails<const TLocale extends string = string>(
  request: Request,
  config: DetectLocaleConfig<TLocale>,
): DetectLocaleResult<TLocale> {
  const { locales, defaultLocale } = config;
  const index = getLocaleIndex(locales);
  // Sources are tried in priority order, each only when the previous ones found nothing; plain
  // statements instead of a table of closures keep the per-request path allocation-free.
  let source: LocaleSource = "preferred";
  let found = negotiateValue(config.preferred, index.entries, defaultLocale);
  if (found === -1) {
    source = "path";
    found = pathIndex(request, config);
  }
  if (found === -1) {
    source = "cookie";
    found = cookieIndex(request, config, index);
  }
  if (found === -1) {
    source = "accept-language";
    found = acceptLanguageIndex(request, config, index);
  }
  const locale = found === -1 ? undefined : locales[found];
  return locale === undefined ? { locale: defaultLocale, source: "default" } : { locale, source };
}

/**
 * Detects the best locale for a Web-Standard `Request` following the SSR-safe
 * priority chain: `preferred -> path -> cookie -> Accept-Language -> defaultLocale`.
 *
 * @param request - Web-Standard request.
 * @param config - Supported locales, default and per-source switches.
 * @returns The detected locale, always one of `config.locales`.
 * @example
 * ```ts
 * const locale = detectLocale(request, { locales: ["en", "fr"], defaultLocale: "en" });
 * ```
 */
export function detectLocale<const TLocale extends string = string>(
  request: Request,
  config: DetectLocaleConfig<TLocale>,
): TLocale {
  return detectLocaleDetails(request, config).locale;
}
