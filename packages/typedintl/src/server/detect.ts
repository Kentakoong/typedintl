import {
  createBoundedCache,
  DEFAULT_CACHE_SIZE,
  isSafeKey,
  type BoundedCache,
} from "@typedintl/shared";
import { parseCookie } from "cookie";
import {
  decodeUnreserved,
  firstSegment,
  normalizeBasePath,
  stripBase,
} from "../seo/path-locale.js";

export { decodeUnreserved, firstSegment, normalizeBasePath, stripBase };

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

/** Matches a BCP 47 tag: a 2-3 letter language followed by dash-separated alphanumeric subtags of up to 8 chars. */
const BCP47_SUBTAG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*$/u;
/**
 * Longest tag accepted. Real tags stay well under it (`zh-Hant-TW-u-ca-chinese-nu-hanidec` is 34);
 * the cap keeps hostile tags (`en-x-` plus kilobytes of private-use subtags) out of ICU and the
 * caches, which would otherwise hold every distinct one.
 */
const MAX_LOCALE_TAG_LENGTH = 64;
const canonicalCache = /*#__PURE__*/ createBoundedCache<string>(DEFAULT_CACHE_SIZE);

/** Options of {@link matchLocale} and {@link canonicalizeLocale}. */
export interface MatchLocaleOptions {
  /**
   * Match only tags written the plain way, for a caller that validates a stored or sent
   * preference instead of negotiating a header. A tag matches nothing when:
   * - its language is an alias that canonicalizes to another code: the ISO 639-2 forms `tha` and
   *   `eng` (`th`, `en`), the legacy codes `iw` (`he`), `in` (`id`), `ji` (`yi`), `jw` (`jv`)
   *   and `mo` (`ro`), and `tl` (`fil`);
   * - it carries a private-use subtag (`en-x-foo`);
   * - its script is not the one its language is written in in its region (`zh-Hans-TW`,
   *   `zh-Hans-HK`: Taiwan and Hong Kong write Traditional Chinese). That rule also rejects
   *   deliberate, valid forms such as `sr-Latn-RS` and `uz-Cyrl-UZ`.
   * @default false
   */
  strict?: boolean | undefined;
}

/** Whether a tag is written the plain way: see {@link MatchLocaleOptions.strict}. */
function isPlainTag(trimmed: string, canonical: string): boolean {
  const [language = "", ...rest] = canonical.split("-");
  const { script, region } = new Intl.Locale(canonical);
  return (
    !rest.includes("x") &&
    trimmed.split("-", 1)[0]?.toLowerCase() === language &&
    (script === undefined ||
      region === undefined ||
      new Intl.Locale(`${language}-${region}`).maximize().script === script)
  );
}

/** The canonical tag of {@link canonicalizeLocale} without its `strict` rules. */
function canonicalTag(locale: string): string | undefined {
  const trimmed = locale.trim().replaceAll("_", "-");
  // The pattern also rejects "" and "*".
  if (trimmed.length > MAX_LOCALE_TAG_LENGTH || !BCP47_SUBTAG_RE.test(trimmed)) return undefined;
  // "" marks a memoized invalid tag; ICU canonicalization costs 1-6 µs per call.
  const canonical = canonicalCache.get(trimmed, () => {
    try {
      return Intl.getCanonicalLocales(trimmed)[0] ?? "";
    } catch {
      return "";
    }
  });
  return canonical.length > 0 ? canonical : undefined;
}

/**
 * Normalizes a locale tag to canonical BCP 47 casing, or returns `undefined` if the tag is
 * syntactically invalid. `_` separators are read as `-`, as a Unicode locale identifier allows
 * (UTS #35): POSIX, Java and Android write `en_US`.
 *
 * @param locale - Raw tag, e.g. `"EN-us"` or `"th_TH"`.
 * @param options - `strict`: see {@link MatchLocaleOptions}.
 * @returns The canonical tag (`"en-US"`, `"th-TH"`), or `undefined` for invalid tags, `"*"`, tags
 * longer than 64 characters, and with `strict`, tags not written the plain way.
 */
export function canonicalizeLocale(
  locale: string,
  options?: MatchLocaleOptions,
): string | undefined {
  const canonical = canonicalTag(locale);
  return canonical !== undefined &&
    options?.strict === true &&
    !isPlainTag(locale.trim().replaceAll("_", "-"), canonical)
    ? undefined
    : canonical;
}

