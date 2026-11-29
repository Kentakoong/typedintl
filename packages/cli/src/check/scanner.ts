import { isArr, isObj } from "@typedintl/shared";
import {
  visitorKeys,
  type Argument,
  type ArrowFunctionExpression,
  type CallExpression,
  type Comment,
  type Expression,
  type Function as FunctionNode,
  type JSXAttribute,
  type JSXElementName,
  type JSXOpeningElement,
  type Node,
  type ObjectExpression,
  type TemplateElement,
} from "oxc-parser";
import { buildLineStarts, offsetToLineCol } from "../catalog/json-source-map.js";
import { parseModule } from "../catalog/parse-module.js";

/** How a key was referenced: `t()`, `t.list()`, `t.map()`, `t.match()` or a scope. */
export type KeyRefKind = "key" | "list" | "map" | "match" | "scope";

/** A statically resolved translation key reference. */
export interface ExtractedKeyRef {
  /** Call form that referenced the key. */
  readonly kind: KeyRefKind;
  /** Full dotted key, including any scope prefix. */
  readonly key: string;
  /** Literal value passed to `t.match()`, when static. */
  readonly matchValue?: string | undefined;
  /**
   * Param names passed to `t("key", { … })` / `<T id="key" params={{ … }} />`, when statically
   * known: `[]` without params, the keys of a plain object literal, absent for spreads, computed
   * keys or non-literal params.
   */
  readonly params?: readonly string[] | undefined;
  /** File containing the reference. */
  readonly file: string;
  /** 1-based line of the reference. */
  readonly line: number;
  /** 1-based column of the reference. */
  readonly column: number;
}

/** User-visible text written inline in JSX instead of through `t()`. */
export interface HardcodedTextFinding {
  /** The literal text. */
  readonly text: string;
  /** File containing the text. */
  readonly file: string;
  /** 1-based line of the text. */
  readonly line: number;
  /** 1-based column of the text. */
  readonly column: number;
}

/** Everything found in one source file. */
export interface FileScanResult {
  /** The scanned file. */
  readonly file: string;
  /** Static key references. */
  readonly references: readonly ExtractedKeyRef[];
  /** Prefixes of dynamic keys (template literals), treated as using every key below them. */
  readonly dynamicPrefixes: readonly string[];
  /** Inline UI text that should probably be translated. */
  readonly hardcodedTexts: readonly HardcodedTextFinding[];
}

