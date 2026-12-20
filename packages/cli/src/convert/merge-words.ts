/**
 * Imported translations merged into a language file's words object key by key: the string literals
 * of the keys that changed are replaced, missing keys are added, and everything else in the file
 * (keys the import lacks, comments, spreads, quotes, formatting) is kept.
 */

import { isObj } from "@typedintl/shared";
import type { ArrayExpression, Expression, ObjectExpression } from "oxc-parser";

const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u;
const COMMENT_ONLY_RE = /^[ \t]*(?:\/\/[^\r\n]*)?$/u;
const LEADING_COMMA_RE = /^\s*,/u;
/** A key that would set the prototype of the object literal it is written in. */
const PROTO_KEY = "__proto__";

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** How new text is written: the file's quote, indent unit and line ending. */
interface Style {
  readonly quote: '"' | "'";
  readonly unit: string;
  readonly eol: string;
}

interface MergeContext {
  readonly code: string;
  readonly file: string;
  readonly style: Style;
  readonly edits: Edit[];
  /** The file's top-level constants, to read what a spread holds. */
  readonly consts: ReadonlyMap<string, Expression>;
}

function unwrap(expr: Expression): Expression {
  let node = expr;
  while (
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "ParenthesizedExpression"
  ) {
    node = node.expression;
  }
  return node;
}

const INDEX_RE = /^(?:0|[1-9]\d*)$/u;

/**
 * Imported items of a list as a (sparse) list: an import of some items only (`steps.2`) arrives as
 * an object keyed by index.
 */
function indexedItems(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) {
    const list: unknown[] = value;
    return list;
  }
  if (!isObj(value)) return undefined;
  const entries = Object.entries(value);
  if (entries.length === 0 || !entries.every(([key]) => INDEX_RE.test(key))) return undefined;
  const items: unknown[] = [];
  for (const [key, item] of entries) items[Number(key)] = item;
  return items;
}

/**
 * Whether `current` already holds every imported message of `value` (an import may hold only some
 * of a key's messages): such a key is left as written.
 */
function contains(current: unknown, value: unknown): boolean {
  if (typeof value === "string" || typeof current === "string") return value === current;
  const items = Array.isArray(current) ? indexedItems(value) : undefined;
  if (Array.isArray(current) && items !== undefined) {
    const list: readonly unknown[] = current;
    return items.every((item, at) => contains(list[at], item));
  }
  if (!isObj(current) || !isObj(value) || Array.isArray(current) || Array.isArray(value)) {
    return false;
  }
  return Object.entries(value).every(
    ([key, item]) =>
      key === PROTO_KEY || (Object.hasOwn(current, key) && contains(current[key], item)),
  );
}

