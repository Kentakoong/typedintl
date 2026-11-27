import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { isArr, isObj } from "@typedintl/shared";
import {
  parseSync,
  visitorKeys,
  type Argument,
  type CallExpression,
  type Comment,
  type Expression,
  type JSXAttribute,
  type JSXElementName,
  type Node,
} from "oxc-parser";

export type KeyRefKind = "key" | "list" | "map" | "match" | "scope";

export interface ExtractedKeyRef {
  readonly kind: KeyRefKind;
  readonly key: string;
  readonly matchValue?: string | undefined;
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

export interface HardcodedTextFinding {
  readonly text: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

export interface FileScanResult {
  readonly file: string;
  readonly references: readonly ExtractedKeyRef[];
  readonly dynamicPrefixes: readonly string[];
  readonly hardcodedTexts: readonly HardcodedTextFinding[];
}

export interface ScanOptions {
  readonly allowedStrings?: readonly string[] | undefined;
  readonly ignoreComponents?: readonly string[] | undefined;
}

const ALLOWED_VISIBLE_PROPS = new Set([
  "title",
  "placeholder",
  "alt",
  "label",
  "aria-label",
  "tooltip",
  "helperText",
  "errorMessage",
]);

const DEFAULT_IGNORE_COMPONENTS = new Set(["Code", "Pre", "Icon", "Svg"]);
const TRANSLATION_HOOKS = new Set(["useTranslations", "getTranslations"]);
const WORKER_THRESHOLD = 16;

const TEST_FILE_RE = /\.(test|spec)\.[^/]+$/iu;
const TESTS_DIR_RE = /(^|\/)__tests__(\/|$)/iu;
const MULTI_WS_RE = /\s+/gu;
const LETTER_RE = /\p{L}/u;
const URL_OR_PATH_RE =
  /^(?:(?:https?:\/\/|mailto:|tel:|\/\/)\S+|[./]{1,2}[a-z0-9._~:/?#[\]@!$&'()*+,;=-]+)$/iu;
const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/iu;
const CSS_UNIT_RE =
  /^-?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|vmin|vmax|ch|ex|pt|pc|cm|mm|in|deg|rad|turn|ms|s|fr|%)$/iu;
const CSS_FN_RE = /^(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|var|calc|clamp|min|max|minmax)\(/iu;
const MIME_TYPE_RE = /^[a-z]+\/[a-z0-9.+-]+$/iu;
const HAS_WS_RE = /\s/u;
const SNAKE_CASE_RE = /^[a-zA-Z0-9]+(?:_[a-zA-Z0-9]+)+$/u;
const KEBAB_CASE_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u;
const CAMEL_CASE_RE = /^[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*$/u;
const DOTTED_IDENT_RE = /^[a-zA-Z_$][\w$-]*(?:\.[a-zA-Z_$][\w$-]*)+$/u;
const IGNORE_COMMENT_RE = /\btypedintl-ignore-next-line\b/u;
const LEADING_WS_RE = /^\s*/u;

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.codePointAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLineCol(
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
  const idx = Math.max(0, hi);
  return { line: idx + 1, column: offset - (starts[idx] ?? 0) + 1 };
}

function isTestFile(file: string): boolean {
  const norm = file.replaceAll("\\", "/");
  return TEST_FILE_RE.test(norm) || TESTS_DIR_RE.test(norm);
}

/** Check whether a static UI string contains reportable human-facing text. */
export function isReportableStaticWording(
  raw: string,
  allowedSet: ReadonlySet<string>,
): string | undefined {
  const text = raw.replaceAll(MULTI_WS_RE, " ").trim();
  if (text.length === 0) return undefined;
  if (allowedSet.has(text)) return undefined;
  if (!LETTER_RE.test(text)) return undefined;
  if (URL_OR_PATH_RE.test(text)) return undefined;
  if (HEX_COLOR_RE.test(text)) return undefined;
  if (CSS_UNIT_RE.test(text)) return undefined;
  if (CSS_FN_RE.test(text)) return undefined;
  if (MIME_TYPE_RE.test(text)) return undefined;
  if (!HAS_WS_RE.test(text)) {
    if (SNAKE_CASE_RE.test(text)) return undefined;
    if (KEBAB_CASE_RE.test(text)) return undefined;
    if (CAMEL_CASE_RE.test(text)) return undefined;
    if (DOTTED_IDENT_RE.test(text)) return undefined;
  }
  return text;
}

function unwrapExpr(expr: Expression): Expression {
  let curr = expr;
  while (
    curr.type === "ParenthesizedExpression" ||
    curr.type === "TSAsExpression" ||
    curr.type === "TSSatisfiesExpression" ||
    curr.type === "TSTypeAssertion" ||
    curr.type === "TSNonNullExpression"
  ) {
    curr = curr.expression;
  }
  return curr;
}

function getJSXElementBaseName(name: JSXElementName): string {
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXNamespacedName") return `${name.namespace.name}:${name.name.name}`;
  return name.property.name;
}

function getJSXAttrName(attr: JSXAttribute): string {
  if (attr.name.type === "JSXIdentifier") return attr.name.name;
  return `${attr.name.namespace.name}:${attr.name.name.name}`;
}

function extractSelectorPath(
  arg: Argument,
): { staticPath?: string; dynamicPrefix?: string } | undefined {
  if (arg.type !== "ArrowFunctionExpression" && arg.type !== "FunctionExpression") {
    return undefined;
  }
  const param = arg.params[0];
  if (param?.type !== "Identifier") return undefined;
  const rootName = param.name;

  let bodyExpr: Expression | undefined;
  if (arg.type === "ArrowFunctionExpression" && arg.expression) {
    const arrowBody = arg.body;
    if (arrowBody.type === "BlockStatement") {
      const firstStmt = arrowBody.body[0];
      if (firstStmt?.type === "ExpressionStatement") {
        bodyExpr = firstStmt.expression;
      }
    } else {
      bodyExpr = arrowBody;
    }
  } else if (arg.body?.type === "BlockStatement") {
    for (const stmt of arg.body.body) {
      if (stmt.type === "ReturnStatement" && stmt.argument) {
        bodyExpr = stmt.argument;
        break;
      }
    }
  }
  if (!bodyExpr) return undefined;

  const segments: string[] = [];
  let hasDynamicSegment = false;
  let curr: Expression = unwrapExpr(bodyExpr);

  while (curr.type === "MemberExpression") {
    if (curr.computed) {
      const prop = unwrapExpr(curr.property);
      if (prop.type === "Literal" && typeof prop.value === "string") {
        segments.unshift(prop.value);
      } else if (prop.type === "Literal" && typeof prop.value === "number") {
        segments.unshift(String(prop.value));
      } else {
        // Dynamic index like $[code] -> keep segments before it as dynamic prefix
        segments.length = 0;
        hasDynamicSegment = true;
      }
    } else if (curr.property.type === "Identifier") {
      segments.unshift(curr.property.name);
    } else {
      return undefined;
    }
    curr = unwrapExpr(curr.object);
  }

  if (curr.type !== "Identifier" || curr.name !== rootName) return undefined;
  if (segments.length === 0) return undefined;
  const joined = segments.join(".");
  return hasDynamicSegment ? { dynamicPrefix: `${joined}.` } : { staticPath: joined };
}

function extractKeyArg(
  arg: Argument | undefined,
): { staticKey?: string; dynamicPrefix?: string } | undefined {
  if (!arg || arg.type === "SpreadElement") return undefined;
  const expr = unwrapExpr(arg);
  if (expr.type === "Literal" && typeof expr.value === "string") {
    return { staticKey: expr.value };
  }
  if (expr.type === "TemplateLiteral") {
    if (expr.expressions.length === 0) {
      return { staticKey: expr.quasis.map((q) => q.value.cooked ?? q.value.raw).join("") };
    }
    const lead = expr.quasis[0]?.value.cooked ?? expr.quasis[0]?.value.raw ?? "";
    if (lead.length > 0) return { dynamicPrefix: lead };
    return undefined;
  }
  if (expr.type === "BinaryExpression" && expr.operator === "+") {
    const left = unwrapExpr(expr.left);
    if (left.type === "Literal" && typeof left.value === "string" && left.value.length > 0) {
      return { dynamicPrefix: left.value };
    }
    return undefined;
  }
  if (expr.type === "ArrowFunctionExpression" || expr.type === "FunctionExpression") {
    const sel = extractSelectorPath(expr);
    if (sel?.staticPath !== undefined && sel.staticPath.length > 0) {
      return { staticKey: sel.staticPath };
    }
    if (sel?.dynamicPrefix !== undefined && sel.dynamicPrefix.length > 0) {
      return { dynamicPrefix: sel.dynamicPrefix };
    }
  }
  return undefined;
}

function extractStaticLiterals(
  expr: Expression,
  out: Array<{ text: string; start: number }>,
): void {
  const node = unwrapExpr(expr);
  if (node.type === "Literal" && typeof node.value === "string") {
    out.push({ text: node.value, start: node.start });
    return;
  }
  if (node.type === "TemplateLiteral") {
    if (node.expressions.length === 0) {
      out.push({
        text: node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(""),
        start: node.start,
      });
    } else {
      for (const q of node.quasis) {
        const text = q.value.cooked ?? q.value.raw;
        if (text.length > 0) out.push({ text, start: q.start });
      }
    }
    return;
  }
  if (node.type === "ConditionalExpression") {
    extractStaticLiterals(node.consequent, out);
    extractStaticLiterals(node.alternate, out);
    return;
  }
  if (node.type === "LogicalExpression") {
    if (node.operator === "||" || node.operator === "??") {
      extractStaticLiterals(node.left, out);
    }
    extractStaticLiterals(node.right, out);
  }
}

function collectIgnoreLines(comments: readonly Comment[], starts: readonly number[]): Set<number> {
  const ignored = new Set<number>();
  for (const c of comments) {
    if (IGNORE_COMMENT_RE.test(c.value)) {
      const endLoc = offsetToLineCol(starts, c.end);
      ignored.add(endLoc.line + 1);
    }
  }
  return ignored;
}

function getScopeBindingFromInit(
  initExpr: Expression,
  scopes: readonly Map<string, string>[],
): string | undefined {
  let expr = unwrapExpr(initExpr);
  if (expr.type === "AwaitExpression") {
    expr = unwrapExpr(expr.argument);
  }
  if (expr.type !== "CallExpression") return undefined;
  const callee = unwrapExpr(expr.callee);

  if (callee.type === "Identifier" && TRANSLATION_HOOKS.has(callee.name)) {
    const arg0 = expr.arguments[0];
    if (!arg0) return "";
    const extracted = extractKeyArg(arg0);
    return extracted?.staticKey ?? "";
  }

  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "scope"
  ) {
    const basePrefix = resolveCalleePrefix(callee.object, scopes);
    if (basePrefix === undefined) return undefined;
    const arg0 = expr.arguments[0];
    const extracted = extractKeyArg(arg0);
    if (extracted?.staticKey === undefined || extracted.staticKey.length === 0) return undefined;
    return basePrefix.length > 0 ? `${basePrefix}.${extracted.staticKey}` : extracted.staticKey;
  }

  return undefined;
}

function resolveCalleePrefix(
  expr: Expression,
  scopes: readonly Map<string, string>[],
): string | undefined {
  const node = unwrapExpr(expr);
  if (node.type === "Identifier") {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const found = scopes[i]?.get(node.name);
      if (found !== undefined) return found;
    }
    return node.name === "t" ? "" : undefined;
  }
  if (node.type === "CallExpression") {
    const callee = unwrapExpr(node.callee);
    if (
      callee.type === "MemberExpression" &&
      !callee.computed &&
      callee.property.type === "Identifier" &&
      callee.property.name === "scope"
    ) {
      const parentPrefix = resolveCalleePrefix(callee.object, scopes);
      if (parentPrefix === undefined) return undefined;
      const arg0 = extractKeyArg(node.arguments[0]);
      if (arg0?.staticKey === undefined || arg0.staticKey.length === 0) return undefined;
      return parentPrefix.length > 0 ? `${parentPrefix}.${arg0.staticKey}` : arg0.staticKey;
    }
  }
  return undefined;
}

function isAstNode(val: unknown): val is Node {
  return isObj(val) && typeof val["type"] === "string";
}

/** Scan a single source file in one AST pass using `oxc-parser`. */
export function scanSourceFile(
  file: string,
  sourceText: string,
  options: ScanOptions = {},
): FileScanResult {
  const starts = buildLineStarts(sourceText);
  const parsed = parseSync(file, sourceText);
  const ignoreLines = collectIgnoreLines(parsed.comments, starts);
  const skipUiSinks = isTestFile(file);

  const allowedSet = new Set(options.allowedStrings ?? []);
  const ignoreComponents = new Set(
    options.ignoreComponents ?? Array.from(DEFAULT_IGNORE_COMPONENTS),
  );

  const references: ExtractedKeyRef[] = [];
  const dynamicPrefixes = new Set<string>();
  const hardcodedTexts: HardcodedTextFinding[] = [];
  const scopes: Map<string, string>[] = [new Map<string, string>()];

  const pushHardcoded = (raw: string, offset: number): void => {
    const text = isReportableStaticWording(raw, allowedSet);
    if (text === undefined || text.length === 0) return;
    const loc = offsetToLineCol(starts, offset);
    if (ignoreLines.has(loc.line)) return;
    hardcodedTexts.push({ text, file, line: loc.line, column: loc.column });
  };

  const recordKeyCall = (node: CallExpression): void => {
    const callee = unwrapExpr(node.callee);
    const arg0 = node.arguments[0];

    // msg(...)
    if (callee.type === "Identifier" && callee.name === "msg") {
      const extracted = extractKeyArg(arg0);
      if (extracted?.staticKey !== undefined && extracted.staticKey.length > 0) {
        const loc = offsetToLineCol(starts, (arg0 ?? node).start);
        references.push({
          kind: "key",
          key: extracted.staticKey,
          file,
          line: loc.line,
          column: loc.column,
        });
      } else if (extracted?.dynamicPrefix !== undefined && extracted.dynamicPrefix.length > 0) {
        dynamicPrefixes.add(extracted.dynamicPrefix);
      }
      return;
    }

    // t(...) or scopedT(...) or t.scope("a")(...)
    const directPrefix = resolveCalleePrefix(callee, scopes);
    if (directPrefix !== undefined) {
      // Avoid double-recording t(msg(...))
      if (arg0 && arg0.type !== "SpreadElement") {
        const u = unwrapExpr(arg0);
        if (u.type === "CallExpression") {
          const innerCallee = unwrapExpr(u.callee);
          if (innerCallee.type === "Identifier" && innerCallee.name === "msg") {
            return;
          }
        }
      }
      const extracted = extractKeyArg(arg0);
      if (extracted?.staticKey !== undefined && extracted.staticKey.length > 0) {
        const fullKey =
          directPrefix.length > 0 ? `${directPrefix}.${extracted.staticKey}` : extracted.staticKey;
        const loc = offsetToLineCol(starts, (arg0 ?? node).start);
        references.push({ kind: "key", key: fullKey, file, line: loc.line, column: loc.column });
      } else if (extracted?.dynamicPrefix !== undefined && extracted.dynamicPrefix.length > 0) {
        const fullPrefix =
          directPrefix.length > 0
            ? `${directPrefix}.${extracted.dynamicPrefix}`
            : extracted.dynamicPrefix;
        dynamicPrefixes.add(fullPrefix);
      }
      return;
    }

    // t.list / t.map / t.match / t.scope
    if (
      callee.type === "MemberExpression" &&
      !callee.computed &&
      callee.property.type === "Identifier"
    ) {
      const method = callee.property.name;
      if (method !== "list" && method !== "map" && method !== "match" && method !== "scope") {
        return;
      }
      const basePrefix = resolveCalleePrefix(callee.object, scopes);
      if (basePrefix === undefined) return;
      const extracted = extractKeyArg(arg0);
      if (extracted?.dynamicPrefix !== undefined && extracted.dynamicPrefix.length > 0) {
        const fullPrefix =
          basePrefix.length > 0
            ? `${basePrefix}.${extracted.dynamicPrefix}`
            : extracted.dynamicPrefix;
        dynamicPrefixes.add(fullPrefix);
        return;
      }
      if (extracted?.staticKey === undefined || extracted.staticKey.length === 0) return;
      const fullKey =
        basePrefix.length > 0 ? `${basePrefix}.${extracted.staticKey}` : extracted.staticKey;
      const loc = offsetToLineCol(starts, (arg0 ?? node).start);

      if (method === "match") {
        const arg1 = node.arguments[1];
        const unwrappedArg1 = arg1 && arg1.type !== "SpreadElement" ? unwrapExpr(arg1) : undefined;
        const matchLiteral =
          unwrappedArg1?.type === "Literal" && typeof unwrappedArg1.value === "string"
            ? unwrappedArg1.value
            : undefined;
        references.push({
          kind: "match",
          key: fullKey,
          ...(matchLiteral === undefined ? {} : { matchValue: matchLiteral }),
          file,
          line: loc.line,
          column: loc.column,
        });
      } else {
        references.push({
          kind: method,
          key: fullKey,
          file,
          line: loc.line,
          column: loc.column,
        });
      }
    }
  };

  let ignoredComponentDepth = 0;

  const visit = (node: Node | null | undefined, parentType?: string): void => {
    if (!node || typeof node !== "object") return;

    const isBlockScope =
      node.type === "BlockStatement" ||
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression";

    if (isBlockScope) scopes.push(new Map());

    let enteredIgnoredComponent = false;
    if (node.type === "JSXElement") {
      const name = getJSXElementBaseName(node.openingElement.name);
      if (ignoreComponents.has(name)) {
        ignoredComponentDepth++;
        enteredIgnoredComponent = true;
      }
    }

    if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && node.init) {
      const boundPrefix = getScopeBindingFromInit(node.init, scopes);
      if (boundPrefix !== undefined) {
        scopes.at(-1)?.set(node.id.name, boundPrefix);
      }
    } else if (node.type === "CallExpression") {
      recordKeyCall(node);
    } else if (!skipUiSinks && ignoredComponentDepth === 0) {
      if (node.type === "JSXText") {
        const leadingWs = LEADING_WS_RE.exec(node.value)?.[0].length ?? 0;
        pushHardcoded(node.value, node.start + leadingWs);
      } else if (
        node.type === "JSXExpressionContainer" &&
        (parentType === "JSXElement" || parentType === "JSXFragment")
      ) {
        if (node.expression.type !== "JSXEmptyExpression") {
          const literals: Array<{ text: string; start: number }> = [];
          extractStaticLiterals(node.expression, literals);
          for (const lit of literals) {
            pushHardcoded(lit.text, lit.start);
          }
        }
      } else if (node.type === "JSXAttribute") {
        const propName = getJSXAttrName(node);
        if (ALLOWED_VISIBLE_PROPS.has(propName) && node.value) {
          if (node.value.type === "Literal" && typeof node.value.value === "string") {
            pushHardcoded(node.value.value, node.value.start);
          } else if (
            node.value.type === "JSXExpressionContainer" &&
            node.value.expression.type !== "JSXEmptyExpression"
          ) {
            const literals: Array<{ text: string; start: number }> = [];
            extractStaticLiterals(node.value.expression, literals);
            for (const lit of literals) {
              pushHardcoded(lit.text, lit.start);
            }
          }
        }
      }
    }

    const keys = visitorKeys[node.type];
    if (keys) {
      const props = new Map<string, unknown>(Object.entries(node));
      for (const key of keys) {
        const child = props.get(key);
        if (child == null) continue;
        if (isArr(child)) {
          for (const item of child) {
            if (isAstNode(item)) visit(item, node.type);
          }
        } else if (isAstNode(child)) {
          visit(child, node.type);
        }
      }
    }

    if (enteredIgnoredComponent) ignoredComponentDepth--;
    if (isBlockScope) scopes.pop();
  };

  visit(parsed.program);

  return {
    file,
    references,
    dynamicPrefixes: Array.from(dynamicPrefixes),
    hardcodedTexts,
  };
}

export interface ScanBatchOptions extends ScanOptions {
  readonly useWorkers?: boolean | undefined;
  readonly maxWorkers?: number | undefined;
}

const WORKER_BOOTSTRAP = `
import { parentPort, workerData } from "node:worker_threads";
const mod = await import(workerData.moduleUrl);
parentPort.on("message", (task) => {
  try {
    const result = mod.scanSourceFile(task.file, task.content, workerData.options);
    parentPort.postMessage({ id: task.id, result });
  } catch (err) {
    parentPort.postMessage({ id: task.id, error: err instanceof Error ? err.message : String(err) });
  }
});
`;

async function runWorkerPool(
  items: ReadonlyArray<{ readonly file: string; readonly content: string }>,
  options: ScanOptions,
  workerCount: number,
): Promise<FileScanResult[]> {
  const moduleUrl = import.meta.url.endsWith(".ts")
    ? import.meta.url
    : new URL("./index.js", import.meta.url).href;

  const poolSize = Math.min(workerCount, items.length);
  const results = Array.from<FileScanResult>({ length: items.length });
  const workers: Worker[] = [];
  const state = { nextIdx: 0, completed: 0, settled: false };
  const dispatchNext = (worker: Worker): void => {
    if (state.settled) return;
    const idx = state.nextIdx++;
    if (idx >= items.length) return;
    const item = items[idx];
    if (!item) return;
    worker.postMessage({ id: idx, file: item.file, content: item.content }, []);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (err: unknown): void => {
        if (state.settled) return;
        state.settled = true;
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const attachWorker = (worker: Worker): void => {
        worker.on("message", (msg: { id: number; result?: FileScanResult; error?: string }) => {
          if (msg.error !== undefined) {
            fail(new Error(msg.error));
            return;
          }
          if (msg.result) {
            results[msg.id] = msg.result;
          }
          state.completed++;
          if (state.completed === items.length) {
            state.settled = true;
            resolve();
          } else {
            dispatchNext(worker);
          }
        });
        worker.on("error", fail);
        dispatchNext(worker);
      };

      for (let i = 0; i < poolSize; i++) {
        const worker = new Worker(WORKER_BOOTSTRAP, {
          eval: true,
          workerData: { moduleUrl, options },
        });
        workers.push(worker);
        attachWorker(worker);
      }
    });
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }

  return results;
}

/** Scan multiple files using either direct fast path or a `worker_threads` pool. */
export async function scanSourceFiles(
  items: ReadonlyArray<{ readonly file: string; readonly content: string }>,
  options: ScanBatchOptions = {},
): Promise<FileScanResult[]> {
  if (items.length === 0) return [];
  const shouldUseWorkers =
    options.useWorkers === true &&
    items.length >= WORKER_THRESHOLD &&
    (options.maxWorkers ?? 2) > 1;

  if (shouldUseWorkers) {
    const count = Math.max(2, Math.min(options.maxWorkers ?? availableParallelism(), items.length));
    try {
      return await runWorkerPool(items, options, count);
    } catch {
      // Fall back to direct fast path if worker thread bootstrap is unavailable
    }
  }

  return items.map((item) => scanSourceFile(item.file, item.content, options));
}
