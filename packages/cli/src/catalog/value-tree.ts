/** A catalog value tree with the source position of every value, and line/column helpers. */

/** A key written twice in one object literal: the later value replaces the earlier one. */
export interface DuplicateObjectKey {
  /** The repeated key (one segment, relative to its object). */
  readonly key: string;
  /** 1-based line of the value that was replaced. */
  readonly previousLine: number;
  /** 1-based column of the value that was replaced. */
  readonly previousColumn: number;
  /** 1-based line of the value that replaced it. */
  readonly line: number;
  /** 1-based column of the value that replaced it. */
  readonly column: number;
}

/** A catalog value with its 1-based source position; objects and arrays hold their children. */
export type ParsedValueNode =
  | {
      readonly kind: "string";
      readonly value: string;
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly kind: "array";
      readonly value: readonly ParsedValueNode[];
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly kind: "object";
      readonly value: ReadonlyMap<string, ParsedValueNode>;
      readonly line: number;
      readonly column: number;
      /** Keys written twice in the object literal. */
      readonly duplicates?: readonly DuplicateObjectKey[] | undefined;
    };

/** Offsets where each line of `source` starts. */
export function buildLineStarts(source: string): number[] {
  const starts = [0];
  let newline = source.indexOf("\n");
  while (newline !== -1) {
    starts.push(newline + 1);
    newline = source.indexOf("\n", newline + 1);
  }
  return starts;
}

export function offsetToLineCol(
  starts: readonly number[],
  offset: number,
): { line: number; column: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const midStart = starts[mid] ?? 0;
    if (midStart <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIdx = Math.max(0, hi);
  return { line: lineIdx + 1, column: offset - (starts[lineIdx] ?? 0) + 1 };
}
