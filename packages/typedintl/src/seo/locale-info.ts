export type TextDirection = "ltr" | "rtl";

export interface LocaleInfo {
  lang: string;
  dir: TextDirection;
}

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

interface LocaleWithTextInfo extends Intl.Locale {
  getTextInfo?: () => { direction?: string };
  textInfo?: { direction?: string };
}

function hasTextInfo(loc: Intl.Locale): loc is LocaleWithTextInfo {
  return "getTextInfo" in loc || "textInfo" in loc;
}

function inferDirectionFallback(language: string, script: string | undefined): TextDirection {
  if (script !== undefined && script.length > 0) {
    return RTL_SCRIPTS.has(script) ? "rtl" : "ltr";
  }
  return RTL_LANGUAGES.has(language.toLowerCase()) ? "rtl" : "ltr";
}

const LOCALE_SEP_RE = /[-_]/u;

/**
 * Returns canonical language tag and text direction (`"ltr"` or `"rtl"`) for
 * a locale, preferring `Intl.Locale.prototype.getTextInfo?.().direction` with
 * an explicit script/language RTL fallback table.
 */
export function getLocaleInfo(locale: string): LocaleInfo {
  const trimmed = locale.trim();

  try {
    const parsed = new Intl.Locale(trimmed);
    const textInfo = hasTextInfo(parsed)
      ? typeof parsed.getTextInfo === "function"
        ? parsed.getTextInfo()
        : parsed.textInfo
      : undefined;

    const dir: TextDirection =
      textInfo?.direction === "rtl" || textInfo?.direction === "ltr"
        ? textInfo.direction
        : inferDirectionFallback(parsed.language, parsed.script);

    return {
      lang: parsed.toString(),
      dir,
    };
  } catch {
    const parts = trimmed.split(LOCALE_SEP_RE);
    const language = parts[0] ?? trimmed;
    const maybeScript = parts.find((p) => p.length === 4);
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
