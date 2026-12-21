import { getNumberFormat } from "./cache.js";

const COMPACT = {
  maximumFractionDigits: 1,
  notation: "compact",
} as const satisfies Intl.NumberFormatOptions;

/**
 * Compact-notation options for an amount, only where the language abbreviates it: English writes
 * 3123.45 as "3.1K", so it gets `{ maximumFractionDigits: 1, notation: "compact" }`; German writes
 * 312.45 in full, so it gets `{}` and the amount keeps its own digits (`THB 312.45`, not a rounded
 * `THB 312.5`). Spread the result into the options of the formatter that writes the amount.
 *
 * It reads the locale's own compact form: the amount is abbreviated when `formatToParts` holds a
 * `compact` part (`K`, `Mio.`, `万`).
 *
 * @param locale - The reader's locale.
 * @param amount - The amount to show.
 * @returns The compact options, or an empty object.
 * @example
 * ```ts
 * const options = { style: "currency", currency: "THB", ...compactWhenAbbreviated("en", 3123.45) };
 * getNumberFormat("en", options).format(3123.45); // "THB 3.1K"
 * ```
 */
export function compactWhenAbbreviated(
  locale: string | readonly string[],
  amount: number,
): Intl.NumberFormatOptions {
  return getNumberFormat(locale, COMPACT)
    .formatToParts(amount)
    .some(({ type }) => type === "compact")
    ? COMPACT
    : {};
}
