import { DEFAULT_CACHE_SIZE } from "@typedintl/shared";

/**
 * Counts below this have their results memoized: `Intl.PluralRules#select` and
 * `Intl.NumberFormat#format` cost ~100-150 ns a call, a memo hit is an array read. Both are pure
 * functions of the locale, options and number, so a memo cannot change their output.
 */
const MEMO_LIMIT = 1024;

/**
 * `value` as a memo index, or `-1` when it is not memoized (negative, `-0`, fractional, large, `NaN`).
 *
 * @internal
 */
export const memoIndex = (value: number): number =>
  // `>>> 0` keeps integers in [0, 2^32) and turns `-0`, fractions and `NaN` into a different number.
  value < MEMO_LIMIT && Object.is(value >>> 0, value) ? value : -1;

interface Rules {
  readonly rules: Intl.PluralRules;
  readonly memo: Intl.LDMLPluralRule[];
}

/** By locale, one map per rule type; cleared when full (arbitrary locale strings can come in). */
const cardinal = new Map<string, Rules>();
const ordinal = new Map<string, Rules>();

/**
 * The plural category of a number, from a cached `Intl.PluralRules` with memoized results for
 * small non-negative integers (repeat calls for the same count skip `select`). For the simple
 * syntax, pick a variant with `t.match`.
 *
 * @param locale - BCP 47 locale.
 * @param value - The count.
 * @param type - `"cardinal"` (counts: 1 item, 2 items) or `"ordinal"` (1st, 2nd).
 * @default type "cardinal"
 * @returns `"zero"`, `"one"`, `"two"`, `"few"`, `"many"` or `"other"`, as `Intl.PluralRules#select`.
 * @throws RangeError when `locale` is not a valid BCP 47 tag.
 * @example
 * ```ts
 * selectPlural("en", 1); // "one"
 * selectPlural("en", 2, "ordinal"); // "two" (2nd)
 * t.match("items", count === 0 ? "zero" : selectPlural(intl.getLocale(), count), { count });
 * ```
 */
export function selectPlural(
  locale: string,
  value: number,
  type: Intl.PluralRuleType = "cardinal",
): Intl.LDMLPluralRule {
  const byLocale = type === "ordinal" ? ordinal : cardinal;
  let entry = byLocale.get(locale);
  if (entry === undefined) {
    // An invalid tag (or type) throws here, before it takes an entry.
    entry = { rules: new Intl.PluralRules(locale, { type }), memo: [] };
    if (byLocale.size >= DEFAULT_CACHE_SIZE) byLocale.clear();
    byLocale.set(locale, entry);
  }
  const at = memoIndex(value);
  if (at < 0) return entry.rules.select(value);
  return (entry.memo[at] ??= entry.rules.select(value));
}