/** `value` as a string literal in `quote`. */
function quoted(value: string, quote: '"' | "'" | "`"): string {
  if (quote === "`") {
    // A raw carriage return in a template literal reads as a line feed: it is escaped.
    const body = value
      .replaceAll("\\", "\\\\")
      .replaceAll("`", "\\`")
      .replaceAll("${", "\\${")
      .replaceAll("\r", "\\r");
    return `\`${body}\``;
  }
  const json = JSON.stringify(value);
  if (quote === '"') return json;
  return `'${json.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
}

const isStringLiteral = (node: Expression): boolean =>
  (node.type === "Literal" && typeof node.value === "string") ||
  (node.type === "TemplateLiteral" && node.expressions.length === 0);

/** The spaces and tabs that start the line `at` is on. */
function lineIndent(code: string, at: number): string {
  const start = code.lastIndexOf("\n", at - 1) + 1;
  return /^[ \t]*/u.exec(code.slice(start))?.[0] ?? "";
}

function renderKey(key: string, quote: '"' | "'"): string {
  return IDENTIFIER_RE.test(key) ? key : quoted(key, quote);
}

/** A JSON value as source, nested lines indented from `indent`. */
function renderValue(value: unknown, indent: string, style: Style): string {
  if (typeof value === "string") return quoted(value, style.quote);
  const inner = `${indent}${style.unit}`;
  const block = (open: string, lines: readonly string[], close: string): string =>
    lines.length === 0
      ? `${open}${close}`
      : `${open}${style.eol}${lines.join(`,${style.eol}`)}${style.eol}${indent}${close}`;
  if (Array.isArray(value)) {
    return block(
      "[",
      value.map((item) => `${inner}${renderValue(item, inner, style)}`),
      "]",
    );
  }
  if (isObj(value)) {
    const lines = Object.entries(value)
      .filter(([key]) => key !== PROTO_KEY)
      .map(
        ([key, item]) =>
          `${inner}${renderKey(key, style.quote)}: ${renderValue(item, inner, style)}`,
      );
    return block("{", lines, "}");
  }
  return JSON.stringify(value);
}

type Path = readonly (string | number)[];

function refuse(ctx: MergeContext, path: Path, what: string): never {
  throw new Error(
    `Cannot import into ${ctx.file}: "${path.join(".")}" ${what}, so its translation cannot be written without losing what is there. Edit it by hand, or write it as a literal and import again.`,
  );
}

/** A list or an object literal, by offsets, and the items or properties it writes. */
interface Container {
  readonly start: number;
  readonly end: number;
  readonly items: readonly { readonly start: number; readonly end: number }[];
}

/** The new entries (each rendered at an indent) written into `container`, after its last item. */
function addEntries(
  ctx: MergeContext,
  container: Container,
  entries: readonly ((indent: string) => string)[],
): void {
  const { code, style, edits } = ctx;
  const { eol } = style;
  const baseIndent = lineIndent(code, container.start);
  const last = container.items.at(-1);
  const close = container.end - 1;
  if (last === undefined) {
    const indent = `${baseIndent}${style.unit}`;
    const lines = entries.map((entry) => `${indent}${entry(indent)}`);
    const inner = code.slice(container.start + 1, close);
    const text = `${eol}${lines.join(`,${eol}`)}${eol}${baseIndent}`;
    if (inner.trim() === "") edits.push({ start: container.start + 1, end: close, text });
    else edits.push({ start: close, end: close, text });
    return;
  }
  const comma = LEADING_COMMA_RE.exec(code.slice(last.end, close));
  const afterComma = last.end + (comma?.[0].length ?? 0);
  if (!code.slice(container.start, container.end).includes("\n")) {
    const text = entries.map((entry) => entry("")).join(", ");
    edits.push(
      comma === null
        ? { start: last.end, end: last.end, text: `, ${text}` }
        : { start: afterComma, end: afterComma, text: ` ${text},` },
    );
    return;
  }
  const own = lineIndent(code, last.start);
  const indent = own.length > baseIndent.length ? own : `${baseIndent}${style.unit}`;
  const newline = code.indexOf("\n", afterComma);
  let lineEnd = newline === -1 || newline > close ? close : newline;
  if (lineEnd === newline && code[newline - 1] === "\r") lineEnd -= 1;
  // After a trailing `// comment` on the last item's line, not inside it.
  const at = COMMENT_ONLY_RE.test(code.slice(afterComma, lineEnd)) ? lineEnd : afterComma;
  if (comma === null) edits.push({ start: last.end, end: last.end, text: "," });
  const lines = entries.map((entry) => `${indent}${entry(indent)}`);
  edits.push({
    start: at,
    end: at,
    text: `${eol}${lines.join(`,${eol}`)}${comma === null ? "" : ","}`,
  });
}

/** The name of a property's key when it is written out (not computed, not an accessor). */
function propertyName(prop: ObjectExpression["properties"][number]): string | undefined {
  if (prop.type === "SpreadElement" || prop.computed || prop.kind !== "init" || prop.method) {
    return undefined;
  }
  if (prop.key.type === "Identifier") return prop.key.name;
  return prop.key.type === "Literal" ? String(prop.key.value) : undefined;
}

const MAX_HOPS = 8;

/**
 * The keys a spread's value holds, read from the source (an object literal, or a top-level const
 * naming one), or `undefined` when they cannot be known (an import, a call, a computed key).
 */
function spreadKeys(
  ctx: Pick<MergeContext, "consts">,
  expr: Expression,
  hops = 0,
): Set<string> | undefined {
  const node = unwrap(expr);
  if (hops > MAX_HOPS) return undefined;
  if (node.type === "Identifier") {
    const init = ctx.consts.get(node.name);
    return init === undefined ? undefined : spreadKeys(ctx, init, hops + 1);
  }
  if (node.type !== "ObjectExpression") return undefined;
  const keys = new Set<string>();
  for (const prop of node.properties) {
    if (prop.type === "SpreadElement") {
      const inner = spreadKeys(ctx, prop.argument, hops + 1);
      if (inner === undefined) return undefined;
      for (const key of inner) keys.add(key);
      continue;
    }
    const name = propertyName(prop);
    if (name === undefined) return undefined;
    keys.add(name);
  }
  return keys;
}

