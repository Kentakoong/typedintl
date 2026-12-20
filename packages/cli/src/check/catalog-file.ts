import { readFileSync } from "node:fs";
import { isSafeKey } from "@typedintl/shared";
import {
  MAX_CATALOG_DEPTH,
  type NotWords,
  readModuleCatalog,
  type UnresolvedCatalogValue,
  type UnsafeCatalogKey,
} from "../catalog/catalog.js";
import type { ParsedValueNode } from "../catalog/value-tree.js";

/** A value of a catalog's words: a string, a list, or an object of them. */
export type CatalogValue = string | readonly CatalogValue[] | CatalogWords;

/** A catalog's words, as {@link readCatalogFile} reads them. */
export interface CatalogWords {
  readonly [key: string]: CatalogValue;
}

/** One catalog file, as {@link readCatalogFile} reads it. */
export interface CatalogFile {
  /** The words as written: objects, lists and strings, the keys in source order. */
  readonly words: CatalogWords;
  /** Every string by its dotted key (`steps.0.label`), as `loadCatalogs` and `check` key them. */
  readonly messages: ReadonlyMap<string, string>;
}

const JSON_FILE_RE = /\.json$/iu;
const NOT_A_CATALOG =
  "exports no catalog object (export default { ... }, or defineMessages({ ... }))";

const TOO_DEEP = `nested deeper than ${MAX_CATALOG_DEPTH} levels, more than typedintl reads`;
const unsafeKey = (key: string): string =>
  `the key "${key}" names a part of every object, not a word`;

type ObjectNode = Extract<ParsedValueNode, { kind: "object" }>;

/** A parsed module object as plain words. */
function objectWords(node: ObjectNode, file: string, depth: number): CatalogWords {
  return Object.fromEntries(
    [...node.value].map(([key, child]) => [key, wordsOf(child, file, depth + 1)]),
  );
}

/** A parsed module value as plain words. */
function wordsOf(node: ParsedValueNode, file: string, depth: number): CatalogValue {
  if (node.kind === "string") return node.value;
  if (depth > MAX_CATALOG_DEPTH) {
    throw new SyntaxError(`${file}:${node.line}:${node.column}: ${TOO_DEEP}`);
  }
  if (node.kind === "array") return node.value.map((item) => wordsOf(item, file, depth + 1));
  return objectWords(node, file, depth);
}

/** A JSON object as words; `where` names its key path in errors. */
function jsonObject(value: object, file: string, where: string, depth: number): CatalogWords {
  return Object.fromEntries(
    Object.entries(value).map(([key, child]: [string, unknown]) => {
      const path = where === "" ? key : `${where}.${key}`;
      if (!isSafeKey(key)) throw new SyntaxError(`${file}: ${path}: ${unsafeKey(key)}`);
      return [key, jsonWords(child, file, path, depth + 1)];
    }),
  );
}

/** A JSON value as words; `where` names its key path in errors. */
function jsonWords(value: unknown, file: string, where: string, depth: number): CatalogValue {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && depth > MAX_CATALOG_DEPTH) {
    throw new SyntaxError(`${file}: ${where}: ${TOO_DEEP}`);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown, index) =>
      jsonWords(item, file, `${where}.${index}`, depth + 1),
    );
  }
  if (typeof value === "object" && value !== null) return jsonObject(value, file, where, depth);
  throw new SyntaxError(
    `${file}: ${where}: a value is a string, a list or an object, not ${value === null ? "null" : typeof value}`,
  );
}

/** The strings of `value` by dotted key, into `out`. */
function collectMessages(value: CatalogValue, prefix: string, out: Map<string, string>): void {
  if (typeof value === "string") {
    if (prefix.length > 0) out.set(prefix, value);
    return;
  }
  const entries: [string, CatalogValue][] = Array.isArray(value)
    ? value.map((item: CatalogValue, index) => [String(index), item])
    : Object.entries(value);
  for (const [key, child] of entries) {
    collectMessages(child, prefix.length > 0 ? `${prefix}.${key}` : key, out);
  }
}