interface LocaleInfo {
  lower: string;
  language: string;
  script: string | undefined;
  region: string | undefined;
}

interface LocaleIndexEntry extends LocaleInfo {
  canonical: string;
}

interface LocaleIndex {
  entries: readonly LocaleIndexEntry[];
  /** Memoized `defaultLocale + Accept-Language header` -> matched index (-1 = no match). */
  negotiated: BoundedCache<number>;
}

/** Header length cap: bounds parsing and cache-key size for hostile requests. */
const MAX_ACCEPT_LANGUAGE_LENGTH = 4096;
/** Entry cap: bounds per-request work for hostile `Accept-Language` headers. */
const MAX_ACCEPT_LANGUAGE_ENTRIES = 32;
/** Separates the parts of a composite cache key; cannot occur in a locale tag or header. */
const KEY_SEPARATOR = "\0";

const infoCache = /*#__PURE__*/ createBoundedCache<LocaleInfo>(DEFAULT_CACHE_SIZE);
const indexCache = new WeakMap<readonly string[], LocaleIndex>();

/** Language plus likely script/region (via `Intl.Locale#maximize`) of a canonical tag. */
function getLocaleInfo(canonical: string): LocaleInfo {
  return infoCache.get(canonical, () => {
    const lower = canonical.toLowerCase();
    try {
      const maximized = new Intl.Locale(canonical).maximize();
      return {
        lower,
        language: maximized.language,
        script: maximized.script,
        region: maximized.region,
      };
    } catch {
      const dashIdx = lower.indexOf("-");
      return {
        lower,
        language: dashIdx === -1 ? lower : lower.slice(0, dashIdx),
        script: undefined,
        region: undefined,
      };
    }
  });
}

/** Builds (once per `locales` array identity) the canonical index used for matching. */
function getLocaleIndex(locales: readonly string[]): LocaleIndex {
  let index = indexCache.get(locales);
  if (index === undefined) {
    index = {
      entries: locales.map((locale) => {
        const canonical = canonicalTag(locale) ?? locale;
        return { ...getLocaleInfo(canonical), canonical };
      }),
      negotiated: createBoundedCache<number>(64),
    };
    indexCache.set(locales, index);
  }
  return index;
}

/**
 * RFC 4647 lookup: exact match, then progressively truncated subtags, never
 * crossing the requested tag's likely script (`zh-TW` never matches `zh`/`zh-Hans`).
 */
function lookupLocale(
  canonical: string,
  entries: readonly LocaleIndexEntry[],
  allowTruncation: boolean,
): number {
  const { script } = getLocaleInfo(canonical);
  const sameScript = entries.filter((entry) => entry.script === script);
  let current = canonical.toLowerCase();
  for (;;) {
    const target = current;
    const hit = sameScript.find((entry) => entry.lower === target);
    if (hit !== undefined) return entries.indexOf(hit);
    if (!allowTruncation) return -1;
    const lastDash = current.lastIndexOf("-");
    if (lastDash === -1) return -1;
    current = current.slice(0, lastDash);
    // Drop dangling singleton subtags (e.g. `-x`, `-u`) per RFC 4647 §3.4.
    if (current.length >= 2 && current.at(-2) === "-") current = current.slice(0, -2);
  }
}

/**
 * Closest supported locale sharing the language and likely script, preferring
 * the same likely region, then `defaultLocale`, then declaration order.
 */