interface Spread {
  readonly index: number;
  readonly argument: Expression;
  readonly keys: Set<string> | undefined;
}

/** What an object literal writes: its keys by name (the last one wins), and its spreads. */
interface Written {
  readonly props: ReadonlyMap<string, { readonly value: Expression; readonly index: number }>;
  /** Each spread: its place among the properties, its argument, the keys it holds (`undefined`: unknown). */
  readonly spreads: readonly Spread[];
  /** Whether it has keys whose name is unknown (computed keys, accessors, methods). */
  readonly computed: boolean;
}

function writtenKeys(ctx: MergeContext, object: ObjectExpression): Written {
  const props = new Map<string, { value: Expression; index: number }>();
  const spreads: Spread[] = [];
  let computed = false;
  for (const [index, prop] of object.properties.entries()) {
    const name = propertyName(prop);
    if (prop.type === "SpreadElement") {
      spreads.push({ index, argument: prop.argument, keys: spreadKeys(ctx, prop.argument) });
    } else if (name === undefined) computed = true;
    else props.set(name, { value: prop.value, index });
  }
  return { props, spreads, computed };
}

/** Where a value is: its path, and its current value. */
interface At {
  readonly path: Path;
  readonly current: unknown;
}

/** The edits that bring the list `node` to hold `value`, item by item. */
function mergeList(
  ctx: MergeContext,
  node: Extract<Expression, { type: "ArrayExpression" }>,
  value: readonly unknown[],
  at: At,
): void {
  const items: Expression[] = [];
  for (const element of node.elements) {
    if (element === null || element.type === "SpreadElement") {
      refuse(ctx, at.path, "is a list with holes or spreads, whose items cannot be told apart");
    }
    items.push(element);
  }
  const current = Array.isArray(at.current) ? at.current : [];
  const appended: unknown[] = [];
  for (const [index, item] of value.entries()) {
    const path = [...at.path, index];
    const element = items[index];
    if (item === undefined) {
      if (element === undefined) refuse(ctx, path, "leaves a gap after the end of the list");
    } else if (element === undefined) {
      appended.push(item);
    } else if (!contains(current[index], item)) {
      replaceValue(ctx, element, item, { path, current: current[index] });
    }
  }
  if (appended.length === 0) return;
  const entries = appended.map((item) => (indent: string) => renderValue(item, indent, ctx.style));
  addEntries(ctx, { start: node.start, end: node.end, items }, entries);
}

/** What a value is written as, in plain words. */
const WRITTEN_AS: Readonly<Partial<Record<Expression["type"], string>>> = {
  Identifier: "a constant",
  CallExpression: "a call",
  NewExpression: "a call",
  ObjectExpression: "an object",
  ArrayExpression: "a list",
  BinaryExpression: "a concatenation",
  MemberExpression: "a property of another value",
  ArrowFunctionExpression: "a function",
  FunctionExpression: "a function",
  ConditionalExpression: "a condition",
};

function writtenAs(node: Expression): string {
  if (node.type === "TemplateLiteral") {
    return node.expressions.length === 0 ? "a text" : "a template with expressions";
  }
  if (node.type === "Literal")
    return typeof node.value === "string" ? "a text" : "a value that is no text";
  return WRITTEN_AS[node.type] ?? "an expression";
}

/** The edit of the value `written` to `value`, which differs from it. */
function replaceValue(ctx: MergeContext, written: Expression, value: unknown, at: At): void {
  const node = unwrap(written);
  if (typeof value === "string") {
    if (!isStringLiteral(node)) {
      refuse(ctx, at.path, `is written as ${writtenAs(node)}, not as a text`);
    }
    const opening = ctx.code[node.start];
    const quote = opening === "'" || opening === "`" ? opening : '"';
    ctx.edits.push({ start: node.start, end: node.end, text: quoted(value, quote) });
    return;
  }
  const items = node.type === "ArrayExpression" ? indexedItems(value) : undefined;
  if (node.type === "ArrayExpression" && items !== undefined) {
    mergeList(ctx, node, items, at);
    return;
  }
  if (Array.isArray(value)) refuse(ctx, at.path, `is written as ${writtenAs(node)}, not as a list`);
  if (!isObj(value)) refuse(ctx, at.path, "is imported as no message");
  if (node.type !== "ObjectExpression") {
    refuse(ctx, at.path, `is written as ${writtenAs(node)}, not as an object`);
  }
  mergeObject(ctx, node, value, at);
}

