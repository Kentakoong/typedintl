import { createBoundedCache } from "@typedintl/shared";

/** One PluralRules cache shared by the ICU and i18next adapters. */
const pluralRules = createBoundedCache<Intl.PluralRules>();

/**
 * Get a cached `Intl.PluralRules` for a locale and rule type.
 *
 * @param locale - BCP 47 locale.
 * @param type - `"cardinal"` (counts) or `"ordinal"` (1st, 2nd).
 * @default type "cardinal"
 * @returns A shared instance.
 * @throws RangeError when `locale` is not a valid BCP 47 tag.
 */
export const getPluralRules = (
  locale: string,
  type: Intl.PluralRuleType = "cardinal",
): Intl.PluralRules =>
  pluralRules.get(`${locale}\0${type}`, () => new Intl.PluralRules(locale, { type }));
