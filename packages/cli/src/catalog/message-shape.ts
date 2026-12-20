const SIMPLE_PLACEHOLDER_RE = /\{\s*([a-zA-Z0-9_]+)\s*\}/gu;
const I18NEXT_PLACEHOLDER_RE = /\{\{\s*(?:-\s*)?([a-zA-Z0-9_.-]+)\s*(?:,[^}]*)?\}\}/gu;
const TAG_RE = /<\/?([A-Za-z_][\w-]*)\s*\/?>/gu;

/**
 * The param names and tag names of a message written in the `simple` or `i18next` syntax, in
 * first-use order. The one reading of those syntaxes: `check` compares languages with it and
 * `explain` prints it. (ICU messages are parsed instead.)
 *
 * @param value - The message text.
 * @param syntax - `simple` (`{name}`, `<b>`) or `i18next` (`{{name}}`).
 * @returns The distinct params and tags.
 */
export function placeholdersOf(
  value: string,
  syntax: "simple" | "i18next",
): { readonly params: Set<string>; readonly tags: Set<string> } {
  const params = new Set<string>();
  const tags = new Set<string>();
  const placeholderRe = syntax === "i18next" ? I18NEXT_PLACEHOLDER_RE : SIMPLE_PLACEHOLDER_RE;
  for (const match of value.matchAll(placeholderRe)) {
    if (match[1] !== undefined && match[1].length > 0) params.add(match[1]);
  }
  if (syntax === "simple") {
    for (const match of value.matchAll(TAG_RE)) {
      if (match[1] !== undefined && match[1].length > 0) tags.add(match[1]);
    }
  }
  return { params, tags };
}
