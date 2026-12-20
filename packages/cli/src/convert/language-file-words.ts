/**
 * Imported words made ready for a language file: put in the default locale's shape, without the keys
 * it lacks, lists completed, and merged into the file (or a new file written).
 */

import { isObj } from "@typedintl/shared";
import { parseModuleCatalog } from "../catalog/catalog.js";
import { topLevelConsts, wordsExpression } from "../catalog/namespace-module.js";
import { localeSpecifier } from "../project/locale-imports.js";
import { isMissingFile } from "../project/source-provider.js";
import type { SourceProvider } from "../types.js";
import { mergeWords, removeWords, withoutProtoKeys } from "./merge-words.js";
import { parse } from "./namespaces/ast.js";
import { languageFile } from "./namespaces/catalogs.js";

const JS_EXT_RE = /\.[cm]?js$/iu;
const INDEX_RE = /^(?:0|[1-9]\d*)$/u;
type ParsedValueNode = ReturnType<typeof parseModuleCatalog>;

/** The plain value of a catalog tree. */
export function plainValue(node: ParsedValueNode): unknown {
  if (node.kind === "string") return node.value;
  if (node.kind === "array") return node.value.map((item) => plainValue(item));
  return Object.fromEntries([...node.value].map(([key, child]) => [key, plainValue(child)]));
}

/** The dotted keys of the messages left in `words`. */
export function leafKeys(words: unknown, prefix = ""): string[] {
  if (!isObj(words) && !Array.isArray(words)) return prefix === "" ? [] : [prefix];
  const entries = Array.isArray(words) ? [...words.entries()] : Object.entries(words);
  return entries.flatMap(([key, value]) =>
    leafKeys(value, prefix === "" ? String(key) : `${prefix}.${key}`),
  );
}

/** A planned language file: its new source, and whether it differs from what is there. */
export interface PlannedFile {
  readonly content: string;
  readonly changed: boolean;
  /** Lists the import translates only in part and the file cannot complete: left out (dotted). */
  readonly partial: readonly string[];
  /** Keys removed from the file, each as its path below the file's words. */
  readonly removed: readonly (readonly string[])[];
  /**
   * Keys left below an object the branch removed: the target added them since the base (dotted,
   * with the namespace).
   */
  readonly kept: readonly string[];
}

/** The file's source, or `undefined` when it does not exist. Any other read failure throws. */
async function readExisting(sources: SourceProvider, file: string): Promise<string | undefined> {
  try {
    return await sources.readFile(file);
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read ${file} (${reason}): fix that, then import again.`, {
      cause: error,
    });
  }
}

const joinKey = (prefix: string, key: string): string => (prefix === "" ? key : `${prefix}.${key}`);

/**
 * `words` with each list that misses items (an import of some of its items: `steps.0` and
 * `steps.2`) completed from `current`, the file's words. A list `current` cannot complete is left
 * out, its key added to `partial`: written with gaps, it would not be a list.
 */
function completeLists(words: unknown, current: unknown, key: string, partial: string[]): unknown {
  if (Array.isArray(words)) {
    const items: readonly unknown[] = words;
    const known: readonly unknown[] | undefined = Array.isArray(current) ? current : undefined;
    const list: unknown[] = [];
    for (let at = 0; at < items.length; at++) {
      const item = Object.hasOwn(items, at) ? items[at] : known?.[at];
      if (item === undefined) {
        partial.push(key);
        return undefined;
      }
      list.push(completeLists(item, known?.[at], joinKey(key, String(at)), partial));
    }
    return list.includes(undefined) ? undefined : list;
  }
  if (!isObj(words)) return words;
  const out: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(words)) {
    const below = isObj(current) ? current[name] : undefined;
    const value = completeLists(item, below, joinKey(key, name), partial);
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/**
 * The language file `file` with `words` imported: an existing file has them merged in key by key
 * (see {@link mergeWords}), a new one is written in the form of its role.
 */
export async function languageFileWith(
  sources: SourceProvider,
  file: string,
  words: Record<string, unknown>,
  role: {
    readonly main: boolean;
    readonly namespace: string;
    /** Keys to remove from an existing file, each a path below its words. */
    readonly remove?: readonly (readonly string[])[] | undefined;
    /** Objects the branch removed whole, each a path below the words: what is left there is kept. */
    readonly removedObjects?: readonly (readonly string[])[] | undefined;
  },
): Promise<PlannedFile> {
  const code = await readExisting(sources, file);
  const partial: string[] = [];
  if (code === undefined) {
    const complete = completeLists(words, undefined, role.namespace, partial);
    if (!isObj(complete) || Object.keys(complete).length === 0) {
      return { content: "", changed: false, partial, removed: [], kept: [] };
    }
    if (!role.main && JS_EXT_RE.test(file)) {
      throw new Error(
        `${file} would be a new JavaScript language file, and a language other than the main one is checked with \`satisfies TranslationOf\`, which only TypeScript has: name the catalogs pattern .ts, or create ${file} first.`,
      );
    }
    const content = languageFile(withoutProtoKeys(complete), {
      main: role.main,
      namespace: role.namespace,
      specifier: localeSpecifier(role.namespace),
    });
    return { content, changed: true, partial, removed: [], kept: [] };
  }
  const parsed = parse(file, code);
  if (!parsed.ok) throw new Error(`${file} does not parse: fix it, then import again.`);
  const object = wordsExpression(parsed.program);
  if (object?.type !== "ObjectExpression") {
    throw new Error(
      `Cannot find the words of ${file}: a language file holds them in an object literal, as the argument of defineMessages(...) or its default export (or a top-level const either names). It was left as is.`,
    );
  }
  const current = plainValue(parseModuleCatalog(file, code));
  const consts = topLevelConsts(parsed.program);
  const complete = completeLists(words, current, role.namespace, partial);
  const imported = isObj(complete) ? complete : {};
  const merged = mergeWords({ code, file, object, consts, current, imported });
  const { content, removed } = withRemoved(file, merged, role.remove ?? []);
  if (content !== code && !parse(file, content).ok) {
    throw new Error(
      `${file} would not parse after the import, so nothing was written. Edit it by hand, and report the import.`,
    );
  }
  const kept = keptBelow(file, content, role.namespace, role.removedObjects ?? []);
  return { content, changed: content !== code, partial, removed, kept };
}

