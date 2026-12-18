/** Most cells of the table a diff of the changed middle of a file may fill. */
const MAX_CELLS = 4_000_000;
const CONTEXT = 2;

type Line = { readonly kind: " " | "-" | "+"; readonly text: string };

/** The table of longest common subsequence lengths of every suffix pair, row-major. */
function lcsTable(before: readonly string[], after: readonly string[]): Uint32Array {
  const width = after.length + 1;
  const table = new Uint32Array((before.length + 1) * width);
  for (let row = before.length - 1; row >= 0; row--) {
    for (let col = after.length - 1; col >= 0; col--) {
      const at = row * width + col;
      table[at] =
        before[row] === after[col]
          ? (table[at + width + 1] ?? 0) + 1
          : Math.max(table[at + width] ?? 0, table[at + 1] ?? 0);
    }
  }
  return table;
}

/** The lines of `before` and `after` between their common start and end, as an LCS diff. */
function middleDiff(before: readonly string[], after: readonly string[]): Line[] | undefined {
  if (before.length * after.length > MAX_CELLS) return undefined;
  const table = lcsTable(before, after);
  const width = after.length + 1;
  const cell = (row: number, col: number): number => table[row * width + col] ?? 0;
  const lines: Line[] = [];
  let row = 0;
  let col = 0;
  while (row < before.length || col < after.length) {
    const oldLine = before[row];
    const newLine = after[col];
    if (oldLine !== undefined && oldLine === newLine) {
      lines.push({ kind: " ", text: oldLine });
      row++;
      col++;
    } else if (
      newLine !== undefined &&
      (oldLine === undefined || cell(row, col + 1) > cell(row + 1, col))
    ) {
      // Removals print before additions: an addition goes first only where it keeps more.
      lines.push({ kind: "+", text: newLine });
      col++;
    } else {
      lines.push({ kind: "-", text: oldLine ?? "" });
      row++;
    }
  }
  return lines;
}

/**
 * A short line diff of two texts: changed lines with `-` / `+` and two lines of context, hunks
 * separated by `@@ line N @@`.
 *
 * @param before - The old text.
 * @param after - The new text.
 * @returns The diff lines (empty when they are equal).
 */
export function lineDiff(before: string, after: string): string[] {
  const old = before.split("\n");
  const next = after.split("\n");
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (
    end < old.length - start &&
    end < next.length - start &&
    old[old.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end++;
  }
  const middle = middleDiff(
    old.slice(start, old.length - end),
    next.slice(start, next.length - end),
  );
  if (middle === undefined) return [`@@ lines ${start + 1}-${old.length - end} rewritten @@`];
  const lines: Line[] = [
    ...old.slice(Math.max(0, start - CONTEXT), start).map((text): Line => ({ kind: " ", text })),
    ...middle,
    ...old
      .slice(old.length - end, old.length - end + CONTEXT)
      .map((text): Line => ({ kind: " ", text })),
  ];
  const first = Math.max(0, start - CONTEXT) + 1;
  return [`@@ line ${first} @@`, ...collapse(lines).map((line) => `${line.kind} ${line.text}`)];
}

/** Long runs of unchanged lines, cut to their context. */
function collapse(lines: readonly Line[]): Line[] {
  const keep = lines.map(
    (line, at) =>
      line.kind !== " " ||
      lines.slice(Math.max(0, at - CONTEXT), at + CONTEXT + 1).some((near) => near.kind !== " "),
  );
  const result: Line[] = [];
  for (const [at, line] of lines.entries()) {
    if (keep[at] === true) result.push(line);
    else if (keep[at - 1] === true) result.push({ kind: " ", text: "…" });
  }
  return result;
}
