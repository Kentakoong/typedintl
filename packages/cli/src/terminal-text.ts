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