/** `expr` with constants followed to what they name. */
function resolve(ctx: MergeContext, expr: Expression, hops = 0): Expression {
  const node = unwrap(expr);
  const init = node.type === "Identifier" ? ctx.consts.get(node.name) : undefined;
  return init === undefined || hops > MAX_HOPS ? node : resolve(ctx, init, hops + 1);
}

/** The expression that gives `key` in the object `expr` (through constants and spreads; the last wins). */
function sourceOf(ctx: MergeContext, expr: Expression, key: string): Expression | undefined {
  const node = resolve(ctx, expr);
  if (node.type !== "ObjectExpression") return undefined;
  for (const prop of node.properties.toReversed()) {
    if (prop.type !== "SpreadElement") {
      if (propertyName(prop) === key) return prop.value;
    } else if (spreadKeys(ctx, prop.argument)?.has(key) === true) {
      return sourceOf(ctx, prop.argument, key);
    }
  }
  return undefined;
}

/**
 * What `expr` holds when it is written as string literals, lists and objects only, or `undefined`
 * when any part of it is not (a constant, a number, a call, a spread, a template with expressions).
 */
function literalValue(expr: Expression): unknown {
  const node = unwrap(expr);
  if (node.type === "Literal") return typeof node.value === "string" ? node.value : undefined;
  if (node.type === "TemplateLiteral") {
    return node.expressions.length === 0 ? (node.quasis[0]?.value.cooked ?? undefined) : undefined;
  }
  if (node.type === "ArrayExpression") {
    const items = node.elements.map((element) =>
      element === null || element.type === "SpreadElement" ? undefined : literalValue(element),
    );
    return items.includes(undefined) ? undefined : items;
  }
  if (node.type !== "ObjectExpression") return undefined;
  const entries: [string, unknown][] = [];
  for (const prop of node.properties) {
    const name = propertyName(prop);
    if (name === undefined || prop.type === "SpreadElement") return undefined;
    const value = literalValue(prop.value);
    if (value === undefined) return undefined;
    if (name !== PROTO_KEY) entries.push([name, value]);
  }
  return Object.fromEntries(entries);
}

/** The imported `top` laid over `base` (a copy of what a spread gives), refused where a shape changes. */
function overlayCopy(ctx: MergeContext, base: unknown, top: unknown, path: Path): unknown {
  if (base === undefined) return top;
  if (typeof base === "string") {
    if (typeof top !== "string") {
      refuse(ctx, path, "is a message a spread gives, and is imported as an object or list");
    }
    return top;
  }
  if (typeof top === "string") {
    refuse(ctx, path, "is an object or list a spread gives, and is imported as a message");
  }
  if (Array.isArray(base)) {
    const list: readonly unknown[] = base;
    return overlayList(ctx, list, top, path);
  }
  if (!isObj(base) || !isObj(top) || Array.isArray(top)) {
    refuse(ctx, path, "is an object a spread gives, and is imported as a list");
  }
  const merged: Record<string, unknown> = { ...base };
  for (const [key, item] of Object.entries(top)) {
    if (key !== PROTO_KEY) merged[key] = overlayCopy(ctx, base[key], item, [...path, key]);
  }
  return merged;
}

function overlayList(
  ctx: MergeContext,
  base: readonly unknown[],
  top: unknown,
  path: Path,
): unknown[] {
  const items = indexedItems(top);
  if (items === undefined) {
    refuse(ctx, path, "is a list a spread gives, and is imported as an object");
  }
  const merged = [...base];
  for (const [index, item] of items.entries()) {
    if (item !== undefined) merged[index] = overlayCopy(ctx, base[index], item, [...path, index]);
    else if (index >= base.length)
      refuse(ctx, [...path, index], "leaves a gap after the end of the list");
  }
  return merged;
}

/**
 * The value a key the object does not write gets: the import, over a copy of what a spread gives
 * it. The copy is read from the source, so it is made only of string literals, lists and objects.
 */
