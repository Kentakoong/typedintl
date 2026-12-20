/**
 * A gate in front of every parse of a catalog module. `oxc-parser` recurses natively and crashes
 * the whole process (a signal, no exception to catch) on input nested deep enough, with brackets
 * or without them: `!!!…`, `1?1:1?…`, labels, `if` chains, templates, generics, functions. How
 * deep depends on the thread's stack: on a 1 MB stack (a constrained worker thread), functions
 * crash at 293 levels and templates at 361; on the main thread's 8 MB, about eight times deeper.
 * The proper fix is a depth limit in the parser itself.
 *
 * A source the gate is sure of parses in-process. It is sure when an exact, non-recursive reading
 * of it, on plain ASCII only, keeps a whole-file score under {@link SURE_SCORE}, with no count
 * ever going down: 7 for each level of the deepest bracket nesting, plus the weight of every
 * operator token in the file. Most tokens weigh 1; a few weigh what one level of their construct
 * costs the stack against the others: `${` 3 more than its bracket, `<` 7, `if`, `while`,
 * `with`, `else`, `do`, a label's `:` and `=>` 5, `for` 6, `async` 5, `namespace` and `module` 8, `yield`, `is`, `?` and `=` 4, `function` and
 * `class` 3, `new`, `keyof`, `readonly`, `unique` and `infer` 2. `,`, `;` and a key's `:` weigh
 * nothing, and a bracket or a template counts as a token only right after a value (a call, an
 * index, a tag). Since no count goes down, no arrangement of tokens can hide nesting from it. Under
 * the cap, every construct measured stays at under a third of its crash depth on a 1 MB stack:
 * functions reach 82 levels (293 crash), `async (` 82 (275), `for` chains 165 (583), `yield` chains 246 (825), `yield*` 197, type predicates 197 (660), nested `namespace` 62 (210), templates 99
 * (361), unclosed generics 142 (470), object types 142 (494), labels, `if` and `do` chains 198
 * (654), arrows 198 (703), conditionals and assignments 248 (825), `new` 496 (1,801), `keyof` 498
 * (2,460), member, call and sum chains 1,000 (4,901).
 *
 * Every other source is first parsed in a child process, on a worker thread with a third of a
 * 1 MB stack: one the gate cannot read exactly on ASCII alone (outside strings, templates and
 * comments: a non-ASCII character but a leading BOM, `\`, `#`, an HTML-like comment, a `/` that
 * opens no comment; a string that does not end on its line; where the dialect reads JSX, a `<` that
 * may open an element: one not right after a name, a literal or `]`), or one past the score. When
 * the child's parse returns, the parse in-process has the same threefold margin and runs; when it
 * crashes, the module is refused with a parse error naming the file. A file costs at most one
 * process start per file and content, however often and by whichever reader it is parsed; and a
 * reader that has many files at hand ({@link prepareCatalogModules}) has the ones the gate is not
 * sure of tried together, in one child that parses them one after the other, on the same small
 * stack, each with its own time limit, and reports each as it finishes. When that child crashes,
 * the files it reported keep their answers; the one it was on is tried alone, as it would be
 * without the batch, so the refusal names it and no other; and the rest go on in a new child.
 *
 * Windows may not honour the child's small stack. There, one more process start per process
 * (not per file) parses a nest known to crash on that stack, before the first file the gate is not
 * sure of. If that survives, a child's parse proves nothing, and such a file is parsed only when
 * its score is under twice the cap, counting what the gate cannot read at the heaviest weight (a
 * character outside ASCII as a space), and every character as code from there to the end of the
 * line, in a string or a comment too, with no bracket closing; to the end of the file once a
 * quote, a backtick, a `\` or a block comment opens on such a line, since it may run on. Otherwise
 * it is refused, with the reason. A shallow file the gate is unsure of (a regex, a `#`, an escape,
 * a non-ASCII name) still parses in-process.
 */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { parseSync, type ParseResult, type ParserOptions, type Program } from "oxc-parser";
