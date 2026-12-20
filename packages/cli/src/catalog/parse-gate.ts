/**
 * A gate in front of every parse of a catalog module. `oxc-parser` recurses natively and crashes
 * the whole process (a signal, no exception to catch) on input nested a few thousand levels deep,
 * with brackets or without them: `!!!…`, `1+1+…`, `1?1:1?…`, labels, `if` chains, templates,
 * generics. A worker thread's smaller stack crashes at about half the depth: templates at about
 * 1,500 levels, objects 2,300, arrays 2,600, labels and `if` chains 2,700, arrows 2,900. The
 * proper fix is a depth limit in the parser itself.
 *
 * A source the gate is sure of parses in-process. It is sure when an exact, non-recursive reading
 * of it, on plain ASCII only, keeps a whole-file score under {@link SURE_SCORE}: twice the deepest
 * bracket nesting (a template's `${` counts as a bracket), plus every operator token in the file,
 * with no resets anywhere. An operator token is a punctuator other than `,`, `;` and a key's `:`
 * (a label's `:` counts 2), an operator or nesting keyword (`new`, `typeof`, `if`, `else`, ...), a
 * bracket or a template right after a value (a call, an index, a tagged template). Since no count
 * ever goes down, no arrangement of tokens can hide nesting from it. Under the cap, every known
 * construct stays at a third or less of the depth that crashes a worker thread: templates reach
 * 500 levels (1,500 crash), conditionals 1,000 (3,400), generics 500 (1,950), objects, arrays,
 * labels, `if` chains and arrows 500 (2,300 and more).
 *
 * Every other source parses in a child process: one the gate cannot read exactly on ASCII alone
 * (outside strings, templates and comments: a non-ASCII character but a leading BOM, `\`, `#`, an
 * HTML-like comment, a `/` that opens no comment; a string that does not end on its line; JSX, or
 * any `<` where the dialect reads JSX), or one past the score. A crash there becomes a clean
 * parse error naming the file, and the child refuses a tree nested too deep for the code that
 * walks it.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { parseSync, type ParseResult, type ParserOptions, type Program } from "oxc-parser";

/** The score past which a source parses in a child process (see the module comment). */
export const SURE_SCORE = 1000;

/** How deep the tree a child parses may nest (objects and arrays) before it is refused. */
const MAX_TREE_NESTING = 1000;

/** What a gated parse gives: the program and the parse errors, as the callers read them. */
export interface GatedParse {
  readonly program: Program;
  readonly errors: readonly {
    readonly message: string;
    readonly labels: readonly { readonly start: number }[];
  }[];
}

/** Words that may nest the parser one level deeper (operators and nesting statements). */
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
  "extends",
  "keyof",
  "infer",
  "is",
  "asserts",
  "readonly",
  "unique",
  "import",
  "if",
  "for",
  "while",
  "with",
  "else",
  "do",
  "case",
  "default",
  "return",
  "throw",
]);
/**
 * Tokens after which a word and `:` may be a label's, nesting the statement after it without a
 * bracket. After `{` the bracket already counts, and after `,` it is an object's key.
 */
const BEFORE_LABEL: ReadonlySet<string> = new Set(["}", ";", ":", ")", "", "else", "do"]);
/** Extensions the parser reads without JSX. */
const NO_JSX_RE = /\.[cm]?ts$/iu;
const BOM = 0xfe_ff;
const LINE_SEPARATOR = 0x20_28;
const PARAGRAPH_SEPARATOR = 0x20_29;
const MATCHING: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

class Unsure extends Error {}

/** The exact ASCII reading of one source. */
interface Scan {
  readonly source: string;
  readonly jsx: boolean;
  /** Open brackets, innermost last; `$` for a template's `${`. */
  readonly open: string[];
  deepest: number;
  operators: number;
  /** The last two tokens (`w:` and the word for a word, `v` for another value, else the punctuator). */
  last: string;
  beforeLast: string;
}

/** Whether an ASCII code is a word character: a letter, a digit, `_` or `$`. */
const isWordCode = (code: number): boolean =>
  (code >= 97 && code <= 122) ||
  (code >= 65 && code <= 90) ||
  (code >= 48 && code <= 57) ||
  code === 95 ||
  code === 36;
const isLineEnd = (code: number): boolean =>
  code === 10 || code === 13 || code === LINE_SEPARATOR || code === PARAGRAPH_SEPARATOR;
const codeAt = (source: string, index: number): number => source.codePointAt(index) ?? -1;

function check(scan: Scan): void {
  if (2 * scan.deepest + scan.operators > SURE_SCORE) throw new Unsure();
}

function token(scan: Scan, kind: string): void {
  scan.beforeLast = scan.last;
  scan.last = kind;
}