function addedValue(ctx: MergeContext, written: Written, value: unknown, at: At): unknown {
  const unknown = written.spreads.some((spread) => spread.keys === undefined);
  if (typeof value === "string" && unknown) return value;
  if (unknown) {
    refuse(
      ctx,
      at.path,
      "is not written in the object, and a spread whose keys cannot be read may hold the rest of it",
    );
  }
  const key = String(at.path.at(-1));
  const spread = written.spreads.findLast((each) => each.keys?.has(key) === true);
  if (spread === undefined) return value;
  const source = sourceOf(ctx, spread.argument, key);
  if (typeof value === "string") {
    const node = source === undefined ? undefined : resolve(ctx, source);
    if (node?.type === "ObjectExpression" || node?.type === "ArrayExpression") {
      refuse(ctx, at.path, "is an object or list a spread gives, and is imported as a message");
    }
    return value;
  }
  const base = source === undefined ? undefined : literalValue(source);
  if (base === undefined) {
    refuse(
      ctx,
      at.path,
      "is given by a spread and holds more than string literals, lists and objects (a constant, a number, a call, or a template with expressions)",
    );
  }
  return overlayCopy(ctx, base, value, at.path);
}

/** The edits that bring `object` (whose value is `at.current`) to hold `imported`. */
function mergeObject(
  ctx: MergeContext,
  object: ObjectExpression,
  imported: Record<string, unknown>,
  at: At,
): void {
  const written = writtenKeys(ctx, object);
  const additions: (readonly [string, unknown])[] = [];
  for (const [key, value] of Object.entries(imported)) {
    const current = isObj(at.current) ? at.current[key] : undefined;
    // Unchanged, whatever its form (a spread or a constant gives it): left as written.
    if (key === PROTO_KEY || contains(current, value)) continue;
    const path = [...at.path, key];
    const own = written.props.get(key);
    if (own === undefined) {
      if (written.computed)
        refuse(ctx, path, "is not a key the object writes, and it has computed keys");
      additions.push([key, addedValue(ctx, written, value, { path, current })]);
      continue;
    }
    const later = written.spreads.find(
      (spread) => spread.index > own.index && (spread.keys === undefined || spread.keys.has(key)),
    );
    if (later !== undefined) {
      refuse(
        ctx,
        path,
        "is followed by a spread that supplies (or may supply) it, which wins at runtime",
      );
    }
    replaceValue(ctx, own.value, value, { path, current });
  }
  if (additions.length === 0) return;
  const entries = additions.map(
    ([key, value]) =>
      (indent: string) =>
        `${renderKey(key, ctx.style.quote)}: ${renderValue(value, indent, ctx.style)}`,
  );
  addEntries(ctx, { start: object.start, end: object.end, items: object.properties }, entries);
}

/** The file's quote (its first string literal's), indent unit and line ending. */
function styleOf(code: string, object: ObjectExpression): Style {
  let quote: '"' | "'" = '"';
  for (const prop of object.properties) {
    if (prop.type === "SpreadElement") continue;
    const value = unwrap(prop.value);
    if (value.type === "Literal" && typeof value.value === "string") {
      quote = code[value.start] === "'" ? "'" : '"';
      break;
    }
  }
  const first = object.properties[0];
  const base = lineIndent(code, object.start);
  const own = first === undefined ? "" : lineIndent(code, first.start);
  const unit = own.length > base.length && own.startsWith(base) ? own.slice(base.length) : "  ";
  return { quote, unit, eol: code.includes("\r\n") ? "\r\n" : "\n" };
}

/**
 * `imported` merged into the words object `object` of the language file `code`: each key that
 * differs from `current` (the file's words as they evaluate) gets its string literal replaced (in
 * lists, item by item), each key the file lacks is added after its last one (over a copy of what a
 * spread gives it, read from the source), and keys the import lacks stay. `__proto__` keys are
 * skipped.
 *
 * @param input - The file (`code`, `file` for messages, its top-level `consts`), its words object,
 *   its words' current value, and the imported words.
 * @returns The new source.
 * @throws When a changed key is not a literal (a constant, a call, a template with expressions), a
 *   later spread supplies (or may supply) it, a new key's place or rest is unknown (computed
 *   keys, a spread that cannot be read), what a spread gives it holds more than string literals,
 *   lists and objects, or the import changes its shape (a message to an object, or back).
 */