import { dialectOptions } from "./parse-module.js";

/** The score past which a source parses in a child process (see the module comment). */
export const SURE_SCORE = 1000;
/**
 * The score a lenient scan allows (see {@link isSureToParse}): twice the sure score, at which every
 * construct measured stays under two thirds of its crash depth on a 1 MB stack, the least a main
 * thread may have.
 */
const LENIENT_SCORE = 2000;
/** What each level of the deepest bracket nesting adds to the score. */
const DEPTH_WEIGHT = 7;
/** What a template's `${` adds besides its depth: templates nest the parser deepest. */
const TEMPLATE_WEIGHT = 3;
/** Punctuators that nest the parser deeper than one point's worth, with their weight. */
const PUNCTUATOR_WEIGHTS: Readonly<Record<string, number>> = { "<": 7, "?": 4, "=": 4 };
/** An arrow's `=>`, and a label's `:`. */
const ARROW_WEIGHT = 5;
const LABEL_WEIGHT = 5;

/** What a gated parse gives: the program and the parse errors, as the callers read them. */
export interface GatedParse {
  readonly program: Program;
  readonly errors: readonly {
    readonly message: string;
    readonly labels: readonly { readonly start: number }[];
  }[];
}

/**
 * Words that may nest the parser deeper (operators and nesting statements), with their weight in
 * the score: what each level of the construct costs the parser's stack, against the others.
 */
