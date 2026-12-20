/**
 * Imported translations merged into a language file's words object key by key: the string literals
 * of the keys that changed are replaced, missing keys are added, and everything else in the file
 * (keys the import lacks, comments, spreads, quotes, formatting) is kept.
 */

import { isObj } from "@typedintl/shared";
import type { Expression, ObjectExpression } from "oxc-parser";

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

function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, at) => deepEqual(item, right[at]));
  }
  if (!isObj(left) || !isObj(right) || Array.isArray(left) || Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]))
  );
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

/** `top` laid over `base`: objects and lists merge by key and index, anything else is `top`. */
function overlay(base: unknown, top: unknown): unknown {
  const indexed = Array.isArray(base) ? indexedItems(top) : undefined;
  if (Array.isArray(base) && indexed !== undefined) {
    const list: readonly unknown[] = base;
    const items: readonly unknown[] = indexed;
    const merged = [...list];
    for (const [at, item] of items.entries()) {
      if (item !== undefined) merged[at] = overlay(list[at], item);
    }
    return merged;
  }
  if (isObj(base) && isObj(top) && !Array.isArray(base) && !Array.isArray(top)) {
    const merged: Record<string, unknown> = { ...base };
    for (const [key, item] of Object.entries(top)) merged[key] = overlay(base[key], item);
    return merged;
  }
  return top;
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
function spreadKeys(ctx: MergeContext, expr: Expression, hops = 0): Set<string> | undefined {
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

/** What an object literal writes: its keys by name (the last one wins), and its spreads. */
interface Written {
  readonly props: ReadonlyMap<string, { readonly value: Expression; readonly index: number }>;
  /** Each spread's place among the properties, and the keys it holds (`undefined`: unknown). */
  readonly spreads: readonly { readonly index: number; readonly keys: Set<string> | undefined }[];
  /** Whether it has keys whose name is unknown (computed keys, accessors, methods). */
  readonly computed: boolean;
}

function writtenKeys(ctx: MergeContext, object: ObjectExpression): Written {
  const props = new Map<string, { value: Expression; index: number }>();
  const spreads: { index: number; keys: Set<string> | undefined }[] = [];
  let computed = false;
  for (const [index, prop] of object.properties.entries()) {
    const name = propertyName(prop);
    if (prop.type === "SpreadElement")
      spreads.push({ index, keys: spreadKeys(ctx, prop.argument) });
    else if (name === undefined) computed = true;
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
    } else if (!deepEqual(item, current[index])) {
      replaceValue(ctx, element, item, { path, current: current[index] });
    }
  }
  if (appended.length === 0) return;
  const entries = appended.map((item) => (indent: string) => renderValue(item, indent, ctx.style));
  addEntries(ctx, { start: node.start, end: node.end, items }, entries);
}

/** The edit of the value `written` to `value`, which differs from it. */
function replaceValue(ctx: MergeContext, written: Expression, value: unknown, at: At): void {
  const node = unwrap(written);
  if (typeof value === "string") {
    if (!isStringLiteral(node)) {
      refuse(ctx, at.path, `is written as ${node.type}, not a string literal`);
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
  if (Array.isArray(value)) refuse(ctx, at.path, `is written as ${node.type}, not a list`);
  if (!isObj(value)) refuse(ctx, at.path, "is imported as no message");
  if (node.type !== "ObjectExpression") {
    refuse(ctx, at.path, `is written as ${node.type}, not an object literal`);
  }
  mergeObject(ctx, node, value, at);
}

/** The value a key the object does not write gets: the import over what a spread gives it. */
function addedValue(ctx: MergeContext, written: Written, value: unknown, at: At): unknown {
  if (typeof value === "string") return value;
  if (written.spreads.some((spread) => spread.keys === undefined)) {
    refuse(
      ctx,
      at.path,
      "is not written in the object, and a spread whose keys cannot be read may hold the rest of it",
    );
  }
  return overlay(at.current, value);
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
    if (key === PROTO_KEY || deepEqual(value, current)) continue;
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
 * lists, item by item), each key the file lacks is added after its last one (over what a spread
 * gives it), and keys the import lacks stay. `__proto__` keys are skipped.
 *
 * @param input - The file (`code`, `file` for messages, its top-level `consts`), its words object,
 *   its words' current value, and the imported words.
 * @returns The new source.
 * @throws When a changed key is not a literal (a constant, a call, a template with expressions), a
 *   later spread supplies (or may supply) it, or a new key's place or rest is unknown (computed
 *   keys, a spread that cannot be read).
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
  // Last first; at one offset, the edit made first ends up first.
  const ordered = ctx.edits
    .map((edit, at) => ({ edit, at }))
    .toSorted((left, right) => right.edit.start - left.edit.start || right.at - left.at);
  let out = code;
  for (const { edit } of ordered) {
    out = `${out.slice(0, edit.start)}${edit.text}${out.slice(edit.end)}`;
  }
  return out;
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
