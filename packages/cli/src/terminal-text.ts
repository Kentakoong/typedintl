/**
 * Characters that must not reach a terminal or CI log as they are: C0 and C1 controls (newlines
 * that start a fake GitHub workflow command, ESC that starts ANSI/OSC sequences), format
 * characters (bidi overrides and isolates, zero-width characters) and the Unicode line and
 * paragraph separators.
 */
const UNSAFE_TEXT_RE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

const escapeChar = (char: string): string =>
  `\\u${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

/**
 * Text read from a project (catalog keys and messages, file names, PO entries, registry paths) as
 * it may be shown in a human-readable report: every control and format character as `\uXXXX`.
 *
 * @param text - Untrusted text.
 * @returns `text` with nothing a terminal or a CI log interprets.
 */
export function escapeControls(text: string): string {
  return text.replaceAll(UNSAFE_TEXT_RE, escapeChar);
}

/**
 * Loops instead of `/x+$/` regexes: an end-anchored run is retried from every position of a long
 * run that does not end the string, which backtracks quadratically on hostile input.
 */

/**
 * `text` without the run of `char` at its end.
 *
 * @param text - Any text.
 * @param char - One UTF-16 code unit.
 * @returns `text` with trailing `char`s removed.
 */
export function trimEndOf(text: string, char: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === char) end--;
  return text.slice(0, end);
}

/**
 * `text` without its first `#` comment that follows whitespace (YAML), and the whitespace before
 * it: `a  # note` is `a`, `a#b` stays.
 *
 * @param text - One line.
 * @returns The line up to its comment.
 */
export function stripHashComment(text: string): string {
  for (let index = 1; index < text.length; index++) {
    if (text[index] !== "#" || !/\s/u.test(text[index - 1] ?? "")) continue;
    let start = index - 1;
    while (start > 0 && /\s/u.test(text[start - 1] ?? "")) start--;
    return text.slice(0, start);
  }
  return text;
}