const OPERATOR_WORDS: ReadonlyMap<string, number> = new Map([
  ["new", 2],
  ["async", 5],
  ["namespace", 8],
  ["module", 8],
  ["typeof", 1],
  ["void", 1],
  ["delete", 1],
  ["await", 1],
  ["yield", 4],
  ["in", 1],
  ["of", 1],
  ["instanceof", 1],
  ["as", 1],
  ["satisfies", 1],
  ["extends", 1],
  ["keyof", 2],
  ["infer", 2],
  ["is", 4],
  ["asserts", 1],
  ["readonly", 2],
  ["unique", 2],
  ["import", 1],
  ["if", 5],
  ["for", 6],
  ["while", 5],
  ["with", 5],
  ["else", 5],
  ["do", 5],
  ["case", 1],
  ["default", 1],
  ["return", 1],
  ["throw", 1],
  ["function", 3],
  ["class", 3],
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
  /** Counts what the gate cannot read exactly, at the heaviest weight, instead of giving up. */
  readonly lenient: boolean;
  /**
   * Where a lenient scan cannot tell code from a string or a comment: up to this index it counts
   * every character as code, and no bracket closes. A regex, a `#`, an escape or an HTML-like
   * comment holds to its line's end; a string that goes on, or a JSX element, to the file's end.
   */
  blindUntil: number;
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
  const cap = scan.lenient ? LENIENT_SCORE : SURE_SCORE;
  if (DEPTH_WEIGHT * scan.deepest + scan.operators > cap) throw new Unsure();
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

/**
 * Whether a `<` here compares or opens type arguments even where the dialect reads JSX: after a
 * name, a literal or `]`. After `)` or `}` it may open an element (`if (a) <b />`, `{} <b />`).
 */
const beforeOperatorLess = (scan: Scan): boolean =>
  scan.last !== ")" && scan.last !== "}" && afterValue(scan);

function operator(scan: Scan, count = 1): void {
  scan.operators += count;
  check(scan);
}

/** What a source the gate cannot read exactly weighs where it counts it anyway (see {@link Scan}). */
const LENIENT_WEIGHT = 7;

/** Where the gate cannot read on: unsure, or, when lenient, counted at its heaviest, then `next`. */
function giveUp(scan: Scan, next: number, toEnd = false): number {
  if (!scan.lenient) throw new Unsure();
  if (toEnd) scan.blindUntil = Infinity;
  else {
    const rest = scan.source.slice(next).search(/[\n\r\u2028\u2029]/u);
    scan.blindUntil = Math.max(scan.blindUntil, rest === -1 ? Infinity : next + rest);
  }
  operator(scan, LENIENT_WEIGHT);
  return next;
}

function openBracket(scan: Scan, bracket: string): void {
  if (afterValue(scan)) operator(scan);
  scan.open.push(bracket);
  scan.deepest = Math.max(scan.deepest, scan.open.length);
  check(scan);
  token(scan, bracket);
}

/** Past a `'` or `"` string at `at`; a string that does not end on its line is unsure. */
function skipString(scan: Scan, at: number): number {
  const { source } = scan;
  const quote = source[at] ?? "";
  let index = at + 1;
  for (;;) {
    const end = source.indexOf(quote, index);
    const text = end === -1 ? "\n" : source.slice(index, end);
    if (text.includes("\n") || text.includes("\r")) return giveUp(scan, at + 1, true);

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
      operator(scan, TEMPLATE_WEIGHT);
      token(scan, "{");
      return index + 2;
    }
  }
  return giveUp(scan, source.length, true);
}

/** Past the comment at `at`; a `/` that opens none (a regex or a division) is unsure. */
function skipComment(scan: Scan, at: number): number {
  const { source } = scan;
  const next = source[at + 1];
  if (next === "/") {
    let index = at + 2;
    while (index < source.length && !isLineEnd(codeAt(source, index))) index++;
    return index;
  }
  if (next !== "*") return giveUp(scan, at + 1);
  const end = source.indexOf("*/", at + 2);
  return end === -1 ? giveUp(scan, source.length, true) : end + 2;
}

/** Past the word or number at `at`. */
function word(scan: Scan, at: number): number {
  const { source } = scan;
  let end = at + 1;
  while (end < source.length && isWordCode(codeAt(source, end))) end++;
  const text = source.slice(at, end);
  const weight = OPERATOR_WORDS.get(text);
  if (weight !== undefined) operator(scan, weight);
  token(scan, `w:${text}`);
  return end;
}

/** Closes the innermost bracket; past it, or past the template text a `}` resumes. */
function closeBracket(scan: Scan, char: string, at: number): number {
  const innermost = scan.open.pop();
  if (innermost === "$" && char === "}") return templateText(scan, at + 1);
  if (innermost !== MATCHING[char]) giveUp(scan, at);
  token(scan, char);
  return at + 1;
}

/** What the punctuator `char` weighs: a label's `:` 5, a key's `:`, `,` and `;` nothing. */
function punctuatorWeight(scan: Scan, char: string): number {
  if (char === "," || char === ";") return 0;
  if (char !== ":") return PUNCTUATOR_WEIGHTS[char] ?? 1;
  // `a: a: a: …` nests labels; a key's `:` (after `,`) does not.
  const label = scan.last.startsWith("w:") && BEFORE_LABEL.has(scan.beforeLast.replace(/^w:/u, ""));
  return label ? LABEL_WEIGHT : 0;
}

/** Past the punctuator at `at`. */
function punctuator(scan: Scan, char: string, at: number): number {
  if (char === "(" || char === "[" || char === "{") {
    openBracket(scan, char);
    return at + 1;
  }
  if (char === ")" || char === "]" || char === "}") return closeBracket(scan, char, at);
  if (unreadable(scan, char, at)) giveUp(scan, at, char === "<" && scan.jsx);
  if (char === "=" && scan.source[at + 1] === ">") {
    operator(scan, ARROW_WEIGHT);
    token(scan, "=>");
    return at + 2;
  }
  operator(scan, punctuatorWeight(scan, char));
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
  if (char === "<") return source[at + 1] === "!" || (scan.jsx && !beforeOperatorLess(scan));
  return char === "-" && source.startsWith("->", at + 1);
}

/** Characters that open what may run past a line: a string, a template, an escape. */
const BLIND_OPENERS: ReadonlySet<string> = new Set(["'", '"', "`", "\\"]);

/** Whether the character at `at` opens a string, a template, a comment or an escape. */
const opensText = (source: string, at: number): boolean =>
  BLIND_OPENERS.has(source[at] ?? "") || (source[at] === "/" && source[at + 1] === "*");

/** What a punctuator weighs on a blind line: an escape or a `#` the most, a closer nothing. */
function blindWeight(char: string): number {
  if (char === "\\" || char === "#") return LENIENT_WEIGHT;
  if (char === ")" || char === "]" || char === "}") return 0;
  return PUNCTUATOR_WEIGHTS[char] ?? 1;
}

/** Past the character at `at`, read as code whatever it is part of (see {@link Scan.blindUntil}). */
function blindStep(scan: Scan, at: number): number {
  const { source } = scan;
  const code = codeAt(source, at);
  const char = source[at] ?? "";
  if (code > 127) return at + (code > 0xff_ff ? 2 : 1);
  // What opens text may run past the line: the rest of the file is blind too. So does a `}` that
  // ends a template's `${`: the next line is template text, which may hold a quote or a backtick.
  if (opensText(source, at) || (char === "}" && scan.open.includes("$"))) {
    scan.blindUntil = Infinity;
  }
  if (isWordCode(code)) return word(scan, at);
  if (char === "(" || char === "[" || char === "{") openBracket(scan, char);
  else if (code > 32) operator(scan, blindWeight(char));
  return at + 1;
}

/**
 * Past the character outside ASCII at `at`: a leading BOM, else unsure. A lenient scan reads it as
 * a space (a keyword beside it still counts): no operator is outside ASCII, and it changes
 * nothing a string, a template or a comment ends at, so the scan stays exact.
 */
function nonAscii(scan: Scan, code: number, at: number): number {
  if (code === BOM && at === 0) return 1;
  if (!scan.lenient) throw new Unsure();
  return at + (code > 0xff_ff ? 2 : 1);
}

/** Past the token at `at`. */
function step(scan: Scan, at: number): number {
  if (at < scan.blindUntil) return blindStep(scan, at);
  const { source } = scan;
  const code = codeAt(source, at);
  if (code > 127) return nonAscii(scan, code, at);
  // Tab, line feed, vertical tab, form feed, carriage return and space.
  if ((code >= 9 && code <= 13) || code === 32) return at + 1;
  if (isWordCode(code)) return word(scan, at);
  const char = source[at] ?? "";
  if (char === "/") return skipComment(scan, at);
  if (char === "'" || char === '"' || char === "`") return literal(scan, char, at);
  return punctuator(scan, char, at);
}

/** Past the string or template at `at`; after a value it is a tagged template, an operator. */
function literal(scan: Scan, char: string, at: number): number {
  if (afterValue(scan)) operator(scan);
  if (char === "`") return templateText(scan, at + 1);
  token(scan, "v");
  return skipString(scan, at);
}

/**
 * Whether the gate is sure `source` parses in-process without crashing it (see the module
 * comment).
 *
 * @param source - The module's source.
 * @param jsx - Whether the parser reads JSX in it.
 * @param lenient - Whether to count what the gate cannot read exactly (each at the heaviest
 *   weight, a character outside ASCII as a space) instead of giving up on it, and what follows it on its line as code.
 * @returns `true` when it may parse in-process.
 */
export function isSureToParse(source: string, jsx: boolean, lenient = false): boolean {
  const scan: Scan = {
    source,
    jsx,
    lenient,
    blindUntil: 0,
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
  return lenient || scan.open.length === 0;
}

/**
 * The child's script: parse stdin as `argv[2]` with the options in `argv[3]`, in a worker thread
 * whose stack is `argv[4]` MB, and exit 0 when that parse returns. A parse the small stack cannot
 * hold crashes the child, with a signal. It parses with raw transfer, lazily, where that works, as
 * the catalog reader does: only the parse matters here, and a large file's tree as a JSON string
 * can outgrow the longest string JavaScript holds.
 */
const CHILD_SCRIPT = `
const { Worker } = require("node:worker_threads");
const [, oxc, file, options, stackMb] = process.argv;
const source = require("node:fs").readFileSync(0, "utf8");
const worker = new Worker(
  'const { parentPort, workerData: { oxc, file, source, options } } = require("node:worker_threads"); const { parseSync, rawTransferSupported } = require(oxc); let raw = process.env.TYPEDINTL_NO_RAW_TRANSFER !== "1" && rawTransferSupported(); if (raw) { try { parseSync(file, source, { ...options, experimentalRawTransfer: true, experimentalLazy: true }); } catch { raw = false; } } if (!raw) parseSync(file, source, options).errors.length; parentPort.postMessage(0);',
  { eval: true, workerData: { oxc, file, source, options: JSON.parse(options) }, resourceLimits: { stackSizeMb: Number(stackMb) } },
);
worker.once("message", () => process.exit(0));
worker.once("error", (error) => { process.stderr.write(String(error && error.message)); process.exit(2); });
`;

/**
 * The stack, in MB, the child parses on: a third of 1 MB, the smallest stack typedintl expects to
 * run on (a constrained worker thread). A module that parses on it leaves a threefold margin.
 */
const CHILD_STACK_MB = 0.34;

/** How long a child may take: 10 s, and 1 s more per 10 MB of source. */
const childTimeout = (source: string): number =>
  10_000 + Math.ceil(source.length / 10_000_000) * 1000;

/** The environment for the child: without `NODE_OPTIONS` and the other `NODE_*` settings. */
function childEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: "1" };
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.startsWith("NODE_")) env[name] = value;
  }
  return env;
}