/** Options for the source scanner. */
export interface ScanOptions {
  /** Strings never reported as hardcoded text. */
  readonly allowedStrings?: readonly string[] | undefined;
  /** JSX components whose children are never reported. @default ["Code", "Pre", "Icon", "Svg"] */
  readonly ignoreComponents?: readonly string[] | undefined;
  /**
   * Extra translation functions, as identifiers (`"translate"`) or member paths
   * (`"i18n.translate"`), called like `t`. `t`, `<expr>.t` and hook-bound names are always
   * recognised.
   */
  readonly translationFunctions?: readonly string[] | undefined;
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

function selectorBodyExpr(fn: ArrowFunctionExpression | FunctionNode): Expression | undefined {
  if (fn.type === "ArrowFunctionExpression" && fn.expression) {
    const arrowBody = fn.body;
    if (arrowBody.type !== "BlockStatement") return arrowBody;
    const firstStmt = arrowBody.body[0];
    return firstStmt?.type === "ExpressionStatement" ? firstStmt.expression : undefined;
  }
  if (fn.body?.type !== "BlockStatement") return undefined;
  for (const stmt of fn.body.body) {
    if (stmt.type === "ReturnStatement" && stmt.argument) return stmt.argument;
  }
  return undefined;
}

function computedSegment(property: Expression): string | undefined {
  const prop = unwrapExpr(property);
  if (prop.type !== "Literal") return undefined;
  if (typeof prop.value === "string") return prop.value;
  return typeof prop.value === "number" ? String(prop.value) : undefined;
}

function walkSelectorMembers(
  bodyExpr: Expression,
): { segments: string[]; hasDynamicSegment: boolean; root: Expression } | undefined {
  const segments: string[] = [];
  let hasDynamicSegment = false;
  let curr: Expression = unwrapExpr(bodyExpr);

  while (curr.type === "MemberExpression") {
    if (curr.computed) {
      const segment = computedSegment(curr.property);
      if (segment === undefined) {
        // Dynamic index like $[code] -> keep segments before it as dynamic prefix
        segments.length = 0;
        hasDynamicSegment = true;
      } else {
        segments.unshift(segment);
      }
    } else if (curr.property.type === "Identifier") {
      segments.unshift(curr.property.name);
    } else {
      return undefined;
    }
    curr = unwrapExpr(curr.object);
  }
  return { segments, hasDynamicSegment, root: curr };
}

function extractSelectorPath(
  arg: Argument,
): { staticPath?: string; dynamicPrefix?: string } | undefined {
  if (arg.type !== "ArrowFunctionExpression" && arg.type !== "FunctionExpression") {
    return undefined;
  }
  const param = arg.params[0];
  if (param?.type !== "Identifier") return undefined;
  const bodyExpr = selectorBodyExpr(arg);
  if (!bodyExpr) return undefined;

  const walked = walkSelectorMembers(bodyExpr);
  if (!walked) return undefined;
  const { segments, hasDynamicSegment, root } = walked;
  if (root.type !== "Identifier" || root.name !== param.name) return undefined;
  if (segments.length === 0) return undefined;
  const joined = segments.join(".");
  return hasDynamicSegment ? { dynamicPrefix: `${joined}.` } : { staticPath: joined };
}

function quasiText(quasi: TemplateElement): string {
  return quasi.value.cooked ?? quasi.value.raw;
}

function extractTemplateKey(
  expr: Extract<Expression, { type: "TemplateLiteral" }>,
): { staticKey?: string; dynamicPrefix?: string } | undefined {
  if (expr.expressions.length === 0) return { staticKey: expr.quasis.map(quasiText).join("") };
  const first = expr.quasis[0];
  const lead = first ? quasiText(first) : "";
  return lead.length > 0 ? { dynamicPrefix: lead } : undefined;
}

function extractSelectorKey(
  expr: ArrowFunctionExpression | FunctionNode,
): { staticKey?: string; dynamicPrefix?: string } | undefined {
  const sel = extractSelectorPath(expr);
  if (sel?.staticPath !== undefined && sel.staticPath.length > 0) {
    return { staticKey: sel.staticPath };
  }
  if (sel?.dynamicPrefix !== undefined && sel.dynamicPrefix.length > 0) {
    return { dynamicPrefix: sel.dynamicPrefix };
  }
  return undefined;
}

function extractKeyArg(
  arg: Argument | undefined,
): { staticKey?: string; dynamicPrefix?: string } | undefined {
  if (!arg || arg.type === "SpreadElement") return undefined;
  const expr = unwrapExpr(arg);
  if (expr.type === "Literal" && typeof expr.value === "string") {
    return { staticKey: expr.value };
  }
  if (expr.type === "TemplateLiteral") return extractTemplateKey(expr);
  if (expr.type === "BinaryExpression" && expr.operator === "+") {
    const left = unwrapExpr(expr.left);
    const isLeadingText =
      left.type === "Literal" && typeof left.value === "string" && left.value.length > 0;
    return isLeadingText ? { dynamicPrefix: left.value } : undefined;
  }
  if (expr.type === "ArrowFunctionExpression" || expr.type === "FunctionExpression") {
    return extractSelectorKey(expr);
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
        text: node.quasis.map(quasiText).join(""),
        start: node.start,
      });
    } else {
      for (const quasi of node.quasis) {
        const text = quasiText(quasi);
        if (text.length > 0) out.push({ text, start: quasi.start });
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
  for (const comment of comments) {
    if (IGNORE_COMMENT_RE.test(comment.value)) {
      const endLoc = offsetToLineCol(starts, comment.end);
      ignored.add(endLoc.line + 1);
    }
  }
  return ignored;
}

/** Name bindings visible to call resolution: block scopes plus configured function names. */
interface Bindings {
  readonly scopes: readonly Map<string, string>[];
  readonly translationFunctions: ReadonlySet<string>;
}

function joinPrefix(prefix: string, key: string): string {
  return prefix.length > 0 ? `${prefix}.${key}` : key;
}

/** `x` of `x.scope(...)`, when `callee` is exactly that member access. */
function scopeMemberObject(callee: Expression): Expression | undefined {
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "scope"
  ) {
    return callee.object;
  }
  return undefined;
}

function resolveScopedPrefix(
  object: Expression,
  arg: Argument | undefined,
  bindings: Bindings,
): string | undefined {
  const basePrefix = resolveCalleePrefix(object, bindings);
  if (basePrefix === undefined) return undefined;
  const extracted = extractKeyArg(arg);
  if (extracted?.staticKey === undefined || extracted.staticKey.length === 0) return undefined;
  return joinPrefix(basePrefix, extracted.staticKey);
}

