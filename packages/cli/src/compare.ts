/**
 * Order two strings by UTF-16 code unit, like `Array.prototype.sort()` without a comparator:
 * output that is written or compared must not depend on the host's locale, as `localeCompare` does.
 *
 * @param left - First string.
 * @param right - Second string.
 * @returns A negative number, zero or a positive number.
 */
export function compareCodeUnits(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
