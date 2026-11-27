import { match } from "@formatjs/intl-localematcher";
import { isSafeKey } from "@typedintl/shared";
import { parseCookie } from "cookie";

export interface AcceptLanguageEntry {
  locale: string;
  quality: number;
}

export type LocaleSource = "preferred" | "path" | "cookie" | "accept-language" | "default";

export interface DetectLocaleConfig<TLocale extends string = string> {
  locales: readonly TLocale[];
  defaultLocale: TLocale;
  preferred?: string | null | undefined;
  cookieName?: string | undefined;
  pathname?: string | undefined;
  ignorePath?: boolean | undefined;
  ignoreCookie?: boolean | undefined;
  ignoreAcceptLanguage?: boolean | undefined;
}

export interface DetectLocaleResult<TLocale extends string = string> {
  locale: TLocale;
  source: LocaleSource;
}

interface CanonicalLocaleEntry<TLocale extends string> {
  original: TLocale;
  canonical: string;
  lower: string;
  language: string;
}

const BCP47_SUBTAG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*$/u;

/**
 * Normalizes a BCP-47 locale tag to canonical casing, or returns `undefined`
 * if the tag is syntactically invalid.
 */
export function canonicalizeLocale(locale: string): string | undefined {
  const trimmed = locale.trim();
  if (
    trimmed.length === 0 ||
    trimmed === "*" ||
    trimmed.includes("_") ||
    !BCP47_SUBTAG_RE.test(trimmed)
  ) {
    return undefined;
  }
  try {
    const canonical = Intl.getCanonicalLocales(trimmed)[0];
    return canonical !== undefined && canonical.length > 0 ? canonical : undefined;
  } catch {
    return undefined;
  }
}

function getPrimaryLanguage(canonical: string): string {
  const dashIdx = canonical.indexOf("-");
  const base = dashIdx === -1 ? canonical : canonical.slice(0, dashIdx);
  return base.toLowerCase();
}

function buildLocaleIndex<TLocale extends string>(
  locales: readonly TLocale[],
): CanonicalLocaleEntry<TLocale>[] {
  const entries: CanonicalLocaleEntry<TLocale>[] = [];
  for (const locale of locales) {
    const canonical = canonicalizeLocale(locale) ?? locale;
    entries.push({
      original: locale,
      canonical,
      lower: canonical.toLowerCase(),
      language: getPrimaryLanguage(canonical),
    });
  }
  return entries;
}

function matchExactOrAncestor<TLocale extends string>(
  candidate: string,
  index: readonly CanonicalLocaleEntry<TLocale>[],
  allowAncestorStrip: boolean,
): TLocale | undefined {
  const canonical = canonicalizeLocale(candidate);
  if (canonical === undefined) {
    return undefined;
  }
  let current = canonical;
  while (current.length > 0) {
    const lower = current.toLowerCase();
    for (const entry of index) {
      if (entry.lower === lower) {
        return entry.original;
      }
    }
    if (!allowAncestorStrip) {
      return undefined;
    }
    const lastDash = current.lastIndexOf("-");
    if (lastDash === -1) {
      break;
    }
    current = current.slice(0, lastDash);
  }
  return undefined;
}

function matchPrimaryLanguage<TLocale extends string>(
  candidate: string,
  index: readonly CanonicalLocaleEntry<TLocale>[],
  defaultLocale: TLocale,
): TLocale | undefined {
  const canonical = canonicalizeLocale(candidate);
  if (canonical === undefined) {
    return undefined;
  }
  const lang = getPrimaryLanguage(canonical);
  let firstMatch: TLocale | undefined;
  for (const entry of index) {
    if (entry.language === lang) {
      if (entry.original === defaultLocale) {
        return entry.original;
      }
      firstMatch ??= entry.original;
    }
  }
  return firstMatch;
}

function matchCandidate<TLocale extends string>(
  candidate: string,
  index: readonly CanonicalLocaleEntry<TLocale>[],
  defaultLocale: TLocale,
  allowPrimaryFallback: boolean,
): TLocale | undefined {
  const direct = matchExactOrAncestor(candidate, index, true);
  if (direct !== undefined) {
    return direct;
  }
  if (allowPrimaryFallback) {
    return matchPrimaryLanguage(candidate, index, defaultLocale);
  }
  return undefined;
}

/**
 * Checks whether `locale` is a valid BCP-47 locale tag, and optionally whether
 * it matches one of `supportedLocales` canonically.
 */
export function isValidLocale(
  locale: unknown,
  supportedLocales?: readonly string[],
): locale is string {
  if (typeof locale !== "string") {
    return false;
  }
  const canonical = canonicalizeLocale(locale);
  if (canonical === undefined) {
    return false;
  }
  if (!supportedLocales) {
    return true;
  }
  const index = buildLocaleIndex(supportedLocales);
  return matchExactOrAncestor(canonical, index, false) !== undefined;
}

/**
 * Parses an HTTP `Accept-Language` header into canonicalized BCP-47 entries
 * sorted by descending `q` quality factor (ignoring `q=0` and invalid tags).
 */