function getScopeBindingFromInit(initExpr: Expression, bindings: Bindings): string | undefined {
  let expr = unwrapExpr(initExpr);
  if (expr.type === "AwaitExpression") {
    expr = unwrapExpr(expr.argument);
  }
  // Aliases: `const translate = intl.t`, `const s = t`, `const s = t.scope("a")`.
  if (expr.type !== "CallExpression") return resolveCalleePrefix(expr, bindings);
  const callee = unwrapExpr(expr.callee);

  if (callee.type === "Identifier" && TRANSLATION_HOOKS.has(callee.name)) {
    const arg0 = expr.arguments[0];
    if (!arg0) return "";
    return extractKeyArg(arg0)?.staticKey ?? "";
  }

  const scopeObject = scopeMemberObject(callee);
  if (scopeObject === undefined) return undefined;
  return resolveScopedPrefix(scopeObject, expr.arguments[0], bindings);
}

/** `a.b.c` for an identifier / non-computed member chain, else `undefined`. */
function memberPath(expr: Expression): string | undefined {
  const node = unwrapExpr(expr);
  if (node.type === "Identifier") return node.name;
  if (node.type === "ThisExpression") return "this";
  if (node.type !== "MemberExpression" || node.computed) return undefined;
  const objectPath = memberPath(node.object);
  return objectPath === undefined ? undefined : `${objectPath}.${node.property.name}`;
}

/**
 * Key prefix when `expr` is a translation function: `t`, a bound name (hook result, alias, scope),
 * `<expr>.t`, a configured `translationFunctions` entry, or `<translator>.scope("a")`.
 */
function resolveCalleePrefix(expr: Expression, bindings: Bindings): string | undefined {
  const node = unwrapExpr(expr);
  if (node.type === "Identifier") {
    const { scopes } = bindings;
    for (let i = scopes.length - 1; i >= 0; i--) {
      const found = scopes[i]?.get(node.name);
      if (found !== undefined) return found;
    }
    return node.name === "t" || bindings.translationFunctions.has(node.name) ? "" : undefined;
  }
  if (node.type === "MemberExpression") {
    if (node.computed) return undefined;
    if (node.property.name === "t") return "";
    const path = memberPath(node);
    return path !== undefined && bindings.translationFunctions.has(path) ? "" : undefined;
  }
  if (node.type !== "CallExpression") return undefined;
  const scopeObject = scopeMemberObject(unwrapExpr(node.callee));
  if (scopeObject === undefined) return undefined;
  return resolveScopedPrefix(scopeObject, node.arguments[0], bindings);
}

function isAstNode(val: unknown): val is Node {
  return isObj(val) && typeof val["type"] === "string";
}

interface ScanState {
  readonly file: string;
  readonly starts: readonly number[];
  readonly ignoreLines: ReadonlySet<number>;
  readonly skipUiSinks: boolean;
  readonly allowedSet: ReadonlySet<string>;
  readonly ignoreComponents: ReadonlySet<string>;
  readonly references: ExtractedKeyRef[];
  readonly dynamicPrefixes: Set<string>;
  readonly hardcodedTexts: HardcodedTextFinding[];
  readonly scopes: Map<string, string>[];
  readonly translationFunctions: ReadonlySet<string>;
  ignoredComponentDepth: number;
}

interface KeyRefInput {
  readonly kind: KeyRefKind;
  readonly key: string;
  readonly offset: number;
  readonly matchValue?: string | undefined;
  readonly params?: readonly string[] | undefined;
}

function pushReference(state: ScanState, ref: KeyRefInput): void {
  const loc = offsetToLineCol(state.starts, ref.offset);
  state.references.push({
    kind: ref.kind,
    key: ref.key,
    ...(ref.matchValue === undefined ? {} : { matchValue: ref.matchValue }),
    ...(ref.params === undefined ? {} : { params: ref.params }),
    file: state.file,
    line: loc.line,
    column: loc.column,
  });
}

function pushHardcoded(state: ScanState, raw: string, offset: number): void {
  const text = isReportableStaticWording(raw, state.allowedSet);
  if (text === undefined || text.length === 0) return;
  const loc = offsetToLineCol(state.starts, offset);
  if (state.ignoreLines.has(loc.line)) return;
  state.hardcodedTexts.push({ text, file: state.file, line: loc.line, column: loc.column });
}