/** Whether the last token was a value: a bracket after it is a call or an index. */
const afterValue = (scan: Scan): boolean =>
  scan.last === "v" ||
  scan.last === ")" ||
  scan.last === "]" ||
  scan.last === "}" ||
  (scan.last.startsWith("w:") && !OPERATOR_WORDS.has(scan.last.slice(2)));

function operator(scan: Scan, count = 1): void {
  scan.operators += count;
  check(scan);
}

function openBracket(scan: Scan, bracket: string): void {
  if (afterValue(scan)) operator(scan);
  scan.open.push(bracket);
  scan.deepest = Math.max(scan.deepest, scan.open.length);
  check(scan);
  token(scan, bracket);
}

/** Past a `'` or `"` string at `at`; a string that does not end on its line is unsure. */
function skipString(source: string, at: number): number {
  const quote = source[at] ?? "";
  let index = at + 1;
  for (;;) {
    const end = source.indexOf(quote, index);
    if (end === -1) throw new Unsure();
    const text = source.slice(index, end);
    if (text.includes("\n") || text.includes("\r")) throw new Unsure();
    const escape = text.indexOf("\\");
    if (escape === -1) return end + 1;
    // Past the escaped character, and look again.
    index += escape + 2;
  }
}

/** Reads a template's text from `at`: past its backtick, or past the `{` of a `${`. */
function templateText(scan: Scan, at: number): number {
  const { source } = scan;
  for (let index = at; index < source.length; index++) {
    const char = source[index];
    if (char === "\\") {
      index++;
    } else if (char === "`") {
      token(scan, "v");
      return index + 1;
    } else if (char === "$" && source[index + 1] === "{") {
      scan.open.push("$");
      scan.deepest = Math.max(scan.deepest, scan.open.length);
      check(scan);
      token(scan, "{");
      return index + 2;
    }
  }
  throw new Unsure();
}

/** Past the comment at `at`; a `/` that opens none (a regex or a division) is unsure. */
function skipComment(source: string, at: number): number {
  const next = source[at + 1];
  if (next === "/") {
    let index = at + 2;
    while (index < source.length && !isLineEnd(codeAt(source, index))) index++;
    return index;
  }
  if (next !== "*") throw new Unsure();
  const end = source.indexOf("*/", at + 2);
  if (end === -1) throw new Unsure();
  return end + 2;
}

/** Past the word or number at `at`. */
function word(scan: Scan, at: number): number {
  const { source } = scan;
  let end = at + 1;
  while (end < source.length && isWordCode(codeAt(source, end))) end++;
  const text = source.slice(at, end);
  if (OPERATOR_WORDS.has(text)) operator(scan);
  token(scan, `w:${text}`);
  return end;
}

/** Closes the innermost bracket; past it, or past the template text a `}` resumes. */
function closeBracket(scan: Scan, char: string, at: number): number {
  const innermost = scan.open.pop();
  if (innermost === "$" && char === "}") return templateText(scan, at + 1);
  if (innermost !== MATCHING[char]) throw new Unsure();
  token(scan, char);
  return at + 1;
}

/** Past the punctuator at `at`. */
function punctuator(scan: Scan, char: string, at: number): number {
  if (char === "(" || char === "[" || char === "{") {
    openBracket(scan, char);
    return at + 1;
  }
  if (char === ")" || char === "]" || char === "}") return closeBracket(scan, char, at);
  if (unreadable(scan, char, at)) throw new Unsure();
  if (char === ":") {
    // `a: a: a: …` nests labels; a key's `:` (after `,`) does not count.
    const label =
      scan.last.startsWith("w:") && BEFORE_LABEL.has(scan.beforeLast.replace(/^w:/u, ""));
    if (label) operator(scan, 2);
  } else if (char !== "," && char !== ";") {
    operator(scan);
  }
  token(scan, char);
  return at + 1;
}

/**
 * Whether the punctuator at `at` starts what the gate cannot read exactly on ASCII alone: an
 * escape, a private name or hashbang, an HTML-like comment, or JSX.
 */
function unreadable(scan: Scan, char: string, at: number): boolean {
  const { source } = scan;
  if (char === "#" || char === "\\") return true;
  if (char === "<") return scan.jsx || source[at + 1] === "!";
  return char === "-" && source.startsWith("->", at + 1);
}

/** Past the token at `at`. */
function step(scan: Scan, at: number): number {
  const { source } = scan;
  const code = codeAt(source, at);
  if (code > 127) {
    if (code === BOM && at === 0) return 1;
    throw new Unsure();
  }
  // Tab, line feed, vertical tab, form feed, carriage return and space.
  if ((code >= 9 && code <= 13) || code === 32) return at + 1;
  if (isWordCode(code)) return word(scan, at);
  const char = source[at] ?? "";
  if (char === "/") return skipComment(source, at);
  if (char === "'" || char === '"' || char === "`") return literal(scan, char, at);
  return punctuator(scan, char, at);
}