export function parseAcceptLanguage(header: string | null | undefined): AcceptLanguageEntry[] {
  if (header == null || typeof header !== "string" || header.length === 0) {
    return [];
  }

  const parsed: AcceptLanguageEntry[] = [];
  const parts = header.split(",");

  for (const rawPart of parts) {
    const segments = rawPart.split(";");
    const rawTag = segments[0]?.trim();
    if (rawTag === undefined || rawTag.length === 0) {
      continue;
    }

    const canonical = canonicalizeLocale(rawTag);
    if (canonical === undefined) {
      continue;
    }

    let quality = 1;
    let validQuality = true;

    for (let i = 1; i < segments.length; i++) {
      const param = segments[i]?.trim();
      if (param === undefined || param.length === 0) {
        continue;
      }
      const eqIdx = param.indexOf("=");
      if (eqIdx === -1) {
        continue;
      }
      const key = param.slice(0, eqIdx).trim().toLowerCase();
      if (key === "q") {
        const rawVal = param.slice(eqIdx + 1).trim();
        if (rawVal.length === 0) {
          validQuality = false;
          break;
        }
        const q = Number(rawVal);
        if (!Number.isFinite(q) || q <= 0 || q > 1) {
          validQuality = false;
          break;
        }
        quality = q;
      }
    }

    if (!validQuality) {
      continue;
    }

    parsed.push({ locale: canonical, quality });
  }

  parsed.sort((a, b) => b.quality - a.quality);

  const seen = new Set<string>();
  const deduped: AcceptLanguageEntry[] = [];
  for (const entry of parsed) {
    const key = entry.locale.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(entry);
    }
  }

  return deduped;
}

function getPathFirstSegment(request: Request, explicitPathname?: string): string | undefined {
  let pathname = explicitPathname;
  if (pathname === undefined) {
    try {
      pathname = new URL(request.url, "http://localhost").pathname;
    } catch {
      return undefined;
    }
  }
  const trimmed = pathname.startsWith("/") ? pathname.slice(1) : pathname;
  if (trimmed.length === 0) {
    return undefined;
  }
  const slashIdx = trimmed.indexOf("/");
  return slashIdx === -1 ? trimmed : trimmed.slice(0, slashIdx);
}

function readCookie(header: string | null, name: string): string | undefined {
  if (header === null || header.length === 0 || !isSafeKey(name)) {
    return undefined;
  }
  const cookies = parseCookie(header);
  let val = Object.hasOwn(cookies, name) ? cookies[name] : undefined;
  if (val === undefined) {
    return undefined;
  }
  if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
    val = val.slice(1, -1);
  }
  return val;
}

/**
 * Detects the request locale along with the matched source using the priority
 * chain: `preferred -> path -> cookie -> Accept-Language -> defaultLocale`.
 */
export function detectLocaleDetails<TLocale extends string = string>(
  request: Request,
  config: DetectLocaleConfig<TLocale>,
): DetectLocaleResult<TLocale> {
  const index = buildLocaleIndex(config.locales);

  if (config.preferred != null && config.preferred.length > 0) {
    const matched = matchCandidate(config.preferred, index, config.defaultLocale, true);
    if (matched !== undefined) {
      return { locale: matched, source: "preferred" };
    }
  }

  if (config.ignorePath !== true) {
    const segment = getPathFirstSegment(request, config.pathname);
    if (segment !== undefined && segment.length > 0) {
      const matched = matchExactOrAncestor(segment, index, true);
      if (matched !== undefined) {
        return { locale: matched, source: "path" };
      }
    }
  }

  if (config.ignoreCookie !== true) {
    const cookieName = config.cookieName ?? "locale";
    const cookieVal = readCookie(request.headers.get("cookie"), cookieName);
    if (cookieVal !== undefined && cookieVal.length > 0) {
      const matched = matchCandidate(cookieVal, index, config.defaultLocale, true);
      if (matched !== undefined) {
        return { locale: matched, source: "cookie" };
      }
    }
  }

  if (config.ignoreAcceptLanguage !== true) {
    const accepted = parseAcceptLanguage(request.headers.get("accept-language"));
    if (accepted.length > 0 && index.length > 0) {
      const requested = accepted.map((e) => e.locale);
      const supported = index.map((e) => e.canonical);
      try {
        const matchedCanonical = match(requested, supported, "und");
        if (matchedCanonical !== "und") {
          const hit = index.find((e) => e.lower === matchedCanonical.toLowerCase());
          if (hit) {
            return { locale: hit.original, source: "accept-language" };
          }
        }
      } catch {
        // Ignore malformed custom supported locale entries
      }
    }
  }

  return { locale: config.defaultLocale, source: "default" };
}

/**
 * Detects the best locale for a Web-Standard `Request` following the SSR-safe
 * priority chain: `preferred -> path -> cookie -> Accept-Language -> defaultLocale`.
 */
export function detectLocale<TLocale extends string = string>(
  request: Request,
  config: DetectLocaleConfig<TLocale>,
): TLocale {
  return detectLocaleDetails(request, config).locale;
}