/** Why a file is refused where the child's small stack is not honoured. */
const UNPROVEN =
  "could not be checked for nesting that crashes the parser: the gate cannot read it exactly, and this system gives no small stack to try it on first";

/**
 * The in-process parse, with a throw that is not a parse error (the parser failing to hand back a
 * tree too large for a string, where raw transfer is missing) as a failed parse naming why.
 */
function inProcess(parse: () => ParseResult): GatedParse {
  try {
    return parse();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return failed(`could not be parsed in-process (${reason})`);
  }
}

/** A parse that failed with `message` and no position. */
function failed(message: string): GatedParse {
  return { program: parseSync("empty.ts", "").program, errors: [{ message, labels: [] }] };
}

/** An exit status Windows gives a crashed process (an NTSTATUS such as 0xC00000FD). */
const WINDOWS_CRASH = 0xc0_00_00_00;

let oxcEntry: string | undefined;
let honoured: boolean | undefined;
/** Nested arrays, at a depth that crashes a parse on a worker stack of {@link CHILD_STACK_MB}. */
const CANARY_DEPTH = 2000;

/** The child's answer by file, dialect and content, so a file costs one child however often it is read. */
const childAnswers = new Map<string, string>();
const MAX_CHILD_ANSWERS = 100_000;

/** What the parser reads `file` as: the language from the options, else from the extension. */
function dialectOf(file: string, options: ParserOptions): string {
  const lang =
    options.lang ?? /\.([cm]?[jt]sx?)$/iu.exec(file)?.[1]?.toLowerCase().replace(/^[cm]/u, "");
  return `${lang ?? ""}:${options.sourceType ?? ""}`;
}