function pushStaticLiterals(state: ScanState, expr: Expression): void {
  const literals: Array<{ text: string; start: number }> = [];
  extractStaticLiterals(expr, literals);
  for (const lit of literals) pushHardcoded(state, lit.text, lit.start);
}

function isStaticKey(extracted: { staticKey?: string } | undefined): extracted is {
  staticKey: string;
} {
  return extracted?.staticKey !== undefined && extracted.staticKey.length > 0;
}

function recordDynamicPrefix(
  state: ScanState,
  prefix: string,
  extracted: { dynamicPrefix?: string } | undefined,
): void {
  if (extracted?.dynamicPrefix === undefined || extracted.dynamicPrefix.length === 0) return;
  state.dynamicPrefixes.add(joinPrefix(prefix, extracted.dynamicPrefix));
}

function isMsgCall(arg: Argument | undefined): boolean {
  if (!arg || arg.type === "SpreadElement") return false;
  const unwrapped = unwrapExpr(arg);
  if (unwrapped.type !== "CallExpression") return false;
  const innerCallee = unwrapExpr(unwrapped.callee);
  return innerCallee.type === "Identifier" && innerCallee.name === "msg";
}

function matchLiteralOf(arg: Argument | undefined): string | undefined {
  if (!arg || arg.type === "SpreadElement") return undefined;
  const unwrapped = unwrapExpr(arg);
  return unwrapped.type === "Literal" && typeof unwrapped.value === "string"
    ? unwrapped.value
    : undefined;
}

/** Keys of a plain object literal; `undefined` when a spread or computed key hides some. */
function objectLiteralKeys(expr: ObjectExpression): readonly string[] | undefined {
  const names: string[] = [];
  for (const prop of expr.properties) {
    if (prop.type !== "Property" || prop.computed) return undefined;
    const { key } = prop;
    if (key.type === "Identifier") names.push(key.name);
    else if (key.type === "Literal" && typeof key.value === "string") names.push(key.value);
    else return undefined;
  }
  return names;
}

/** Statically known param names of a params argument (`[]` when it is absent). */
function staticParamNames(arg: Argument | undefined): readonly string[] | undefined {
  if (!arg) return [];
  if (arg.type === "SpreadElement") return undefined;
  const expr = unwrapExpr(arg);
  return expr.type === "ObjectExpression" ? objectLiteralKeys(expr) : undefined;
}

/** `t(...)`, `scopedT(...)` or `t.scope("a")(...)`. */
function recordDirectCall(state: ScanState, node: CallExpression, directPrefix: string): void {
  const arg0 = node.arguments[0];
  // Avoid double-recording t(msg(...))
  if (isMsgCall(arg0)) return;
  const extracted = extractKeyArg(arg0);
  if (isStaticKey(extracted)) {
    const key = joinPrefix(directPrefix, extracted.staticKey);
    const params = node.arguments.length > 2 ? undefined : staticParamNames(node.arguments[1]);
    pushReference(state, { kind: "key", key, offset: (arg0 ?? node).start, params });
    return;
  }
  recordDynamicPrefix(state, directPrefix, extracted);
}

const MEMBER_KEY_METHODS = new Map<string, KeyRefKind>([
  ["list", "list"],
  ["map", "map"],
  ["match", "match"],
  ["scope", "scope"],
]);

/** `t.list(...)`, `t.map(...)`, `t.match(...)` and `t.scope(...)`. */
function recordMemberCall(
  state: ScanState,
  node: CallExpression,
  callee: Extract<Expression, { type: "MemberExpression" }>,
): void {
  if (callee.computed || callee.property.type !== "Identifier") return;
  const method = callee.property.name;
  const kind = MEMBER_KEY_METHODS.get(method);
  if (kind === undefined) return;
  const basePrefix = resolveCalleePrefix(callee.object, state);
  if (basePrefix === undefined) return;
  const arg0 = node.arguments[0];
  const extracted = extractKeyArg(arg0);
  if (extracted?.dynamicPrefix !== undefined && extracted.dynamicPrefix.length > 0) {
    recordDynamicPrefix(state, basePrefix, extracted);
    return;
  }
  if (!isStaticKey(extracted)) return;
  const key = joinPrefix(basePrefix, extracted.staticKey);
  const offset = (arg0 ?? node).start;
  if (kind === "match") {
    pushReference(state, {
      kind: "match",
      key,
      offset,
      matchValue: matchLiteralOf(node.arguments[1]),
    });
  } else {
    pushReference(state, { kind, key, offset });
  }
}