/** The keys `content` still holds below `objects` (removed by the branch): the target added them. */
function keptBelow(
  file: string,
  content: string,
  namespace: string,
  objects: readonly (readonly string[])[],
): string[] {
  if (objects.length === 0) return [];
  const after = plainValue(parseModuleCatalog(file, content));
  return objects.flatMap((path) => {
    const left = valueAt(after, path);
    return left === undefined ? [] : leafKeys(left, joinKey(namespace, path.join(".")));
  });
}

/** The value at `path` of `words`, if any. */
function valueAt(words: unknown, path: readonly string[]): unknown {
  let node = words;
  for (const segment of path) node = isObj(node) ? node[segment] : undefined;
  return node;
}

/** `code` without the keys `paths` name, removed after the import was merged in. */
function withRemoved(
  file: string,
  code: string,
  paths: readonly (readonly string[])[],
): { readonly content: string; readonly removed: readonly (readonly string[])[] } {
  if (paths.length === 0) return { content: code, removed: [] };
  const parsed = parse(file, code);
  const object = parsed.ok ? wordsExpression(parsed.program) : undefined;
  if (object?.type !== "ObjectExpression" || !parsed.ok)
    throw new Error(`${file} does not parse after the import.`);
  const consts = topLevelConsts(parsed.program);
  const result = removeWords({ code, file, object, consts, paths });
  return { content: result.code, removed: result.removed };
}

/** `put` `item` at `key` of `target`: two objects merge (the later value wins), else it replaces. */
function put(target: Record<string, unknown>, key: string, item: unknown): void {
  const existing = Object.hasOwn(target, key) ? target[key] : undefined;
  if (isObj(existing) && isObj(item)) {
    const merged = { ...existing };
    for (const [name, value] of Object.entries(item)) put(merged, name, value);
    target[key] = merged;
  } else {
    target[key] = item;
  }
}

/**
 * Imported words in the shape of the default locale's (`shape`): an exchange file keeps no shape,
 * so a list of the default locale arrives as an object keyed by index (`steps.0`, `steps.2`) and an
 * object keyed `0`, `1` arrives as a list. A dotted key (`"checkout.title"`, flat JSON) is nested
 * where the default locale nests it.
 */
export function shaped(value: unknown, shape: unknown): unknown {
  if (Array.isArray(shape)) {
    const list: readonly unknown[] = shape;
    if (Array.isArray(value)) {
      const items: readonly unknown[] = value;
      // `map` keeps the gaps of a list imported in part.
      return items.map((item, at) => shaped(item, list[at]));
    }
    if (!isObj(value)) return value;
    const entries = Object.entries(value);
    if (entries.length === 0 || !entries.every(([key]) => INDEX_RE.test(key))) return value;
    const items: unknown[] = [];
    for (const [key, item] of entries) items[Number(key)] = shaped(item, list[Number(key)]);
    return items;
  }
  if (!isObj(shape)) return value;
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    return Object.fromEntries(items.map((item, at) => [String(at), shaped(item, shape[at])]));
  }
  if (!isObj(value)) return value;
  const nested: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const dot = key.indexOf(".");
    const head = key.slice(0, dot);
    if (dot > 0 && !Object.hasOwn(shape, key) && Object.hasOwn(shape, head)) {
      put(nested, head, { [key.slice(dot + 1)]: item });
    } else {
      put(nested, key, item);
    }
  }
  return Object.fromEntries(
    Object.entries(nested).map(([key, item]) => [
      key,
      shaped(item, Object.hasOwn(shape, key) ? shape[key] : undefined),
    ]),
  );
}

/** `value` without the keys `shape` lacks (dotted below `key`, added to `extra`). */
export function withoutExtra(
  value: unknown,
  shape: unknown,
  key: string,
  extra: string[],
): unknown {
  if (!isObj(value) || !isObj(shape)) return value;
  const out: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(value)) {
    if (Object.hasOwn(shape, name))
      out[name] = withoutExtra(item, shape[name], joinKey(key, name), extra);
    else extra.push(...leafKeys(item, joinKey(key, name)));
  }
  return out;
}
