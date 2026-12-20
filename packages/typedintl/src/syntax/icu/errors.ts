/**
 * Structured ICU 1.0 syntax error with source offset, 1-based line, and column. Its message starts
 * with `[typedintl] ` and ends with `(at line:column)`.
 */
export class ICUSyntaxError extends SyntaxError {
  /** 0-based offset into the template. */
  readonly offset: number;
  /** 1-based line. */
  readonly line: number;
  /** 1-based column. */
  readonly column: number;

  /**
   * @param message - Problem description (without location).
   * @param source - Template being parsed, used to compute line and column.
   * @param offset - 0-based error offset.
   */
  constructor(message: string, source: string, offset: number) {
    let line = 1;
    let column = 1;
    for (let i = 0; i < offset && i < source.length; i++) {
      if (source.codePointAt(i) === 10) {
        line++;
        column = 1;
      } else {
        column++;
      }
    }
    super(`[typedintl] ${message} (at ${line}:${column})`);
    this.name = "ICUSyntaxError";
    this.offset = offset;
    this.line = line;
    this.column = column;
  }
}

/** Error thrown for a template that is neither precompiled nor parseable. */
export class ICUNotCompiledError extends Error {
  /** The template that was not found in the compiled map. */
  readonly template: string;

  /**
   * @param template - Template missing from the compiled map.
   * @param hint - How to fix it (defaults to the build plugin advice).
   */
  constructor(
    template: string,
    hint = "Check that the typedintl build plugin transforms the catalog module that defines it.",
  ) {
    super(`[typedintl] ICU template is not precompiled: "${template}". ${hint}`);
    this.name = "ICUNotCompiledError";
    this.template = template;
  }
}
