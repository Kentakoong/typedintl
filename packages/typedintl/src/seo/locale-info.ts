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
 * One `Intl.DisplayNames` per language names are given in and style (a switcher names every
 * locale), at most 64: a server may be asked for any language.
 */
const displayNames = /*#__PURE__*/ new Map<string, Intl.DisplayNames>();

/** The name of `tag` in `inLocale`: as a dialect (`简体中文`) or standard (`中文（简体）`). */
function nameOf(tag: string, inLocale: string, dialect: boolean): string | undefined {
  const key = `${inLocale} ${dialect}`;
  let names = displayNames.get(key);
  if (names === undefined) {
    names = new Intl.DisplayNames([inLocale], {
      type: "language",
      fallback: "none",
      languageDisplay: dialect ? "dialect" : "standard",
    });
    if (displayNames.size >= 64) displayNames.clear();
    displayNames.set(key, names);
  }
  return names.of(tag);
}

/**
 * The tag to name `locale` by: for Chinese, its script (`zh-Hans` for `zh-CN`) when the region is
 * the one that script is likely written in and CLDR has a name of its own for the script form
 * (`简体中文`), as a reader picks Chinese by script. Any other tag is named as it is.
 */
function namedTag(locale: string, inLocale: string): string {
  const parsed = new Intl.Locale(locale);
  const { language, script, region } = parsed;
  // Chinese only: readers pick it by script, while `az-IR` or `kk-CN` keep their regional names.
  if (language !== "zh" || script !== undefined || region === undefined) return locale;
  const scripted = `${language}-${parsed.maximize().script ?? ""}`;
  const special = (tag: string): boolean =>
    nameOf(tag, inLocale, true) !== nameOf(tag, inLocale, false);
  return !special(locale) &&
    special(scripted) &&
    new Intl.Locale(scripted).maximize().region === region
    ? scripted
    : locale;
}

/** The lower-case language subtag of a tag. */
const languageOf = (tag: string): string => tag.split(/[-_]/u, 1)[0]?.toLowerCase() ?? "";

/** The language subtag after canonicalization (`in` is `id`); the subtag itself when invalid. */
function canonicalLanguage(language: string): string {
  try {
    return Intl.getCanonicalLocales(language)[0] ?? language;
  } catch {
    return language;
  }
}

/**
 * Own names of languages whose CLDR name is only the country-like word (`Indonesia`, `Melayu`),
 * where users read the language as `Bahasa …`. Only a tag named in its own language (`id`,
 * `id-ID`): in any other language CLDR's name (`Indonesian`) is already the language's.
 */
const NATIVE_NAMES: Readonly<Record<string, string>> = {
  id: "Bahasa Indonesia",
  ms: "Bahasa Melayu",
};

/**
 * The name of a locale in its own language (`Intl.DisplayNames`), for a language switcher:
 * `"ไทย"` for `th`, `"Deutsch"` for `de`, `"Français"` for `fr`, `"简体中文"` for `zh-CN` (a
 * regional locale is named by its script when that is how CLDR names it, and the region is the
 * script's own: `zh-HK` stays `"中文（中國香港特別行政區）"`). Pass `inLocale` for its name in
 * another language. `id` is `"Bahasa Indonesia"` and `ms` `"Bahasa Melayu"` (CLDR gives the
 * bare `"Indonesia"` and `"Melayu"`), and a regional tag keeps its region (`id-ID` is
 * `"Bahasa Indonesia (Indonesia)"`). The first letter is upper-cased in the language the name is
 * written in, as a menu entry starts.
 *
 * @param locale - Locale tag, e.g. `"zh-Hant"`.
 * @param inLocale - Language to name it in. @default locale
 * @returns The name, or `undefined` for a tag `Intl.DisplayNames` rejects or has no name for.
 * @example
 * ```ts
 * getLocaleName("ja"); // "日本語"
 * getLocaleName("ja", "en"); // "Japanese"
 * getLocaleName("zh-CN", "en"); // "Simplified Chinese"
 * ```
 */
export function getLocaleName(locale: string, inLocale: string = locale): string | undefined {
  const language = languageOf(locale);
  // A legacy alias (`in` for `id`, `ms` stays) is the same language: it reads the same name.
  const canonical = canonicalLanguage(language);
  const own =
    canonicalLanguage(languageOf(inLocale)) === canonical ? NATIVE_NAMES[canonical] : undefined;
  if (own !== undefined && locale.length === language.length) return own;
  try {
    const name = nameOf(namedTag(locale, inLocale), inLocale, true);
    if (name === undefined || name.length === 0) return undefined;
    // A regional tag in its own language: CLDR's name of the language, then the region.
    const bare = own === undefined ? "" : (nameOf(language, inLocale, true) ?? "");
    const written =
      own !== undefined && bare !== "" && name.startsWith(bare)
        ? own + name.slice(bare.length)
        : name;
    const first = String.fromCodePoint(written.codePointAt(0) ?? 0);
    return `${first.toLocaleUpperCase(inLocale)}${written.slice(first.length)}`;
  } catch {
    return undefined;
  }
}
