import { createBoundedCache, DEFAULT_CACHE_SIZE, type BoundedCache } from "@typedintl/shared";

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
   *   `zh-Hans-HK`: Taiwan and Hong Kong write Traditional Chinese).
   *
   * A tag written exactly as one of the supported locales always matches it, before those rules
   * apply: with `sr-Latn-RS` or `uz-Cyrl-UZ` in `locales`, the stored tag `sr-Latn-RS` or
   * `uz-Cyrl-UZ` matches, and without them the script rule rejects it. Case and `_` are read as
   * in any tag (`sr_latn_rs`); an alias of a supported locale is not an exact match (`iw` with
   * `he` listed matches nothing).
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
export function canonicalTag(locale: string): string | undefined {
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

export interface LocaleInfo {
  lower: string;
  language: string;
  script: string | undefined;
  region: string | undefined;
}

export interface LocaleIndexEntry extends LocaleInfo {
  canonical: string;
}

export interface LocaleIndex {
  entries: readonly LocaleIndexEntry[];
  /** Memoized `defaultLocale + Accept-Language header` -> matched index (-1 = no match). */
  negotiated: BoundedCache<number>;
}

const infoCache = /*#__PURE__*/ createBoundedCache<LocaleInfo>(DEFAULT_CACHE_SIZE);
const indexCache = new WeakMap<readonly string[], LocaleIndex>();

/** Language plus likely script/region (via `Intl.Locale#maximize`) of a canonical tag. */
export function getLocaleInfo(canonical: string): LocaleInfo {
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
export function getLocaleIndex(locales: readonly string[]): LocaleIndex {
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
export function lookupLocale(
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
 * `matchBrowserLocale` in `core/persist.ts` applies the same rule for `ready()` (`defineI18n` does
 * not bundle this module): change both together.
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
export function negotiate(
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

export function negotiateOne(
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
  const entries = options?.strict === true ? getLocaleIndex(locales).entries : [];
  return negotiateLocale(
    options?.strict === true
      ? preferred.filter(
          (tag) =>
            canonicalizeLocale(tag, options) !== undefined || isSupportedAsWritten(tag, entries),
        )
      : preferred,
    locales,
    defaultLocale,
  );
}

/** Whether `tag` is, as written (case and `_` aside), the canonical form of a supported locale. */
function isSupportedAsWritten(tag: string, entries: readonly LocaleIndexEntry[]): boolean {
  const canonical = canonicalTag(tag);
  return (
    canonical !== undefined &&
    tag.trim().replaceAll("_", "-").toLowerCase() === canonical.toLowerCase() &&
    entries.some((entry) => entry.canonical === canonical)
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