function recordKeyCall(state: ScanState, node: CallExpression): void {
  const callee = unwrapExpr(node.callee);

  // msg(...)
  if (callee.type === "Identifier" && callee.name === "msg") {
    const arg0 = node.arguments[0];
    const extracted = extractKeyArg(arg0);
    if (isStaticKey(extracted)) {
      pushReference(state, { kind: "key", key: extracted.staticKey, offset: (arg0 ?? node).start });
    } else if (extracted?.dynamicPrefix !== undefined && extracted.dynamicPrefix.length > 0) {
      state.dynamicPrefixes.add(extracted.dynamicPrefix);
    }
    return;
  }

  const directPrefix = resolveCalleePrefix(callee, state);
  if (directPrefix !== undefined) {
    recordDirectCall(state, node, directPrefix);
    return;
  }
  if (callee.type === "MemberExpression") recordMemberCall(state, node, callee);
}

function jsxAttr(node: JSXOpeningElement, name: string): JSXAttribute | undefined {
  for (const attr of node.attributes) {
    if (attr.type === "JSXAttribute" && getJSXAttrName(attr) === name) return attr;
  }
  return undefined;
}

function jsxStringValue(attr: JSXAttribute | undefined): string | undefined {
  const value = attr?.value;
  if (!value) return undefined;
  if (value.type === "Literal") return value.value;
  if (value.type !== "JSXExpressionContainer" || value.expression.type === "JSXEmptyExpression") {
    return undefined;
  }
  const expr = unwrapExpr(value.expression);
  return expr.type === "Literal" && typeof expr.value === "string" ? expr.value : undefined;
}

function jsxParamNames(node: JSXOpeningElement): readonly string[] | undefined {
  if (node.attributes.some((attr) => attr.type === "JSXSpreadAttribute")) return undefined;
  const attr = jsxAttr(node, "params");
  if (!attr) return [];
  const value = attr.value;
  if (value?.type !== "JSXExpressionContainer" || value.expression.type === "JSXEmptyExpression") {
    return undefined;
  }
  const expr = unwrapExpr(value.expression);
  return expr.type === "ObjectExpression" ? objectLiteralKeys(expr) : undefined;
}

/** `<T id="key" params={{ … }} />`. */
function recordTElement(state: ScanState, node: JSXOpeningElement): void {
  if (getJSXElementBaseName(node.name) !== "T") return;
  const idAttr = jsxAttr(node, "id");
  const key = jsxStringValue(idAttr);
  if (key === undefined || key.length === 0) return;
  const params = jsxParamNames(node);
  pushReference(state, { kind: "key", key, offset: (idAttr ?? node).start, params });
}

function scanJsxAttribute(state: ScanState, node: JSXAttribute): void {
  if (!ALLOWED_VISIBLE_PROPS.has(getJSXAttrName(node)) || !node.value) return;
  if (node.value.type === "Literal" && typeof node.value.value === "string") {
    pushHardcoded(state, node.value.value, node.value.start);
  } else if (
    node.value.type === "JSXExpressionContainer" &&
    node.value.expression.type !== "JSXEmptyExpression"
  ) {
    pushStaticLiterals(state, node.value.expression);
  }
}

function scanUiSink(state: ScanState, node: Node, parentType: string | undefined): void {
  if (node.type === "JSXText") {
    const leadingWs = LEADING_WS_RE.exec(node.value)?.[0].length ?? 0;
    pushHardcoded(state, node.value, node.start + leadingWs);
  } else if (
    node.type === "JSXExpressionContainer" &&
    (parentType === "JSXElement" || parentType === "JSXFragment")
  ) {
    if (node.expression.type !== "JSXEmptyExpression") pushStaticLiterals(state, node.expression);
  } else if (node.type === "JSXAttribute") {
    scanJsxAttribute(state, node);
  }
}

/** `const { t } = intl` / `const { t: translate } = useTranslation()`. */
function bindDestructuredTranslators(
  state: ScanState,
  pattern: Extract<Node, { type: "ObjectPattern" }>,
): void {
  for (const prop of pattern.properties) {
    if (prop.type !== "Property" || prop.computed || prop.key.type !== "Identifier") continue;
    const name = prop.key.name;
    if (name !== "t" && !state.translationFunctions.has(name)) continue;
    const target = prop.value.type === "AssignmentPattern" ? prop.value.left : prop.value;
    if (target.type === "Identifier") state.scopes.at(-1)?.set(target.name, "");
  }
}

