/**
 * A gate in front of every parse of a catalog module. The parser recurses natively and crashes the
 * whole process (no exception to catch) on input nested a few thousand levels deep, with brackets
 * or without them: `!!!…`, `1+1+…`, `x.a.a…`, `1?1:1?…`, `new new …`, arrow, call and assignment
 * chains. A catalog needs none of that, so a source is refused before parsing when a bound on how
 * deep the parser could recurse passes {@link MAX_PARSE_DEPTH}. The proper fix is a depth limit in
 * the parser itself.
 *
 * The gate tokenizes exactly, without recursion: strings, templates with their `${}`, and comments.
 * Where exact reading needs grammar it fails closed instead: a `/` that opens no comment (a regex
 * or a division; a catalog holds neither), a string that does not end on its line, and, where the
 * dialect allows JSX, a `<` that may open an element. The bound is, summed over the open brackets,
 * 1 for each bracket plus the operator tokens since the last `,` or `;` inside it; `else` and `do`,
 * which nest statements across a `;`, count until their bracket closes.
 */

/** The deepest bound a catalog module may reach before it is refused. */
export const MAX_PARSE_DEPTH = 1000;

/** Why a source is refused, and where. */
export interface ParseGateProblem {
  readonly reason: string;
  /** Offset in the source. */
  readonly at: number;
}

/** Words that start a statement and can never continue an expression: they end the one before. */
const STATEMENT_WORDS: ReadonlySet<string> = new Set(["const", "var", "export"]);
/** Words that nest a statement in the one before, across its `;`. */
const NESTING_WORDS: ReadonlySet<string> = new Set(["else", "do"]);
/** Words that are operators: each may nest the parser one level deeper. */
const OPERATOR_WORDS: ReadonlySet<string> = new Set([
  "new",
  "typeof",
  "void",
  "delete",
  "await",
  "yield",
  "in",
  "of",
  "instanceof",
  "as",
  "satisfies",
  "keyof",
  "extends",
  "infer",
  "is",
  "asserts",
  "readonly",
  "unique",
  "async",
  "return",
  "throw",
  "case",
  "if",
  "for",
  "while",
  "with",
  "switch",
  "try",
  "catch",
  "finally",
  "function",
  "class",
  "import",
]);

/** Extensions the parser reads without JSX. */
const NO_JSX_RE = /\.[cm]?ts$/iu;

/** Character codes the gate reads. */
const CODE = {
  Tab: 9,
  VerticalTab: 11,
  FormFeed: 12,
  LineFeed: 10,
  CarriageReturn: 13,
  Space: 32,
  DoubleQuote: 34,
  Dollar: 36,
  SingleQuote: 39,
  OpenParen: 40,
  CloseParen: 41,
  Star: 42,
  Comma: 44,
  Dot: 46,
  Slash: 47,
  Digit0: 48,
  Digit9: 57,
  Semicolon: 59,
  Less: 60,
  UpperA: 65,
  UpperZ: 90,
  OpenBracket: 91,
  Backslash: 92,
  CloseBracket: 93,
  Underscore: 95,
  Backtick: 96,
  LowerA: 97,
  LowerZ: 122,
  OpenBrace: 123,
  CloseBrace: 125,
  NonAscii: 128,
} as const;

/** One open bracket (the first is the file itself). */
interface Level {
  /** Operator tokens since the last `,` or `;`. */
  ops: number;
  /** `else` and `do` seen inside it. */
  nested: number;
  /** Whether it is a template's `${`, whose `}` resumes the template's text. */
  readonly template: boolean;
}

/** The gate's reading of one source. */
interface Scan {
  readonly source: string;
  readonly jsx: boolean;
  readonly levels: Level[];
  /** The bound: the open brackets, plus every level's `ops` and `nested`. */
  bound: number;
  /** Whether the last token was a value (an operand), not an operator or a bracket. */
  afterValue: boolean;
}

class Refused extends Error {
  readonly at: number;

  constructor(reason: string, at: number) {
    super(reason);
    this.at = at;
  }
}

const isWordCode = (code: number): boolean =>
  (code >= CODE.LowerA && code <= CODE.LowerZ) ||
  (code >= CODE.UpperA && code <= CODE.UpperZ) ||
  (code >= CODE.Digit0 && code <= CODE.Digit9) ||
  code === CODE.Underscore ||
  code === CODE.Dollar ||
  code === CODE.Backslash ||
  code >= CODE.NonAscii;

/** The UTF-16 unit's code point at `index` (a surrogate's own), or -1 past the end. */
const codeAt = (source: string, index: number): number => source.codePointAt(index) ?? -1;

const isDigit = (code: number): boolean => code >= CODE.Digit0 && code <= CODE.Digit9;

const isSpace = (code: number): boolean =>
  code === CODE.Space ||
  code === CODE.Tab ||
  code === CODE.LineFeed ||
  code === CODE.CarriageReturn ||
  code === CODE.VerticalTab ||
  code === CODE.FormFeed;

const top = (scan: Scan): Level => scan.levels.at(-1) ?? { ops: 0, nested: 0, template: false };

function grow(scan: Scan, at: number): void {
  scan.bound++;
  if (scan.bound > MAX_PARSE_DEPTH) {
    throw new Refused(
      `nested more than ${MAX_PARSE_DEPTH} levels deep (brackets and operators), more than a catalog needs and more than is parsed safely`,
      at,
    );
  }
}

function addOp(scan: Scan, at: number): void {
  top(scan).ops++;
  grow(scan, at);
}

/** `,`, `;` or a statement word: what is pending at this level has ended. */
function endExpression(scan: Scan): void {
  const level = top(scan);
  scan.bound -= level.ops;
  level.ops = 0;
}

