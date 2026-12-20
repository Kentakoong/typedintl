/** Writing direction of a locale. */
export type TextDirection = "ltr" | "rtl";

/** Values for the `lang` and `dir` HTML attributes. */
export interface LocaleInfo {
  /** Canonical BCP 47 tag for the `lang` attribute. */
  lang: string;
  /** Text direction for the `dir` attribute. */
  dir: TextDirection;
}

/** ISO 15924 script codes written right to left (a string: smaller than an array literal). */
const RTL_SCRIPTS =
  "Arab Hebr Syrc Thaa Nkoo Adlm Mend Rohg Samr Yezi Phnx Palm Nbat Armi Prti Phli Avst Mani Orkh Hung Lydi Cprt Khar Sarb Narb Sogd Sogo Ougr Elym Hatr Mult Chrs Gara";

/** ISO 639 language codes that are RTL when no script subtag is present. */
const RTL_LANGUAGES =
  "ar arc arb arq ars ary arz aeb apd azb bcc bqi ckb dv fa glk he iw khw ks nqo pnb prs ps sd sdh syr ug ur yi";

/** Built on the first fallback lookup rather than at import. */
let rtlScripts: ReadonlySet<string> | undefined;
let rtlLanguages: ReadonlySet<string> | undefined;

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
    return (rtlScripts ??= new Set(RTL_SCRIPTS.split(" "))).has(script) ? "rtl" : "ltr";
  }
  return (rtlLanguages ??= new Set(RTL_LANGUAGES.split(" "))).has(language.toLowerCase())
    ? "rtl"
    : "ltr";
}

/** A script subtag: four letters (a four-character variant such as `1994` starts with a digit). */
const SCRIPT_RE = /^[A-Za-z]{4}$/u;
/** What a language tag is made of; anything else is not written into a `lang` attribute. */
const TAG_RE = /^[A-Za-z0-9-]+$/u;

function parseLocale(tag: string): Intl.Locale | undefined {
  try {
    return new Intl.Locale(tag);
  } catch {
    return undefined;
  }
}

/**
 * Returns canonical language tag and text direction (`"ltr"` or `"rtl"`) for
 * a locale, preferring `Intl.Locale.prototype.getTextInfo?.().direction` with
 * an explicit script/language RTL fallback table. `_` separators are read as `-`.
 *
 * @param locale - Locale tag; invalid tags are handled by a lenient fallback instead of throwing.
 * @returns The `lang` and `dir` values; `lang` is `""` for a tag `Intl.Locale` rejects that has
 * characters other than letters, digits and `-`.
 * @example
 * ```ts
 * getLocaleInfo("ar-EG"); // { lang: "ar-EG", dir: "rtl" }
 * ```
 */
export function getLocaleInfo(locale: string): LocaleInfo {
  const trimmed = locale.trim();
  const tag = trimmed.replaceAll("_", "-");
  const parsed = parseLocale(trimmed) ?? parseLocale(tag);

  if (parsed !== undefined) {
    const textInfo = readTextInfo(parsed);
    const direction: TextDirection =
      textInfo?.direction === "rtl" || textInfo?.direction === "ltr"
        ? textInfo.direction
        : inferDirectionFallback(parsed.language, parsed.script);
    return { lang: parsed.toString(), dir: direction };
  }

  const [language = "", ...rest] = tag.split("-");
  const maybeScript = rest.find((part) => SCRIPT_RE.test(part));
  const script =
    maybeScript === undefined
      ? undefined
      : maybeScript.charAt(0).toUpperCase() + maybeScript.slice(1).toLowerCase();

  return {
    lang: TAG_RE.test(tag) ? tag : "",
    dir: inferDirectionFallback(language, script),
  };
}

/**
 * One `Intl.DisplayNames` per language names are given in (a switcher names every locale), at most
 * 64: a server may be asked for any language.
 */
const displayNames = /*#__PURE__*/ new Map<string, Intl.DisplayNames>();

/**
 * The name of a locale in its own language (`Intl.DisplayNames`), for a language switcher:
 * `"ไทย"` for `th`, `"Deutsch"` for `de`, `"Français"` for `fr`. Pass `inLocale` for its name in
 * another language. The first letter is upper-cased in the language the name is written in, as a
 * menu entry starts.
 *
 * @param locale - Locale tag, e.g. `"zh-Hant"`.
 * @param inLocale - Language to name it in. @default locale
 * @returns The name, or `undefined` for a tag `Intl.DisplayNames` rejects or has no name for.
 * @example
 * ```ts
 * getLocaleName("ja"); // "日本語"
 * getLocaleName("ja", "en"); // "Japanese"
 * ```
 */
export function getLocaleName(locale: string, inLocale: string = locale): string | undefined {
  try {
    let names = displayNames.get(inLocale);
    if (names === undefined) {
      names = new Intl.DisplayNames([inLocale], { type: "language", fallback: "none" });
      if (displayNames.size >= 64) displayNames.clear();
      displayNames.set(inLocale, names);
    }
    const name = names.of(locale);
    if (name === undefined || name.length === 0) return undefined;
    const first = String.fromCodePoint(name.codePointAt(0) ?? 0);
    return `${first.toLocaleUpperCase(inLocale)}${name.slice(first.length)}`;
  } catch {
    return undefined;
  }
}
