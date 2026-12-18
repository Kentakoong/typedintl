import type { MagicString } from "magic-string";
import type { Node } from "oxc-parser";

const SPACES_RE = /[ \t]/u;
const BLANK_RE = /^\s*$/u;
const COMMENT_LINE_RE = /^\s*(?:\/\/|\/\*|\*)/u;
const REST_OF_LINE_RE = /^[ \t]*(?:\/\/[^\n]*)?\r?\n/u;

/** Offset just past the spaces and tabs at `from`. */
function skipSpaces(code: string, from: number): number {
  let at = from;
  while (at < code.length && SPACES_RE.test(code[at] ?? "")) at++;
  return at;
}

/** Start of the line holding `offset`. */
const lineStart = (code: string, offset: number): number => code.lastIndexOf("\n", offset - 1) + 1;

/** Start of the comment-only lines right above the line at `start` (or `start` itself). */
function leadingComments(code: string, start: number): number {
  let at = start;
  while (at > 0) {
    const previous = lineStart(code, at - 1);
    const line = code.slice(previous, at - 1);
    if (!COMMENT_LINE_RE.test(line)) break;
    at = previous;
  }
  return at;
}

/**
 * Remove `items[index]` from a comma-separated list (object properties, array elements, call
 * arguments) with its comma. An item on lines of its own goes with those lines, the comment lines
 * right above it and a comment after it on its last line.
 *
 * @param edit - The file's edits.
 * @param code - The file's source.
 * @param items - The list.
 * @param index - The item to remove.
 */
export function removeListItem(
  edit: MagicString,
  code: string,
  items: readonly Node[],
  index: number,
): void {
  const item = items[index];
  if (item === undefined) return;
  let end = skipSpaces(code, item.end);
  if (code[end] === ",") end++;
  const start = lineStart(code, item.start);
  if (BLANK_RE.test(code.slice(start, item.start))) {
    const rest = REST_OF_LINE_RE.exec(code.slice(end));
    if (rest !== null) {
      edit.remove(leadingComments(code, start), end + rest[0].length);
      return;
    }
  }
  const next = items[index + 1];
  const previous = items[index - 1];
  if (next !== undefined) edit.remove(item.start, next.start);
  else if (previous === undefined) edit.remove(item.start, end);
  else edit.remove(previous.end, item.end);
}