/** What {@link childAnswers} keys a file by: its name, dialect and content. */
function answerKey(file: string, source: string, options: ParserOptions): string {
  return createHash("sha256")
    .update(file)
    .update("\0")
    .update(dialectOf(file, options))
    .update("\0")
    .update(process.env["TYPEDINTL_NO_RAW_TRANSFER"] ?? "")
    .update("\0")
    .update(source)
    .digest("hex");
}

/** Keeps the child's `answer` (`""` for none) for `key`, forgetting the oldest at the limit. */
function remember(key: string, answer: string): void {
  if (childAnswers.size >= MAX_CHILD_ANSWERS) {
    const [oldest] = childAnswers.keys();
    if (oldest !== undefined) childAnswers.delete(oldest);
  }
  childAnswers.set(key, answer);
}

/** {@link childProblem}, asked once per file, dialect and content. */
function cachedChildProblem(
  file: string,
  source: string,
  options: ParserOptions,
): string | undefined {
  const key = answerKey(file, source, options);
  let answer = childAnswers.get(key);
  if (answer === undefined) {
    answer = childProblem(file, source, options) ?? "";
    remember(key, answer);
  }
  return answer === "" ? undefined : answer;
}

/** Whether a POSIX shell is there to drop the core-dump limit before the child starts. */
const NO_CORE_DUMP = process.platform !== "win32" && existsSync("/bin/sh");

