import { MagicString } from "magic-string";
import type { Expression, Node, ObjectExpression } from "oxc-parser";
import { keyName, parse } from "./ast.js";

const BOM = "\uFEFF";
const INDENT_RE = /^[ \t]*/u;
const INDENT_UNIT_RE = /\n([ \t]+)"/u;
const SPACES_RE = /[ \t]/u;
const LINE_END_RE = /^[ \t]*\r?\n/u;

/**
 * A JSON file edited in place: only the members an edit names change, the rest of the text
 * (indent, key order, line endings, the final newline) stays as written. The text is parsed as
 * the expression `(<json>)`, so offsets are one past the file's (its byte-order mark aside).
 */
export class JsonEdit {
  private readonly edit: MagicString;
  private readonly bom: string;
  /** The parsed top-level value, when it is an object. */
  readonly root: ObjectExpression | undefined;
  private readonly unit: string;
  private readonly eol: string;

  private constructor(text: string) {
    this.bom = text.startsWith(BOM) ? BOM : "";
    const code = `(${text.slice(this.bom.length)})`;
    this.edit = new MagicString(code);
    const { program, ok } = parse("file.ts", code);
    const statement = program.body[0];
    const value =
      ok && statement?.type === "ExpressionStatement" ? unparen(statement.expression) : undefined;
    this.root = value?.type === "ObjectExpression" ? value : undefined;
    this.unit = INDENT_UNIT_RE.exec(code)?.[1] ?? "  ";
    this.eol = code.includes("\r\n") ? "\r\n" : "\n";
  }

  /**
   * Read `text` for editing.
   *
   * @param text - The JSON file's text.
   * @returns The editor; its `root` is `undefined` when the text is no JSON object.
   */
  static of(text: string): JsonEdit {
    return new JsonEdit(text);
  }

  /** The source with the parentheses the parse added. */
  get code(): string {
    return this.edit.original;
  }

  /** The text with every edit. */
  toString(): string {
    return `${this.bom}${this.edit.toString().slice(1, -1)}`;
  }

  /** Whether any edit was made. */
  get changed(): boolean {
    return this.edit.hasChanged();
  }

  /** The member `name` of `object`, if it has it. */
  member(object: ObjectExpression, name: string) {
    for (const property of object.properties) {
      if (property.type === "Property" && !property.computed && keyName(property.key) === name) {
        return property;
      }
    }
    return undefined;
  }

  /** The JSON value of a node, as written. */
  valueOf(node: Node): unknown {
    try {
      return JSON.parse(this.code.slice(node.start, node.end));
    } catch {
      return undefined;
    }
  }

  /** Replace a value with `value`: an object over several lines in a file written so, else on one. */
  replace(node: Node, value: unknown): void {
    const root = this.root;
    const spread =
      typeof value === "object" &&
      value !== null &&
      root !== undefined &&
      this.code.slice(root.start, root.end).includes("\n");
    const text = spread ? this.format(value, this.indentAt(node.start)) : inline(value);
    this.edit.overwrite(node.start, node.end, text);
  }

  /**
   * Set `object[name]` to `value`: in place when it has the member, else as its last member,
   * written in the object's layout (one member per line, or all on one line).
   *
   * @param object - The object.
   * @param name - The member.
   * @param value - Its JSON value.
   */
  set(object: ObjectExpression, name: string, value: unknown): void {
    const found = this.member(object, name);
    if (found !== undefined) {
      if (JSON.stringify(this.valueOf(found.value)) !== JSON.stringify(value)) {
        this.replace(found.value, value);
      }
      return;
    }
    const code = this.code;
    const last = object.properties.at(-1);
    const objectIndent = this.indentAt(object.start);
    if (last === undefined) {
      const inner = `${objectIndent}${this.unit}`;
      const text = `{${this.eol}${inner}${JSON.stringify(name)}: ${this.format(value, inner)}${this.eol}${objectIndent}}`;
      this.edit.overwrite(object.start, object.end, text);
      return;
    }
    const multiline = code.slice(object.start, last.start).includes("\n");
    const indent = multiline ? this.indentAt(last.start) : objectIndent;
    const separator = multiline ? `,${this.eol}${indent}` : ", ";
    this.edit.appendLeft(
      last.end,
      `${separator}${JSON.stringify(name)}: ${multiline ? this.format(value, indent) : inline(value)}`,
    );
  }

  /**
   * Remove members of an object or elements of an array, with their commas and, for one on lines
   * of its own, those lines. No trailing comma is left.
   *
   * @param items - The list (object properties or array elements).
   * @param gone - Positions to remove.
   */
  removeItems(items: readonly Node[], gone: ReadonlySet<number>): void {
    const first = items[0];
    const last = items.at(-1);
    if (gone.size === 0 || first === undefined || last === undefined) return;
    if (this.code.slice(first.start, last.end).includes("\n")) this.removeLines(items, gone);
    else this.removeInline(items, gone);
  }

  /** {@link removeItems} of a list on one line: each goes with the separator before it. */
  private removeInline(items: readonly Node[], gone: ReadonlySet<number>): void {
    for (const [index, item] of items.entries()) {
      if (!gone.has(index)) continue;
      const previous = items.slice(0, index).findLast((_, at) => !gone.has(at));
      const next = items[index + 1];
      // The first kept one loses the separator after the removed ones before it.
      if (previous !== undefined) this.edit.remove(previous.end, item.end);
      else if (next === undefined) this.edit.remove(item.start, item.end);
      else this.edit.remove(item.start, next.start);
    }
  }

  /** {@link removeItems} of a list over several lines: each goes with its lines. */
  private removeLines(items: readonly Node[], gone: ReadonlySet<number>): void {
    const code = this.code;
    for (const [index, item] of items.entries()) {
      if (!gone.has(index)) continue;
      const start = code.lastIndexOf("\n", item.start - 1) + 1;
      let end = skipSpaces(code, item.end);
      if (code[end] === ",") end++;
      const rest = LINE_END_RE.exec(code.slice(end));
      this.edit.remove(start, end + (rest?.[0].length ?? 0));
    }
    const lastKept = items.findLast((_, index) => !gone.has(index));
    if (lastKept !== undefined && lastKept !== items.at(-1)) {
      const comma = skipSpaces(code, lastKept.end);
      if (code[comma] === ",") this.edit.remove(comma, comma + 1);
    }
  }

  /** `value` as JSON, an object over several lines at `indent` (the line its member starts). */
  private format(value: unknown, indent: string): string {
    const text = JSON.stringify(value, null, this.unit);
    return text.replaceAll("\n", `${this.eol}${indent}`);
  }

  /** The indent of the line holding `offset`. */
  private indentAt(offset: number): string {
    const code = this.code;
    const start = code.lastIndexOf("\n", offset - 1) + 1;
    return INDENT_RE.exec(code.slice(start))?.[0] ?? "";
  }
}

/** `value` as JSON on one line, spaced as people write it: `{ "a": [1, 2] }`. */
function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => inline(item)).join(", ")}]`;
  if (typeof value === "object" && value !== null) {
    const members = Object.entries(value).map(
      ([key, item]) => `${JSON.stringify(key)}: ${inline(item)}`,
    );
    return members.length === 0 ? "{}" : `{ ${members.join(", ")} }`;
  }
  return JSON.stringify(value);
}

function unparen(expression: Expression): Expression {
  let current = expression;
  while (current.type === "ParenthesizedExpression") current = current.expression;
  return current;
}

function skipSpaces(code: string, from: number): number {
  let at = from;
  while (at < code.length && SPACES_RE.test(code[at] ?? "")) at++;
  return at;
}
