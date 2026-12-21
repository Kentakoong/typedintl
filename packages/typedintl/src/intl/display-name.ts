import { getDisplayNames } from "./cache.js";

/**
 * The name of one region, language, currency, script, calendar or date-time field code in a locale
 * (`("en", "region", "th")` is `"Thailand"`, `("th", "language", "en")` is `"อังกฤษ"`,
 * `("en", "currency", "THB")` is `"Thai Baht"`), from the cached `Intl.DisplayNames`. English stands
 * behind the locale, so a language the runtime has no names for still answers. A region code is
 * upper-cased first (`Intl` names `TH`, not `th`).
 *
 * Never the code itself: a code the runtime has no name for, and a code that is not one of the
 * type (`Intl` throws a `RangeError` for it), give `undefined`, so the caller chooses what to show.
 *
 * @param locale - A locale or a list of them, tried in order; English follows.
 * @param type - What the code names, as `Intl.DisplayNames`' `type`.
 * @param code - The code to name.
 * @returns The name, or `undefined`.
 * @example
 * ```ts
 * getDisplayName("en", "region", "th"); // "Thailand"
 * getDisplayName(["fr-CA", "fr"], "currency", "THB"); // "baht thaïlandais"
 * getDisplayName("en", "region", "not a region"); // undefined
 * ```
 */
export function getDisplayName(
  locale: string | readonly string[],
  type: Intl.DisplayNamesType,
  code: string,
): string | undefined {
  try {
    return getDisplayNames([...(typeof locale === "string" ? [locale] : locale), "en"], {
      fallback: "none",
      type,
    }).of(type === "region" ? code.toUpperCase() : code);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
