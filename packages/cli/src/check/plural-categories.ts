/**
 * CLDR plural categories a locale defines, and which of them stand for a finite set of whole
 * numbers (English `one` is exactly 1, Arabic `zero` exactly 0). An exact `=N` branch is chosen
 * before the category, so a category whose numbers all have `=N` branches can never be picked.
 *
 * Both are read from `Intl.PluralRules`: the exact sets are found by probing, never from a locale
 * list. Computed once per locale and type.
 */

export type PluralType = "cardinal" | "ordinal";

export interface LocalePluralCategories {
  /** Every category the locale defines for the type, `other` included. */
  readonly categories: readonly string[];
  /**
   * Categories that only ever match the listed whole numbers, by category. A category matching a
   * fraction (French `one` takes 1.5) or a repeating pattern (Russian `one` takes 1, 21, 31, …)
   * is absent.
   */
  readonly exact: ReadonlyMap<string, readonly number[]>;
}

/** Whole numbers whose categories are collected; a hit at or above it means the set repeats. */
const EXACT_LIMIT = 1000;
/**
 * Probes that disqualify a category: a hit there means it is not a short list of small whole
 * numbers. `% 10` and `% 100` rules repeat in 1000-1099, `% 1000000` rules at 1000000 and up,
 * and the fractions catch rules on fraction digits (`v`, `f`, `t`) or on `i` alone.
 */
const PERIOD_PROBES: readonly number[] = [
  ...Array.from({ length: 100 }, (_, i) => EXACT_LIMIT + i),
  ...Array.from({ length: 100 }, (_, i) => 1_000_000 + i),
];
const FRACTIONS: readonly number[] = [0.01, 0.1, 0.2, 0.25, 0.5, 0.9];
const FRACTION_BASES = 110;

const cache = new Map<string, LocalePluralCategories>();

const FALLBACK: LocalePluralCategories = { categories: ["other"], exact: new Map() };

function probe(rules: Intl.PluralRules): LocalePluralCategories {
  const categories = rules.resolvedOptions().pluralCategories;
  const hits = new Map<string, number[]>();
  for (let count = 0; count < EXACT_LIMIT; count++) {
    const category = rules.select(count);
    const list = hits.get(category);
    if (list === undefined) hits.set(category, [count]);
    else list.push(count);
  }
  const unbounded = new Set<string>(["other"]);
  for (const count of PERIOD_PROBES) unbounded.add(rules.select(count));
  for (let base = 0; base < FRACTION_BASES; base++) {
    for (const fraction of FRACTIONS) unbounded.add(rules.select(base + fraction));
  }
  const exact = new Map<string, readonly number[]>();
  for (const [category, numbers] of hits) {
    if (!unbounded.has(category)) exact.set(category, numbers);
  }
  return { categories, exact };
}

/** The locale's plural categories for `type`, with their exact whole-number sets (cached). */
export function localePluralCategories(locale: string, type: PluralType): LocalePluralCategories {
  const cacheKey = `${type}:${locale}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;
  let result: LocalePluralCategories;
  try {
    result = probe(new Intl.PluralRules(locale, { type }));
  } catch {
    result = FALLBACK;
  }
  cache.set(cacheKey, result);
  return result;
}

/**
 * Whether exact branches make `category` unreachable: every count (`count - offset` selects the
 * category, counts not negative) has its own `=count` branch. Categories use the absolute value,
 * so with an offset the counts below it count too (`offset:1` and `=0` reach English `one`).
 */
export function coveredByExactCases(
  info: LocalePluralCategories,
  category: string,
  cases: ReadonlySet<string>,
  offset: number,
): boolean {
  const numbers = info.exact.get(category);
  if (numbers === undefined || numbers.length === 0) return false;
  for (const count of numbers) {
    if (!cases.has(`=${count + offset}`)) return false;
    const below = offset - count;
    if (below >= 0 && !cases.has(`=${below}`)) return false;
  }
  return true;
}