export function mergeWords(input: {
  readonly code: string;
  readonly file: string;
  readonly object: ObjectExpression;
  readonly consts: ReadonlyMap<string, Expression>;
  readonly current: unknown;
  readonly imported: Record<string, unknown>;
}): string {
  const { code, file, object, consts } = input;
  const ctx: MergeContext = { code, file, style: styleOf(code, object), edits: [], consts };
  mergeObject(ctx, object, input.imported, { path: [], current: input.current });
  return applyEdits(code, ctx.edits);
}

/** `code` with `edits` made, last first; at one offset, the edit made first ends up first. */
function applyEdits(code: string, edits: readonly Edit[]): string {
  const ordered = edits
    .map((edit, at) => ({ edit, at }))
    .toSorted((left, right) => right.edit.start - left.edit.start || right.at - left.at);
  let out = code;
  for (const { edit } of ordered) {
    out = `${out.slice(0, edit.start)}${edit.text}${out.slice(edit.end)}`;
  }
  return out;
}

/** The start of the line `at` is on. */
const lineStartOf = (code: string, at: number): number => code.lastIndexOf("\n", at - 1) + 1;

/**
 * Where a removal that starts its own line at `start` begins: before the comment lines right above
 * it (its own comment) and one blank line above those, never before `limit`.
 */
function withLeadingLines(code: string, start: number, limit: number): number {
  let at = start;
  let blank = false;
  while (at - 1 > limit) {
    const above = lineStartOf(code, at - 1);
    if (above <= limit) break;
    const text = code
      .slice(above, at - 1)
      .replace(/\r$/u, "")
      .trim();
    const comment = text.startsWith("//") || (text.startsWith("/*") && text.endsWith("*/"));
    if (comment && !blank) at = above;
    else if (text === "" && !blank) {
      at = above;
      blank = true;
    } else break;
  }
  return at;
}

/** The lines from `start` to after `afterComma`, when nothing else (but a comment) is on them. */
function ownLines(
  code: string,
  at: { readonly start: number; readonly afterComma: number; readonly close: number },
): { readonly start: number; readonly end: number } | undefined {
  const start = lineStartOf(code, at.start);
  if (code.slice(start, at.start).trim() !== "") return undefined;
  const newline = code.indexOf("\n", at.afterComma);
  if (newline === -1 || newline >= at.close) return undefined;
  const rest = code.slice(at.afterComma, newline).replace(/\r$/u, "");
  return COMMENT_ONLY_RE.test(rest) ? { start, end: newline + 1 } : undefined;
}

/**
 * The edit that deletes the lines `start` to `end`. When they held the last items, written without
 * a trailing comma, `previous` (now the last) loses its comma too.
 */
function lineRemoval(
  code: string,
  lines: { readonly start: number; readonly end: number },
  previous: { readonly end: number } | undefined,
): Edit {
  if (previous === undefined) return { start: lines.start, end: lines.end, text: "" };
  const before = LEADING_COMMA_RE.exec(code.slice(previous.end, lines.start));
  const kept = previous.end + (before?.[0].length ?? 0);
  return { start: previous.end, end: lines.end, text: code.slice(kept, lines.start) };
}

/**
 * The edit that deletes the properties `first` to `last` (a run of neighbours) from `object`: their
 * lines (with their own comment) when they have lines of their own, with the comma.
 */
function runRemoval(code: string, object: Holder, first: number, last: number): Edit {
  const properties = partsOf(object);
  const at = (index: number): { start: number; end: number } | undefined =>
    properties[index] ?? undefined;
  const from = properties[first];
  const to = properties[last];
  if (!from || !to) throw new Error("No such property.");
  const next = at(last + 1);
  const previous = at(first - 1);
  const close = object.end - 1;
  const comma = LEADING_COMMA_RE.exec(code.slice(to.end, next?.start ?? close));
  const afterComma = to.end + (comma?.[0].length ?? 0);
  const lead = withBlockComments(code, from.start, previous?.end ?? object.start + 1);
  const lines = ownLines(code, { start: lead, afterComma, close });
  if (lines !== undefined) {
    const start = withLeadingLines(code, lines.start, previous?.end ?? object.start);
    const atEnd = next === undefined && comma === null;
    return lineRemoval(code, { start, end: lines.end }, atEnd ? previous : undefined);
  }
  return inlineRemoval({ lead, end: to.end, afterComma, previous, next });
}