function open(scan: Scan, at: number, template: boolean): void {
  addOp(scan, at);
  scan.levels.push({ ops: 0, nested: 0, template });
  grow(scan, at);
}

/** Closes the innermost bracket; `true` when it was a template's `${`. */
function close(scan: Scan): boolean {
  if (scan.levels.length <= 1) return false;
  const level = scan.levels.pop();
  if (level === undefined) return false;
  scan.bound -= 1 + level.ops + level.nested;
  return level.template;
}

/** Past a `'` or `"` string starting at `at`; refuses one that does not end on its line. */
function skipString(scan: Scan, at: number): number {
  const { source } = scan;
  const quote = codeAt(source, at);
  for (let index = at + 1; index < source.length; index++) {
    const code = codeAt(source, index);
    if (code === quote) return index + 1;
    if (code === CODE.LineFeed || code === CODE.CarriageReturn) break;
    if (code === CODE.Backslash) {
      // A line continuation may be `\r\n`.
      const next = codeAt(source, index + 1);
      index += next === CODE.CarriageReturn && codeAt(source, index + 2) === CODE.LineFeed ? 2 : 1;
    }
  }
  throw new Refused("has a string that does not end on its line", at);
}

/** Reads a template's text from `at`; past its closing backtick, or past the `{` of a `${`. */
function templateText(scan: Scan, at: number): number {
  const { source } = scan;
  for (let index = at; index < source.length; index++) {
    const code = codeAt(source, index);
    if (code === CODE.Backslash) {
      index++;
    } else if (code === CODE.Backtick) {
      return index + 1;
    } else if (code === CODE.Dollar && codeAt(source, index + 1) === CODE.OpenBrace) {
      open(scan, index, true);
      return index + 2;
    }
  }
  throw new Refused("has a template that does not end", at);
}

/** Past a comment starting at `at`, or refuses the `/` there: a regex or a division. */
function skipSlash(source: string, at: number): number {
  const next = codeAt(source, at + 1);
  if (next === CODE.Slash) {
    const end = source.indexOf("\n", at);
    return end === -1 ? source.length : end;
  }
  if (next === CODE.Star) {
    const end = source.indexOf("*/", at + 2);
    if (end === -1) throw new Refused("has a comment that does not end", at);
    return end + 2;
  }
  throw new Refused(
    "has a `/` outside a string or comment (a regex or a division), which a catalog never holds",
    at,
  );
}

/** Past a word or number starting at `at`, counting it as its kind of token. */
function word(scan: Scan, at: number): number {
  const { source } = scan;
  let end = at + 1;
  while (end < source.length && isWordCode(codeAt(source, end))) end++;
  const text = source.slice(at, end);
  if (STATEMENT_WORDS.has(text)) {
    endExpression(scan);
    scan.afterValue = false;
  } else if (NESTING_WORDS.has(text)) {
    top(scan).nested++;
    grow(scan, at);
    scan.afterValue = false;
  } else if (OPERATOR_WORDS.has(text)) {
    addOp(scan, at);
    scan.afterValue = false;
  } else {
    scan.afterValue = true;
  }
  return end;
}

/** Reads the punctuator at `at`; past it. */
function punctuator(scan: Scan, code: number, at: number): number {
  if (code === CODE.OpenParen || code === CODE.OpenBracket || code === CODE.OpenBrace) {
    open(scan, at, false);
    scan.afterValue = false;
    return at + 1;
  }
  if (code === CODE.CloseParen || code === CODE.CloseBracket || code === CODE.CloseBrace) {
    const resumes = close(scan);
    // After a `}` a `<` may start a statement (an element), so it counts as no value.
    scan.afterValue = code !== CODE.CloseBrace;
    return resumes ? templateText(scan, at + 1) : at + 1;
  }
  if (code === CODE.Comma || code === CODE.Semicolon) {
    endExpression(scan);
  } else if (code === CODE.Less && scan.jsx && !scan.afterValue) {
    throw new Refused("may hold JSX, which a catalog never holds", at);
  } else {
    addOp(scan, at);
  }
  scan.afterValue = false;
  return at + 1;
}

/** Reads the token at `at`; past it. */
function token(scan: Scan, at: number): number {
  const { source } = scan;
  const code = codeAt(source, at);
  if (isSpace(code)) return at + 1;
  if (code === CODE.Slash) return skipSlash(source, at);
  if (code === CODE.SingleQuote || code === CODE.DoubleQuote) {
    scan.afterValue = true;
    return skipString(scan, at);
  }
  if (code === CODE.Backtick) {
    addOp(scan, at);
    const end = templateText(scan, at + 1);
    scan.afterValue = true;
    return end;
  }
  if (isWordCode(code)) return word(scan, at);
  if (code === CODE.Dot && isDigit(codeAt(source, at + 1))) return word(scan, at);
  return punctuator(scan, code, at);
}

/**
 * Why `source` may not be parsed as a catalog module, if it may not: it could nest the parser too
 * deep, or holds what a catalog never does and the gate cannot read exactly (see the module
 * comment).
 *
 * @param source - The module's source.
 * @param file - Its file name: whether the parser reads JSX in it.
 * @returns The problem, or `undefined` when the source may be parsed.
 */
export function parseGateProblem(source: string, file: string): ParseGateProblem | undefined {
  const scan: Scan = {
    source,
    jsx: !NO_JSX_RE.test(file),
    levels: [{ ops: 0, nested: 0, template: false }],
    bound: 0,
    afterValue: false,
  };
  try {
    for (let at = 0; at < source.length;) at = token(scan, at);
  } catch (error) {
    if (error instanceof Refused) return { reason: error.message, at: error.at };
    throw error;
  }
  return undefined;
}