/** Starts `node` on `args` with `input` on its stdin, and waits for it. */
function spawnChild(
  args: readonly string[],
  input: string,
  timeout: number,
): SpawnSyncReturns<string> {
  // A crash the child exists to survive must not write a core file (gigabytes, seconds each, where
  // the system dumps cores): the shell drops the limit, then becomes the child.
  const [command, argv] = NO_CORE_DUMP
    ? ["/bin/sh", ["-c", 'ulimit -c 0 2>/dev/null; exec "$0" "$@"', process.execPath, ...args]]
    : [process.execPath, args];
  return spawnSync(command, argv, {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout,
    env: childEnvironment(),
  });
}

/** Parses `source` in a child process on {@link CHILD_STACK_MB}. */
function runChild(
  file: string,
  source: string,
  options: ParserOptions,
  timeout: number,
): SpawnSyncReturns<string> {
  oxcEntry ??= createRequire(import.meta.url).resolve("oxc-parser");
  return spawnChild(
    ["-e", CHILD_SCRIPT, oxcEntry, file, JSON.stringify(options), String(CHILD_STACK_MB)],
    source,
    timeout,
  );
}

/** Whether the child died of a crash: a signal, or a status Windows gives a crashed process. */
const crashedChild = (child: SpawnSyncReturns<string>): boolean =>
  child.signal !== null || (child.status ?? 0) >= WINDOWS_CRASH;

/**
 * Whether the child's small stack is honoured here. Windows may not honour it: a file could then
 * pass the child and still crash in-process. A one-time check per process parses a nest that is
 * known to crash on that stack; where it survives, the stack is not small.
 */
function smallStackHonoured(): boolean {
  if (process.platform !== "win32") return true;
  honoured ??= (() => {
    const nest = `${"[".repeat(CANARY_DEPTH)}${"]".repeat(CANARY_DEPTH)}`;
    const child = runChild("canary.ts", `export default ${nest};\n`, {}, childTimeout(nest));
    // A child that does not run at all is judged by the file's own child, which then reports it.
    return child.status !== 0;
  })();
  return honoured;
}

/** What a file is refused with when its child outlasts `timeout` ms. */
const timedOutMessage = (timeout: number): string =>
  `timed out after ${String(timeout / 1000)} s parsing in a separate process`;

/**
 * Tries the parse in a child process on a small stack. `undefined` when it parsed there, so the
 * parse in-process is safe; else why it may not be done.
 */
function childProblem(file: string, source: string, options: ParserOptions): string | undefined {
  const timeout = childTimeout(source);
  const child = runChild(file, source, options, timeout);
  if (child.status === 0) return undefined;
  if (child.error !== undefined && "code" in child.error && child.error.code === "ETIMEDOUT") {
    return timedOutMessage(timeout);
  }
  if (child.error !== undefined) {
    const code = "code" in child.error ? String(child.error.code) : child.error.name;
    return `could not be parsed in a separate process (${code})`;
  }
  if (crashedChild(child)) {
    return `nested too deep to parse safely: the parser crashed on it (${child.signal ?? `exit code ${String(child.status)}`})`;
  }
  const reason = child.stderr.trim().split("\n").at(-1) ?? "";
  return `could not be parsed in a separate process (exit code ${String(child.status)}${reason === "" ? "" : `: ${reason}`})`;
}