/** The edit that deletes properties written inline (beside others on their lines). */
function inlineRemoval(at: {
  readonly lead: number;
  readonly end: number;
  readonly afterComma: number;
  readonly previous: { readonly end: number } | undefined;
  readonly next: { readonly start: number } | undefined;
}): Edit {
  if (at.next !== undefined) return { start: at.lead, end: at.next.start, text: "" };
  if (at.previous !== undefined) return { start: at.previous.end, end: at.end, text: "" };
  return { start: at.lead, end: at.afterComma, text: "" };
}

/** A block comment, with the space after it, that ends a text. */
const TRAILING_BLOCK_COMMENT_RE = /\/\*(?:(?!\*\/)[\s\S])*\*\/\s*$/u;

/** Where a property at `start` begins with the block comments (`/* … *\/`) right before it. */
function withBlockComments(code: string, start: number, limit: number): number {
  let at = start;
  for (;;) {
    const found = TRAILING_BLOCK_COMMENT_RE.exec(code.slice(limit, at));
    if (found === null) return at;
    at = limit + found.index;
  }
}

/** An object literal, or a list (whose items are removed by index). */
type Holder = ObjectExpression | ArrayExpression;

/** The properties of an object literal, or the items of a list (a hole as `null`). */
function partsOf(container: Holder): readonly ({ start: number; end: number } | null)[] {
  return container.type === "ObjectExpression" ? container.properties : container.elements;
}

/** Properties (or items) to remove from one object literal (or list), and where it is written. */
interface Removals {
  readonly indices: Set<number>;
  readonly depth: number;
  /** The property of the enclosing object that holds this one (none for the words object). */
  readonly parent?: { readonly object: Holder; readonly index: number } | undefined;
}

/** What to do by hand when a key cannot be removed, for the keys a spread may also give. */
const BY_HAND_WITH_SPREAD =
  "Remove the key from what the spread supplies (and from the object, if written there), then import again.";

function refuseRemoval(
  file: string,
  path: readonly string[],
  why: string,
  todo = "Remove it by hand, then import again.",
): never {
  throw new Error(`Cannot remove "${path.join(".")}" from ${file}: ${why}. ${todo}`);
}

/** Where `key` is written in `object` (each property naming it), or in a list (its item). */
function indicesOf(file: string, at: FindAt): number[] {
  const { object, path, depth } = at;
  const key = path[depth];
  if (object.type === "ArrayExpression") {
    const index = Number(key);
    const item = object.elements[index];
    if (!INDEX_RE.test(String(key)) || item === undefined) return [];
    if (item === null || item.type === "SpreadElement" || object.elements.includes(null)) {
      refuseRemoval(
        file,
        path.slice(0, depth + 1),
        "its list has holes or spreads, whose items cannot be told apart",
      );
    }
    return [index];
  }
  const indices: number[] = [];
  for (const [index, prop] of object.properties.entries()) {
    if (propertyName(prop) === key) indices.push(index);
  }
  return indices;
}

/** Where {@link findRemoval} looks: an object or list, how it is held, and the path. */
interface FindAt {
  /** The file's top-level constants, to read what a spread holds. */
  readonly consts: ReadonlyMap<string, Expression>;
  readonly object: Holder;
  readonly parent?: Removals["parent"];
  readonly path: readonly string[];
  readonly depth: number;
}

/** The value `object` holds at its `index`th property (or item). */
function partValue(object: Holder, index: number): Expression | undefined {
  if (object.type === "ArrayExpression") {
    const item = object.elements[index];
    return item == null || item.type === "SpreadElement" ? undefined : unwrap(item);
  }
  const prop = object.properties[index];
  return prop === undefined || prop.type === "SpreadElement" ? undefined : unwrap(prop.value);
}