function closestLocale(
  canonical: string,
  entries: readonly LocaleIndexEntry[],
  defaultLocale: string,
): number {
  const requested = getLocaleInfo(canonical);
  let best = -1;
  let bestScore = -1;
  for (const [index, entry] of entries.entries()) {
    if (entry.language !== requested.language || entry.script !== requested.script) continue;
    const score =
      (entry.region !== undefined && entry.region === requested.region ? 2 : 0) +
      (entry.canonical === defaultLocale ? 1 : 0);
    if (score > bestScore) {
      best = index;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Reads a bare language in the script of an earlier tag of the same language: browsers add `zh`
 * after `zh-TW` (`zh-TW,zh;q=0.9`), and that `zh` means Traditional Chinese, not the Simplified
 * Chinese `zh` alone stands for. `zh-TW,zh` becomes `zh-TW,zh-Hant`; `en-GB,en` stays.
 * `matchBrowserLocale` in `core/persist.ts` applies the same rule for `ready()` (core does not
 * bundle this module): change both together.
 */
const withEchoScripts = (requested: readonly string[]): string[] =>
  requested.map((tag, at) => {
    // Canonical tags: a bare language is lower case, and so is the language of a regional tag.
    const regional = tag.includes("-")
      ? undefined
      : requested.slice(0, at).find((other) => other.startsWith(`${tag}-`));
    const script = regional === undefined ? undefined : getLocaleInfo(regional).script;
    return script === undefined || script === getLocaleInfo(tag).script ? tag : `${tag}-${script}`;
  });

/** Negotiate canonical requested tags (in preference order) against the index. */
function negotiate(
  preferred: readonly string[],
  entries: readonly LocaleIndexEntry[],
  defaultLocale: string,
): number {
  const requested = withEchoScripts(preferred);
  // Skip languages with no supported locale before paying for `Intl.Locale#maximize`.
  const relevant = requested.filter((tag) => {
    const dashIdx = tag.indexOf("-");
    const language = (dashIdx === -1 ? tag : tag.slice(0, dashIdx)).toLowerCase();
    return entries.some((entry) => entry.language === language);
  });
  for (const [index, tag] of relevant.entries()) {
    const hit = lookupLocale(tag, entries, true);
    if (hit !== -1) return hit;
    const near = closestLocale(tag, entries, defaultLocale);
    if (near === -1) continue;
    // Prefer a lower-ranked but explicitly requested variant of the same language/script.
    const { language, script } = getLocaleInfo(tag);
    for (const later of relevant.slice(index + 1)) {
      const info = getLocaleInfo(later);
      if (info.language !== language || info.script !== script) continue;
      const explicit = lookupLocale(later, entries, true);
      if (explicit !== -1) return explicit;
    }
    return near;
  }
  return -1;
}

function negotiateOne(
  candidate: string,
  entries: readonly LocaleIndexEntry[],
  defaultLocale: string,
): number {
  const canonical = canonicalTag(candidate);
  return canonical === undefined ? -1 : negotiate([canonical], entries, defaultLocale);
}

/**
 * Negotiates preferred locale tags (best first, e.g. `navigator.languages`) against the supported
 * locales with the same rules as `Accept-Language` detection: exact match, truncation (`de-AT` →
 * `de`), then the closest same-language, same-script locale. Invalid tags are skipped. A bare
 * language after a regional tag of the same language reads in that tag's script, so `zh-TW, zh`
 * (what browsers send) picks a Traditional Chinese locale (`zh-TW`, `zh-HK`, `zh-Hant`) or none,
 * never a Simplified one. Negotiation is lenient on purpose (`en-x-foo` and `tha` match `en` and
 * `th`, as RFC 4647 lookup and CLDR aliases read them); pass `{ strict: true }` to validate a
 * preference instead.
 *
 * @param preferred - Preferred tags, best first.
 * @param locales - Supported locales.
 * @param defaultLocale - Tie-breaker for same-language matches.
 * @param options - `strict`: see {@link MatchLocaleOptions}.
 * @returns The best supported locale, or `undefined` when none matches.
 * @example
 * ```ts
 * matchLocale(navigator.languages, ["en", "de"], "en"); // "de" for ["de-CH", "fr"]
 * ```
 */
export function matchLocale<const TLocale extends string>(
  preferred: readonly string[],
  locales: readonly TLocale[],
  defaultLocale: NoInfer<TLocale>,
  options?: MatchLocaleOptions,
): TLocale | undefined {
  return negotiateLocale(
    options?.strict === true
      ? preferred.filter((tag) => canonicalizeLocale(tag, options) !== undefined)
      : preferred,
    locales,
    defaultLocale,
  );
}

/** {@link matchLocale} without `strict`: what the middleware of a framework reads a tag with. */
export function negotiateLocale<const TLocale extends string>(
  preferred: readonly string[],
  locales: readonly TLocale[],
  defaultLocale: NoInfer<TLocale>,
): TLocale | undefined {
  const requested = preferred.flatMap((tag) => canonicalTag(tag) ?? []);
  const matchIndex = negotiate(requested, getLocaleIndex(locales).entries, defaultLocale);
  return matchIndex === -1 ? undefined : locales[matchIndex];
}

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