/**
 * What the batch child's worker does with each file it is sent: the parse {@link CHILD_SCRIPT}'s
 * worker does, then a message back.
 */
const BATCH_WORKER = `
const { parentPort, workerData: { oxc } } = require("node:worker_threads");
const { parseSync, rawTransferSupported } = require(oxc);
parentPort.on("message", ({ file, source, options }) => {
  let raw = process.env.TYPEDINTL_NO_RAW_TRANSFER !== "1" && rawTransferSupported();
  if (raw) { try { parseSync(file, source, { ...options, experimentalRawTransfer: true, experimentalLazy: true }); } catch { raw = false; } }
  if (!raw) parseSync(file, source, options).errors.length;
  parentPort.postMessage(0);
});
`;

/**
 * The batch child's script: read the files from stdin (`[{ file, source, options, timeout }]`), and
 * parse them one after the other in one worker thread whose stack is `argv[3]` MB. Each file's
 * answer is written the moment it is known, on its own line: `K n` for a parse that returned, `T n`
 * for one that outlasted its `timeout`, `E n` for one that threw. Only `K` goes on to the next file;
 * a crash ends the child with a signal, after the answers before it.
 */
const BATCH_SCRIPT = `
const { Worker } = require("node:worker_threads");
const fs = require("node:fs");
const [, oxc, stackMb] = process.argv;
const files = JSON.parse(fs.readFileSync(0, "utf8"));
const worker = new Worker(${JSON.stringify(BATCH_WORKER)}, { eval: true, workerData: { oxc }, resourceLimits: { stackSizeMb: Number(stackMb) } });
let at = 0;
let timer;
const end = (answer, status) => { fs.writeSync(1, answer + " " + at + "\\n"); process.exit(status); };
const next = () => {
  if (at === files.length) process.exit(0);
  const { file, source, options, timeout } = files[at];
  timer = setTimeout(() => end("T", 3), timeout);
  worker.postMessage({ file, source, options });
};
worker.on("message", () => { clearTimeout(timer); fs.writeSync(1, "K " + at + "\\n"); at++; next(); });
worker.once("error", () => end("E", 2));
worker.once("exit", () => end("E", 2));
next();
`;

/** The most source, in characters, one batch child is given at once (past one file). */
const MAX_BATCH_CHARS = 16_000_000;

/** A file the gate is not sure of, waiting for its child's answer. */
interface Pending {
  readonly key: string;
  readonly file: string;
  readonly source: string;
  readonly options: ParserOptions;
  readonly timeout: number;
}

/**
 * One batch child over `files`: the answers it gave, in order, up to the first file it did not
 * finish (`""` for a parse that returned), and whether it ended on one that outlasted its time
 * limit. A file it did not finish, by a crash or an error, gets no answer here.
 */
function runBatch(files: readonly Pending[]): { answers: string[]; timedOut: boolean } {
  oxcEntry ??= createRequire(import.meta.url).resolve("oxc-parser");
  const input = JSON.stringify(
    files.map(({ file, source, options, timeout }) => ({ file, source, options, timeout })),
  );
  // Each file's own limit ends the child at that file; this only stops a child that hangs besides.
  const limit = files.reduce((sum, { timeout }) => sum + timeout, 10_000);
  const child = spawnChild(["-e", BATCH_SCRIPT, oxcEntry, String(CHILD_STACK_MB)], input, limit);
  const answers: string[] = [];
  for (const line of (child.stdout ?? "").split("\n")) {
    const [kind, index] = line.split(" ");
    const file = files[answers.length];
    if (file === undefined || index !== String(answers.length)) break;
    if (kind === "K") answers.push("");
    else if (kind === "T")
      return { answers: [...answers, timedOutMessage(file.timeout)], timedOut: true };
    else break;
  }
  return { answers, timedOut: false };
}

/**
 * Settles `files` (what {@link childProblem} does for each, in few children): they go in batches to
 * a child that parses them one after the other. The file a batch ends on, by a crash or an error, is
 * tried alone, so its answer is the one it has without a batch, whatever ran before it; the files
 * after it go on in a new child.
 */
