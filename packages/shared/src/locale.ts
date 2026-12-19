/**
 * Whether `candidate` is a BCP 47 parent of `locale`: `fr` of `fr-CA`. A regional locale is sparse
 * on purpose: its parents load with it and fill in the messages it does not change.
 *
 * @param locale - The regional locale.
 * @param candidate - The locale that may be its parent.
 * @returns `true` for a parent.
 */
export const isParentLocale = (locale: string, candidate: string): boolean =>
  locale.startsWith(`${candidate}-`);

/**
 * The BCP 47 parents of `locale` that `known` accepts, nearest first: `de-CH-x` gives `de-CH`, `de`.
 *
 * @param locale - The locale.
 * @param known - Whether a parent is one of the app's locales.
 * @returns The parents.
 */
export function parentLocales(locale: string, known: (candidate: string) => boolean): string[] {
  const parents: string[] = [];
  for (let at = locale.lastIndexOf("-"); at > 0; at = locale.lastIndexOf("-", at - 1)) {
    const parent = locale.slice(0, at);
    if (known(parent)) parents.push(parent);
  }
  return parents;
}