/** A number field of a thrown value, if it has one. */
function numberField(error: unknown, name: string): number | undefined {
  if (typeof error !== "object" || error === null || !(name in error)) return undefined;
  const value: unknown = Reflect.get(error, name);
  return typeof value === "number" ? value : undefined;
}

/** What a value that is not words is, for an error. */
const notWordsReason = ({ kind, what }: NotWords): string =>
  kind === "cycle"
    ? `a constant that refers to itself ("${what}"), which cannot be read`
    : `${what}, not words`;

/** Throws on the first thing reading the module skipped, earliest in the file first. */
function throwOnSkipped(
  file: string,
  unresolved: readonly UnresolvedCatalogValue[],
  unsafeKeys: readonly UnsafeCatalogKey[],
  notWords: readonly NotWords[],
): void {
  const skipped = [
    ...unresolved.map((value) => ({
      ...value,
      reason: `a value typedintl cannot read without running the file (${value.reason})`,
    })),
    ...unsafeKeys.map((key) => ({ ...key, reason: unsafeKey(key.key) })),
    ...notWords.map((value) => ({ ...value, reason: notWordsReason(value) })),
  ].toSorted((first, second) => first.line - second.line || first.column - second.column);
  const [first] = skipped;
  if (first !== undefined) {
    throw new SyntaxError(`${file}:${first.line}:${first.column}: ${first.reason}`);
  }
}

/** The words of a module's source, read as `check` reads a catalog module. */
function moduleWords(file: string, source: string): CatalogWords {
  const unresolved: UnresolvedCatalogValue[] = [];
  const unsafeKeys: UnsafeCatalogKey[] = [];
  const notWords: NotWords[] = [];
  let root: ParsedValueNode | undefined;
  try {
    root = readModuleCatalog(file, source, { unresolved, unsafeKeys, notWords });
  } catch (error) {
    const line = numberField(error, "line");
    const column = numberField(error, "column");
    const where = line !== undefined && column !== undefined ? `:${line}:${column}` : "";
    const reason = error instanceof Error ? error.message : String(error);
    throw new SyntaxError(`${file}${where}: ${reason}`, { cause: error });
  }
  throwOnSkipped(file, unresolved, unsafeKeys, notWords);
  if (root?.kind !== "object") throw new SyntaxError(`${file}: ${NOT_A_CATALOG}`);
  return objectWords(root, file, 0);
}

/** The words of a JSON file's text. */
function jsonFileWords(file: string, text: string): CatalogWords {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SyntaxError(`${file}: ${reason}`, { cause: error });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new SyntaxError(`${file}: holds no catalog object`);
  }
  return jsonObject(parsed, file, "", 0);
}

/**
 * Read one catalog file synchronously, without running it: a language file's default export
 * (`defineMessages({ ... })`, `{ ... } satisfies TranslationOf<typeof ns>`), read as `typedintl
 * check` reads it, or a `.json` file's object. It reads any file, inside a typedintl project or
 * not, for tests and scripts: a fixture, a staged blob, another service's copy. Use `loadCatalogs`
 * to read a whole project the way its config lays it out.
 *
 * @param file - The file. It is read from disk unless `source` is given, picks the dialect, and
 *   names the file in errors.
 * @param source - The file's text, when the caller already holds it.
 * @returns Its words, and every string by dotted key.
 * @throws SyntaxError, naming the file and the place: when it does not parse, exports no object,
 *   holds a value that only running it gives (a call, an import, a template with values) or a
 *   value that is not words (a function, a class, a number, a boolean, `null`), or has a key that
 *   names a part of every object (`__proto__`, `constructor`, `prototype`), or nests deeper than
 *   the runtime reads.
 * @example
 * ```ts
 * const { messages } = readCatalogFile("locales/checkout/de.ts");
 * messages.get("steps.cart.title"); // "Warenkorb"
 * ```
 */
export function readCatalogFile(file: string, source?: string): CatalogFile {
  const text = source ?? readFileSync(file, "utf8");
  const words = JSON_FILE_RE.test(file) ? jsonFileWords(file, text) : moduleWords(file, text);
  const messages = new Map<string, string>();
  collectMessages(words, "", messages);
  return { words, messages };
}
