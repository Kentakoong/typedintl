/** Writing direction of a locale. */
export type TextDirection = "ltr" | "rtl";

/** Values for the `lang` and `dir` HTML attributes. */
export interface LocaleInfo {
  /** Canonical BCP 47 tag for the `lang` attribute. */
  lang: string;
  /** Text direction for the `dir` attribute. */
  dir: TextDirection;
}

/** ISO 15924 script codes written right to left. */
const RTL_SCRIPTS = new Set([
  "Arab",
  "Hebr",
  "Syrc",
  "Thaa",
  "Nkoo",
  "Adlm",
  "Mend",
  "Rohg",
  "Samr",
  "Yezi",
  "Phnx",
  "Palm",
  "Nbat",
  "Armi",
  "Prti",
  "Phli",
  "Avst",
  "Mani",
  "Orkh",
  "Hung",
  "Lydi",
  "Cprt",
  "Khar",
  "Sarb",
  "Narb",
  "Sogd",
  "Sogo",
  "Ougr",
  "Elym",
  "Hatr",
  "Mult",
  "Chrs",
  "Gara",
]);

/** ISO 639 language codes that are RTL when no script subtag is present. */
const RTL_LANGUAGES = new Set([
  "ar",
  "arc",
  "arb",
  "arq",
  "ars",
  "ary",
  "arz",
  "aeb",
  "apd",
  "azb",
  "bcc",
  "bqi",
  "ckb",
  "dv",
  "fa",
  "glk",
  "he",
  "iw",
  "khw",
  "ks",
  "nqo",
  "pnb",
  "prs",
  "ps",
  "sd",
  "sdh",
  "syr",
  "ug",
  "ur",
  "yi",
]);

/** `Intl.Locale#getTextInfo()` (a method in V8/Safari, a `textInfo` getter in older engines) is not in the TS lib yet. */
interface LocaleWithTextInfo extends Intl.Locale {
  getTextInfo?: () => { direction?: string };
  textInfo?: { direction?: string };
}

function hasTextInfo(locale: Intl.Locale): locale is LocaleWithTextInfo {
  return "getTextInfo" in locale || "textInfo" in locale;
}

function readTextInfo(locale: Intl.Locale): { direction?: string } | undefined {
  if (!hasTextInfo(locale)) return undefined;
  return typeof locale.getTextInfo === "function" ? locale.getTextInfo() : locale.textInfo;
}

function inferDirectionFallback(language: string, script: string | undefined): TextDirection {
  if (script !== undefined && script.length > 0) {
    return RTL_SCRIPTS.has(script) ? "rtl" : "ltr";
  }
  return RTL_LANGUAGES.has(language.toLowerCase()) ? "rtl" : "ltr";
}

/** Matches the `-` or `_` separator between locale subtags. */
const LOCALE_SEP_RE = /[-_]/u;

/**
 * Returns canonical language tag and text direction (`"ltr"` or `"rtl"`) for
 * a locale, preferring `Intl.Locale.prototype.getTextInfo?.().direction` with
 * an explicit script/language RTL fallback table.
 *
 * @param locale - Locale tag; invalid tags are handled by a lenient fallback instead of throwing.
 * @returns The `lang` and `dir` values.
 * @example
 * ```ts
 * getLocaleInfo("ar-EG"); // { lang: "ar-EG", dir: "rtl" }
 * ```
 */
export function getLocaleInfo(locale: string): LocaleInfo {
  const trimmed = locale.trim();

  try {
    const parsed = new Intl.Locale(trimmed);
    const textInfo = readTextInfo(parsed);

    const direction: TextDirection =
      textInfo?.direction === "rtl" || textInfo?.direction === "ltr"
        ? textInfo.direction
        : inferDirectionFallback(parsed.language, parsed.script);

    return {
      lang: parsed.toString(),
      dir: direction,
    };
  } catch {
    const parts = trimmed.split(LOCALE_SEP_RE);
    const language = parts[0] ?? trimmed;
    const maybeScript = parts.find((part) => part.length === 4);
    const script =
      maybeScript === undefined
        ? undefined
        : maybeScript.charAt(0).toUpperCase() + maybeScript.slice(1).toLowerCase();

    return {
      lang: trimmed,
      dir: inferDirectionFallback(language, script),
    };
  }
}