/** Past the string or template at `at`; after a value it is a tagged template, an operator. */
function literal(scan: Scan, char: string, at: number): number {
  if (afterValue(scan)) operator(scan);
  if (char === "`") return templateText(scan, at + 1);
  token(scan, "v");
  return skipString(scan.source, at);
}

/**
 * Whether the gate is sure `source` parses in-process without crashing it (see the module
 * comment).
 *
 * @param source - The module's source.
 * @param jsx - Whether the parser reads JSX in it.
 * @returns `true` when it may parse in-process.
 */
export function isSureToParse(source: string, jsx: boolean): boolean {
  const scan: Scan = {
    source,
    jsx,
    open: [],
    deepest: 0,
    operators: 0,
    last: "",
    beforeLast: "",
  };
  try {
    for (let at = 0; at < source.length;) at = step(scan, at);
  } catch (error) {
    if (error instanceof Unsure) return false;
    throw error;
  }
  return scan.open.length === 0;
}

/**
 * The child's script: parse stdin as `argv[2]` with the options in `argv[3]`, refuse a tree nested
 * past `argv[4]` (walked without recursion), and print the program and errors as JSON.
 */
const CHILD_SCRIPT = `
const { parseSync } = require(process.argv[1]);
const source = require("node:fs").readFileSync(0, "utf8");
const result = parseSync(process.argv[2], source, JSON.parse(process.argv[3]));
const errors = result.errors.map((e) => ({ message: e.message, labels: (e.labels || []).map((l) => ({ start: l.start })) }));
const limit = Number(process.argv[4]);
const stack = [[result.program, 0]];
while (stack.length > 0) {
  const [value, depth] = stack.pop();
  if (depth > limit) { process.stdout.write(JSON.stringify({ deep: true })); process.exit(0); }
  for (const key in value) {
    const child = value[key];
    if (child !== null && typeof child === "object") stack.push([child, depth + 1]);
  }
}
process.stdout.write(JSON.stringify({ program: result.program, errors }, (_key, value) =>
  typeof value === "bigint" ? { $bigint: value.toString() } : value));
`;

/** A parse that failed with `message` and no position. */
function failed(message: string): GatedParse {
  return { program: parseSync("empty.ts", "").program, errors: [{ message, labels: [] }] };
}

/** What a child prints: the parse, or `deep` for a tree nested too deep. */
type ChildOutput = GatedParse | { readonly deep: true };

const isChildOutput = (value: unknown): value is ChildOutput =>
  typeof value === "object" &&
  value !== null &&
  (("program" in value && "errors" in value && Array.isArray(value.errors)) || "deep" in value);

/** Turns the child's `{ $bigint }` back into the BigInt the parser gives in-process. */
function reviveBigInt(_key: string, value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("$bigint" in value)) return value;
  const digits: unknown = Reflect.get(value, "$bigint");
  return typeof digits === "string" ? BigInt(digits) : value;
}

let oxcEntry: string | undefined;

/** Parses `source` in a child process, so a crash of the parser stops only the child. */
function parseInChild(file: string, source: string, options: ParserOptions): GatedParse {
  oxcEntry ??= createRequire(import.meta.url).resolve("oxc-parser");
  const child = spawnSync(
    process.execPath,
    ["-e", CHILD_SCRIPT, oxcEntry, file, JSON.stringify(options), String(MAX_TREE_NESTING)],
    {
      input: source,
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 1024,
      timeout: 30_000,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    },
  );
  if (child.error !== undefined) {
    return failed(`cannot be parsed in a separate process (${child.error.message})`);
  }
  if (child.status !== 0) {
    const how = child.signal ?? `exit code ${String(child.status)}`;
    return failed(`nested too deep to parse safely: the parser stopped on it (${how})`);
  }
  const output: unknown = JSON.parse(child.stdout, reviveBigInt);
  if (!isChildOutput(output) || "deep" in output) {
    return failed(
      `nested too deep to parse safely: its tree nests past ${MAX_TREE_NESTING} levels`,
    );
  }
  return { program: output.program, errors: output.errors };
}

/**
 * Parse a catalog module behind the gate: in-process when the gate is sure that cannot crash, else
 * in a child process.
 *
 * @param file - The file name (picks the dialect, and whether JSX is read).
 * @param source - The module's source.
 * @param options - The parser's options, as the in-process parse passes them.
 * @param parse - The in-process parse, when it is not a plain `parseSync`.
 * @returns The program and the parse errors; a crash or a tree nested too deep is an error with
 *   no position.
 */
export function parseCatalogModule(
  file: string,
  source: string,
  options: ParserOptions = {},
  parse: () => ParseResult = () => parseSync(file, source, options),
): GatedParse {
  const jsx =
    options.lang === undefined
      ? !NO_JSX_RE.test(file)
      : options.lang === "jsx" || options.lang === "tsx";
  return isSureToParse(source, jsx) ? parse() : parseInChild(file, source, options);
}