function settle(files: readonly Pending[]): void {
  let from = 0;
  while (from < files.length) {
    let to = from + 1;
    let chars = files[from]?.source.length ?? 0;
    while (to < files.length && chars + (files[to]?.source.length ?? 0) <= MAX_BATCH_CHARS) {
      chars += files[to]?.source.length ?? 0;
      to++;
    }
    const batch = files.slice(from, to);
    const { answers, timedOut } = runBatch(batch);
    const stuck = batch[answers.length];
    if (stuck !== undefined && !timedOut) {
      answers.push(childProblem(stuck.file, stuck.source, stuck.options) ?? "");
    }
    for (const [index, answer] of answers.entries()) {
      const done = batch[index];
      if (done !== undefined) remember(done.key, answer);
    }
    from += answers.length;
  }
}

/** Whether the parser reads JSX in `file` (see {@link parseCatalogModule}). */
const readsJsx = (file: string, options: ParserOptions): boolean =>
  options.lang === undefined ? !NO_JSX_RE.test(file) : options.lang === "jsx";

/**
 * Has the child answers ready for `modules`, so that parsing each of them with
 * {@link parseCatalogModule} starts no process: the ones the gate is not sure of are tried in as few
 * children as there is room for (see the module comment), not one child each. A reader that is
 * about to parse many catalogs calls it once with all of them; a module it leaves out is tried by
 * itself when it is parsed.
 *
 * @param modules - The modules about to be parsed: their file names and sources.
 * @param smallStack - Whether the child's small stack is honoured (see {@link smallStackHonoured}).
 * @param timeoutOf - How long, in ms, the child may take on a source (see {@link childTimeout}).
 */
export function prepareCatalogModules(
  modules: Iterable<{ readonly file: string; readonly source: string }>,
  smallStack: () => boolean = smallStackHonoured,
  timeoutOf: (source: string) => number = childTimeout,
): void {
  const pending = new Map<string, Pending>();
  for (const { file, source } of modules) {
    const options = dialectOptions(file) ?? {};
    if (isSureToParse(source, readsJsx(file, options))) continue;
    const key = answerKey(file, source, options);
    if (childAnswers.has(key) || pending.has(key)) continue;
    pending.set(key, { key, file, source, options, timeout: timeoutOf(source) });
  }
  // Where the child's stack is not small it proves nothing, and no child is started.
  if (pending.size === 0 || !smallStack()) return;
  const files = [...pending.values()];
  const [only] = files;
  if (files.length === 1 && only !== undefined) {
    cachedChildProblem(only.file, only.source, only.options);
  } else settle(files);
}

/**
 * Parse a catalog module behind the gate: in-process when the gate is sure that cannot crash, else
 * in a child process.
 *
 * @param file - The file name (picks the dialect, and whether JSX is read).
 * @param source - The module's source.
 * @param parse - The in-process parse, when it is not a plain `parseSync` of the dialect.
 * @param smallStack - Whether the child's small stack is honoured (see {@link smallStackHonoured}).
 * @returns The program and the parse errors; a crash or a tree nested too deep is an error with
 *   no position.
 */
export function parseCatalogModule(
  file: string,
  source: string,
  parse: () => ParseResult = () => parseSync(file, source, dialectOptions(file)),
  smallStack: () => boolean = smallStackHonoured,
): GatedParse {
  const options = dialectOptions(file) ?? {};
  const jsx = readsJsx(file, options);
  if (isSureToParse(source, jsx)) return inProcess(parse);
  if (!smallStack()) {
    // The child's parse proves nothing here, so the nesting that is certain is all the gate has.
    return isSureToParse(source, jsx, true) ? inProcess(parse) : failed(UNPROVEN);
  }
  const problem = cachedChildProblem(file, source, options);
  return problem === undefined ? inProcess(parse) : failed(problem);
}
