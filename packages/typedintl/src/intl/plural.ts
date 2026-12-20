import { DEFAULT_CACHE_SIZE } from "@typedintl/shared";
import { construct } from "./cache.js";

/**
 * Default ceiling of the sparse part of a {@link NumberMemo} (numbers outside the dense 0-1023
 * array): past the distinct non-small numbers an app formats repeatedly, and small enough that a
 * long-lived server formatting untrusted numbers keeps each memo under ~0.5 MB.
 */
export const DEFAULT_MEMO_SIZE = 4096;

/** Non-negative integers below this live in an array (an indexed read), others in a Map. */
const DENSE_LIMIT = 1024;

/**
 * Results of a pure function of a number (`Intl.PluralRules#select`, `Intl.NumberFormat#format`
 * with fixed options and locale), which cost ~100-150 ns a call. A memo cannot change output.
 *
 * @internal
 */
export interface NumberMemo {
  readonly dense: string[];
  readonly sparse: Map<number, string>;
  /** Most numbers kept outside the dense range; the Map is cleared when full. `0` disables. */
  readonly limit: number;
}

/** @internal */
export const createNumberMemo = (limit: number = DEFAULT_MEMO_SIZE): NumberMemo => ({
  dense: [],
  sparse: new Map(),
  limit,
});

/** `>>> 0` keeps integers in [0, 2^32) and turns `-0`, fractions and `NaN` into another number. */
const isDense = (value: number): boolean => value < DENSE_LIMIT && Object.is(value >>> 0, value);

/**
 * The memoized result for `value`, or `undefined`. `-0` is never memoized: the Map treats it as `0`,
 * but `Intl.NumberFormat` formats it as `"-0"`.
 *
 * @internal
 */
export const memoGet = (memo: NumberMemo, value: number): string | undefined =>
  isDense(value) ? memo.dense[value] : memo.sparse.get(value);

/** @internal */
export function memoSet(memo: NumberMemo, value: number, result: string): string {
  if (!(memo.limit > 0) || Object.is(value, -0)) return result;
  if (isDense(value)) {
    memo.dense[value] = result;
  } else {
    if (memo.sparse.size >= memo.limit) memo.sparse.clear();
    memo.sparse.set(value, result);
  }
  return result;
}

interface Rules {
  readonly rules: Intl.PluralRules;
  readonly memo: NumberMemo;
}

/** Locales {@link selectPlural} keeps rules for; past it the map is cleared (and refilled on use). */
const MAX_PLURAL_LOCALES = DEFAULT_CACHE_SIZE;
const cardinal = new Map<string, Rules>();
const ordinal = new Map<string, Rules>();

/**
 * The plural category of a number, from a cached `Intl.PluralRules` with memoized results (repeat
 * calls for the same count skip `select`). For the simple syntax, pick a variant with `t.match`.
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
    // A tag Intl cannot read stands as English; an invalid type throws, before it takes an entry.
    entry = { rules: construct(Intl.PluralRules, locale, { type }), memo: createNumberMemo() };
    if (byLocale.size >= MAX_PLURAL_LOCALES) byLocale.clear();
    byLocale.set(locale, entry);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The memo only holds `select` results
  const hit = memoGet(entry.memo, value) as Intl.LDMLPluralRule | undefined;
  if (hit !== undefined) return hit;
  const category = entry.rules.select(value);
  memoSet(entry.memo, value, category);
  return category;
}