function findRemoval(file: string, found: Map<Holder, Removals>, at: FindAt): boolean {
  const { object, path, depth } = at;
  const indices = indicesOf(file, at);
  const lastIndex = indices.at(-1);
  if (lastIndex === undefined) {
    if (object.type === "ArrayExpression") return false;
    const unknown = object.properties.some(
      (prop) => prop.type === "SpreadElement" || propertyName(prop) === undefined,
    );
    if (unknown) {
      refuseRemoval(
        file,
        path.slice(0, depth + 1),
        "its object has a spread or a computed key that may give it, so removing the written keys would not remove it",
        BY_HAND_WITH_SPREAD,
      );
    }
    return false;
  }
  if (depth === path.length - 1) {
    // A spread (before the key or after it) or a computed key may give the key too: removing the
    // written one would leave theirs.
    const key = path[depth];
    const given =
      object.type === "ObjectExpression" &&
      object.properties.some((prop) => {
        if (prop.type !== "SpreadElement") return propertyName(prop) === undefined;
        const keys = spreadKeys({ consts: at.consts }, prop.argument);
        return keys === undefined || (key !== undefined && keys.has(key));
      });
    if (given) {
      refuseRemoval(
        file,
        path,
        "a spread in its object supplies it (or may), so removing the written key would leave the spread's value",
        BY_HAND_WITH_SPREAD,
      );
    }
    const entry = found.get(object) ?? { indices: new Set<number>(), depth, parent: at.parent };
    for (const index of indices) entry.indices.add(index);
    found.set(object, entry);
    return true;
  }
  const value = partValue(object, lastIndex);
  if (value?.type !== "ObjectExpression" && value?.type !== "ArrayExpression") {
    const what = value === undefined ? "an expression" : writtenAs(value);
    refuseRemoval(file, path.slice(0, depth + 1), `it is written as ${what}, not as an object`);
  }
  const parent = { object, index: lastIndex };
  return findRemoval(file, found, { ...at, object: value, parent, depth: depth + 1 });
}

/** An object left with no property is removed whole (but the words object itself). */
function collapse(found: Map<Holder, Removals>): void {
  const depths = [...found.values()].map((entry) => entry.depth);
  for (let depth = Math.max(0, ...depths); depth > 0; depth--) {
    for (const [object, entry] of Array.from(found)) {
      const { parent } = entry;
      // A list emptied stays, as an empty list: only an object goes whole.
      if (entry.depth !== depth || parent === undefined || object.type !== "ObjectExpression") {
        continue;
      }
      if (entry.indices.size < partsOf(object).length) continue;
      found.delete(object);
      const above = found.get(parent.object) ?? {
        indices: new Set<number>(),
        depth: depth - 1,
        parent: undefined,
      };
      above.indices.add(parent.index);
      found.set(parent.object, above);
    }
  }
}

/** One edit per run of neighbouring properties removed from an object. */
function removalEdits(code: string, found: Map<Holder, Removals>): Edit[] {
  const edits: Edit[] = [];
  for (const [object, entry] of found) {
    const sorted = [...entry.indices].toSorted((left, right) => left - right);
    let first = sorted[0];
    for (const [at, index] of sorted.entries()) {
      const next = sorted[at + 1];
      if (first === undefined || next === index + 1) continue;
      edits.push(runRemoval(code, object, first, index));
      first = next;
    }
  }
  return edits;
}

/**
 * The language file `code` without the keys `paths` name in its words object `object` (each a path
 * of keys below it). A key the file does not hold is skipped; an object left empty is removed
 * whole. Neighbouring keys go in one edit, each with its own comment.
 *
 * @param input - The file (`code`, `file` for messages), its words object, the paths.
 * @returns The new source, and the paths removed.
 * @throws When a key is not written in its object as a key, or is written but a spread or a
 *   computed key in its object may give it too (removing it would leave theirs), or a key on its
 *   path is written as something other than an object literal.
 */
export function removeWords(input: {
  readonly code: string;
  readonly file: string;
  readonly object: ObjectExpression;
  /** The file's top-level constants, to read what a spread holds. */
  readonly consts: ReadonlyMap<string, Expression>;
  readonly paths: readonly (readonly string[])[];
}): { readonly code: string; readonly removed: readonly (readonly string[])[] } {
  const { code, file, consts } = input;
  const found = new Map<Holder, Removals>();
  const removed = input.paths.filter((path) =>
    findRemoval(file, found, { consts, object: input.object, path, depth: 0 }),
  );
  collapse(found);
  return { code: applyEdits(code, removalEdits(code, found)), removed };
}

/**
 * `value` without its `__proto__` keys, at any depth: written into an object literal, one would set
 * the object's prototype, not a message.
 *
 * @param value - Imported words.
 * @returns The same words, without them.
 */
export function withoutProtoKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => withoutProtoKeys(item));
  if (!isObj(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== PROTO_KEY)
      .map(([key, item]) => [key, withoutProtoKeys(item)]),
  );
}
