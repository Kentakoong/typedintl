/**
 * Imported translations merged into a language file's words object key by key: the string literals
 * of the keys that changed are replaced, missing keys are added, and everything else in the file
 * (keys the import lacks, comments, spreads, quotes, formatting) is kept.
 */

import { isObj } from "@typedintl/shared";
import type { Expression, ObjectExpression } from "oxc-parser";

const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u;
const COMMENT_ONLY_RE = /^[^\S\n]*(?:\/\/.*)?$/u;
const LEADING_COMMA_RE = /^\s*,/u;

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** How new text is written: the file's quote and indent unit. */
interface Style {
  readonly quote: '"' | "'";
  readonly unit: string;
}

interface MergeContext {
  readonly code: string;
  readonly file: string;
  readonly style: Style;
  readonly edits: Edit[];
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

/** `value` as a string literal in `quote`. */
function quoted(value: string, quote: '"' | "'" | "`"): string {
  if (quote === "`") {
    const body = value.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${");
    return `\`${body}\``;
  }
  const json = JSON.stringify(value);
  if (quote === '"') return json;
  return `'${json.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
}

const isStringLiteral = (node: Expression): boolean =>
  (node.type === "Literal" && typeof node.value === "string") ||
  (node.type === "TemplateLiteral" && node.expressions.length === 0);

/** The whitespace that starts the line `at` is on. */
function lineIndent(code: string, at: number): string {
  const start = code.lastIndexOf("\n", at - 1) + 1;
  return /^[^\S\n]*/u.exec(code.slice(start))?.[0] ?? "";
}

function renderKey(key: string, quote: '"' | "'"): string {
  return IDENTIFIER_RE.test(key) ? key : quoted(key, quote);
}

/** A JSON value as source, nested lines indented from `indent`. */
function renderValue(value: unknown, indent: string, style: Style): string {
  if (typeof value === "string") return quoted(value, style.quote);
  const inner = `${indent}${style.unit}`;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((item) => `${inner}${renderValue(item, inner, style)}`);
    return `[\n${items.join(",\n")}\n${indent}]`;
  }
  if (isObj(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    const lines = entries.map(
      ([key, item]) => `${inner}${renderKey(key, style.quote)}: ${renderValue(item, inner, style)}`,
    );
    return `{\n${lines.join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value);
}

function refuse(ctx: MergeContext, path: readonly string[], what: string): never {
  throw new Error(
    `Cannot import into ${ctx.file}: "${path.join(".")}" ${what}, so its translation cannot be replaced without losing what is there. Edit it by hand, or write it as a literal and import again.`,
  );
}

/** The new keys `additions` written into `object`, after its last property. */
function addKeys(
  ctx: MergeContext,
  object: ObjectExpression,
  additions: readonly (readonly [string, unknown])[],
): void {
  const { code, style, edits } = ctx;
  const baseIndent = lineIndent(code, object.start);
  const entry = (indent: string, [key, value]: readonly [string, unknown]): string =>
    `${renderKey(key, style.quote)}: ${renderValue(value, indent, style)}`;
  const last = object.properties.at(-1);
  const close = object.end - 1;
  if (last === undefined) {
    const indent = `${baseIndent}${style.unit}`;
    const lines = additions.map((addition) => `${indent}${entry(indent, addition)}`);
    const inner = code.slice(object.start + 1, close);
    const text = `\n${lines.join(",\n")}\n${baseIndent}`;
    if (inner.trim() === "") edits.push({ start: object.start + 1, end: close, text });
    else edits.push({ start: close, end: close, text });
    return;
  }
  const comma = LEADING_COMMA_RE.exec(code.slice(last.end, close));
  const afterComma = last.end + (comma?.[0].length ?? 0);
  if (!code.slice(object.start, object.end).includes("\n")) {
    const text = additions.map((addition) => entry("", addition)).join(", ");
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
  const lineEnd = newline === -1 || newline > close ? close : newline;
  // After a trailing `// comment` on the last property's line, not inside it.
  const at = COMMENT_ONLY_RE.test(code.slice(afterComma, lineEnd)) ? lineEnd : afterComma;
  if (comma === null) edits.push({ start: last.end, end: last.end, text: "," });
  const lines = additions.map((addition) => `${indent}${entry(indent, addition)}`);
  edits.push({ start: at, end: at, text: `\n${lines.join(",\n")}${comma === null ? "" : ","}` });
}

/** The keys an object literal writes, by name, and whether it has keys whose name is unknown. */
function writtenKeys(object: ObjectExpression): {
  readonly props: ReadonlyMap<string, Expression>;
  readonly computed: boolean;
} {
  const props = new Map<string, Expression>();
  let computed = false;
  for (const prop of object.properties) {
    if (prop.type === "SpreadElement") continue;
    let key: string | undefined;
    if (!prop.computed && prop.key.type === "Identifier") key = prop.key.name;
    else if (!prop.computed && prop.key.type === "Literal") key = String(prop.key.value);
    if (key === undefined || prop.kind !== "init" || prop.method) computed = true;
    else props.set(key, prop.value);
  }
  return { props, computed };
}

/** Where a value is: its dotted path, and its current value. */
interface At {
  readonly path: readonly string[];
  readonly current: unknown;
}

/** The edit of the value `written` to `value`, which differs from it. */
function replaceValue(ctx: MergeContext, written: Expression, value: unknown, at: At): void {
  const node = unwrap(written);
  if (typeof value === "string") {
    if (!isStringLiteral(node))
      refuse(ctx, at.path, `is written as ${node.type}, not a string literal`);
    const opening = ctx.code[node.start];
    const quote = opening === "'" || opening === "`" ? opening : '"';
    ctx.edits.push({ start: node.start, end: node.end, text: quoted(value, quote) });
    return;
  }
  if (Array.isArray(value)) {
    const literals =
      node.type === "ArrayExpression" &&
      node.elements.every(
        (item) => item !== null && item.type !== "SpreadElement" && isStringLiteral(item),
      );
    if (!literals)
      refuse(ctx, at.path, `is written as ${node.type}, not a list of string literals`);
    const text = renderValue(value, lineIndent(ctx.code, node.start), ctx.style);
    ctx.edits.push({ start: node.start, end: node.end, text });
    return;
  }
  if (!isObj(value)) refuse(ctx, at.path, "is imported as no message");
  if (node.type !== "ObjectExpression") {
    refuse(ctx, at.path, `is written as ${node.type}, not an object literal`);
  }
  mergeObject(ctx, node, value, at);
}

/** The edits that bring `object` (whose value is `at.current`) to hold `imported`. */
function mergeObject(
  ctx: MergeContext,
  object: ObjectExpression,
  imported: Record<string, unknown>,
  at: At,
): void {
  const { props, computed } = writtenKeys(object);
  const additions: (readonly [string, unknown])[] = [];
  for (const [key, value] of Object.entries(imported)) {
    const current = isObj(at.current) ? at.current[key] : undefined;
    // Unchanged, whatever its form (a spread or a constant gives it): left as written.
    if (deepEqual(value, current)) continue;
    const path = [...at.path, key];
    const written = props.get(key);
    if (written !== undefined) replaceValue(ctx, written, value, { path, current });
    else if (computed)
      refuse(ctx, path, "is not a key the object writes, and it has computed keys");
    else additions.push([key, value]);
  }
  if (additions.length > 0) addKeys(ctx, object, additions);
}

/** The file's quote (its first string literal's) and indent unit. */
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
  return { quote, unit };
}

/**
 * `imported` merged into the words object `object` of the language file `code`: each key that
 * differs from `current` (the file's words as they evaluate) gets its string literal replaced, each
 * key the file lacks is added after its last one, and keys the import lacks stay.
 *
 * @param input - The file (`code`, `file` for messages), its words object, its words' current value,
 *   and the imported words.
 * @returns The new source.
 * @throws When a changed key is not a literal (a constant, a call, a template with expressions), or
 *   a new key's place is unknown (the object has computed keys).
 */
export function mergeWords(input: {
  readonly code: string;
  readonly file: string;
  readonly object: ObjectExpression;
  readonly current: unknown;
  readonly imported: Record<string, unknown>;
}): string {
  const { code, file, object } = input;
  const ctx: MergeContext = { code, file, style: styleOf(code, object), edits: [] };
  mergeObject(ctx, object, input.imported, { path: [], current: input.current });
  // Last first; at one offset, the edit made first ends up first.
  const ordered = ctx.edits
    .map((edit, at) => ({ edit, at }))
    .toSorted((left, right) => right.edit.start - left.edit.start || right.at - left.at);
  let out = code;
  for (const { edit } of ordered)
    out = `${out.slice(0, edit.start)}${edit.text}${out.slice(edit.end)}`;
  return out;
}