function inspectNode(state: ScanState, node: Node, parentType: string | undefined): void {
  if (node.type === "VariableDeclarator" && node.init) {
    if (node.id.type === "Identifier") {
      const boundPrefix = getScopeBindingFromInit(node.init, state);
      if (boundPrefix !== undefined) state.scopes.at(-1)?.set(node.id.name, boundPrefix);
    } else if (node.id.type === "ObjectPattern") {
      bindDestructuredTranslators(state, node.id);
    }
  } else if (node.type === "CallExpression") {
    recordKeyCall(state, node);
  } else if (node.type === "JSXOpeningElement") {
    recordTElement(state, node);
  } else if (!state.skipUiSinks && state.ignoredComponentDepth === 0) {
    scanUiSink(state, node, parentType);
  }
}

function isBlockScopeNode(node: Node): boolean {
  return (
    node.type === "BlockStatement" ||
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  );
}

/**
 * Keys holding only type-level nodes (annotations, type arguments and parameters, `implements`),
 * and declarations made of types only. Types never contain calls, bindings or JSX, so their
 * subtrees are not walked.
 */
const TYPE_ONLY_KEYS: ReadonlySet<string> = new Set([
  "typeAnnotation",
  "typeArguments",
  "typeParameters",
  "returnType",
  "superTypeArguments",
  "implements",
]);
const TYPE_ONLY_DECLARATIONS: ReadonlySet<string> = new Set([
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
]);
const childKeysByType = new Map<string, readonly string[]>();

/** `visitorKeys` of `type` minus the type-only keys, computed once per node type. */
function childKeysOf(type: string): readonly string[] {
  let keys = childKeysByType.get(type);
  if (keys === undefined) {
    keys = TYPE_ONLY_DECLARATIONS.has(type)
      ? []
      : (visitorKeys[type] ?? []).filter((key) => !TYPE_ONLY_KEYS.has(key));
    childKeysByType.set(type, keys);
  }
  return keys;
}

function visitChildren(state: ScanState, node: Node): void {
  for (const key of childKeysOf(node.type)) {
    // Direct property reads: copying every node into a Map dominated scan time.
    const child: unknown = Reflect.get(node, key);
    if (child == null) continue;
    if (isArr(child)) {
      for (const item of child) {
        if (isAstNode(item)) visit(state, item, node.type);
      }
    } else if (isAstNode(child)) {
      visit(state, child, node.type);
    }
  }
}

function visit(state: ScanState, node: Node | null | undefined, parentType?: string): void {
  if (!node || typeof node !== "object") return;

  const isBlockScope = isBlockScopeNode(node);
  if (isBlockScope) state.scopes.push(new Map());

  const enteredIgnoredComponent =
    node.type === "JSXElement" &&
    state.ignoreComponents.has(getJSXElementBaseName(node.openingElement.name));
  if (enteredIgnoredComponent) state.ignoredComponentDepth++;

  inspectNode(state, node, parentType);
  visitChildren(state, node);

  if (enteredIgnoredComponent) state.ignoredComponentDepth--;
  if (isBlockScope) state.scopes.pop();
}

/** Scan a single source file in one AST pass using `oxc-parser`. */
export function scanSourceFile(
  file: string,
  sourceText: string,
  options: ScanOptions = {},
): FileScanResult {
  const starts = buildLineStarts(sourceText);
  const parsed = parseModule(file, sourceText);
  const state: ScanState = {
    file,
    starts,
    ignoreLines: collectIgnoreLines(parsed.comments, starts),
    skipUiSinks: isTestFile(file),
    allowedSet: new Set(options.allowedStrings ?? []),
    ignoreComponents: new Set(options.ignoreComponents ?? Array.from(DEFAULT_IGNORE_COMPONENTS)),
    references: [],
    dynamicPrefixes: new Set(),
    hardcodedTexts: [],
    scopes: [new Map<string, string>()],
    translationFunctions: new Set(options.translationFunctions ?? []),
    ignoredComponentDepth: 0,
  };

  visit(state, parsed.program);

  return {
    file,
    references: state.references,
    dynamicPrefixes: Array.from(state.dynamicPrefixes),
    hardcodedTexts: state.hardcodedTexts,
  };
}
