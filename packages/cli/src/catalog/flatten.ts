import { isArr, isObj } from "@typedintl/shared";
import type { CatalogLeaf } from "./catalog.js";
import type { ParsedValueNode } from "./value-tree.js";

export interface MutableLocaleCatalog {
  readonly locale: string;
  readonly files: string[];
  readonly leaves: Map<string, CatalogLeaf>;
  readonly containers: Set<string>;
  readonly listPaths: Set<string>;
  readonly arrayMapPaths: Set<string>;
  readonly mapPaths: Set<string>;
}

/** A position in a catalog file. */
export interface CatalogPosition {
  /** Catalog file, relative to the project root. */
  readonly file: string;
  /** 1-based line. */
  readonly line: number;
  /** 1-based column. */
  readonly column: number;
}

/**
 * One key defined twice for a locale: a key written twice in one object literal, a dotted key next
 * to the nested one (`"a.b"` and `{ "a": { "b" } }`), or two catalog files for the same namespace. The later
 * definition (`file`/`line`/`column`) replaces the earlier one (`previous`).
 */
export interface CatalogDuplicateKey extends CatalogPosition {
  /** Locale of the catalog. */
  readonly locale: string;
  /** Full dotted key. */
  readonly key: string;
  /** The definition that was replaced. */
  readonly previous: CatalogPosition;
  /**
   * Set when the key lies where a deeper namespace of the locale is (the key `payment.title` of
   * `checkout` beside the namespace `checkout.payment`): nothing is replaced, but an exchange file
   * cannot tell their words apart. `previous` is then that namespace's file.
   */
  readonly namespace?: string | undefined;
  /**
   * With `namespace`: the key collides at runtime, where namespaces merge into one tree (a message
   * where the other has words, or below one of its messages), so whichever loads last wins. Keys
   * beside each other both survive.
   */
  readonly collides?: boolean | undefined;
}

/** Where a flattened catalog tree is written: the source file and the catalog being built. */
export interface FlattenContext {
  readonly file: string;
  readonly target: MutableLocaleCatalog;
  /** Receives keys defined twice; unset, the later definition replaces the earlier silently. */
  readonly onDuplicate?: ((duplicate: CatalogDuplicateKey) => void) | undefined;
  /**
   * Keys already used by another catalog (another locale's): a leaf reuses that string, so
   * comparing keys across locales compares references instead of characters.
   */
  readonly keys?: Map<string, string> | undefined;
}

/**
 * The one key a nested catalog cannot hold: assigned, it sets the object's prototype. `constructor`
 * and `prototype` make own properties like any other key.
 */
const isWordKey = (key: string): boolean => key !== "__proto__";

const joinKey = (prefix: string, key: string): string =>
  prefix.length > 0 ? `${prefix}.${key}` : key;

function recordArrayContainer(
  prefix: string,
  items: readonly ParsedValueNode[],
  target: MutableLocaleCatalog,
): void {
  if (prefix.length === 0) return;
  target.containers.add(prefix);
  if (items.every((item) => item.kind === "string")) target.listPaths.add(prefix);
  if (items.length > 0 && items.every((item) => item.kind === "object")) {
    target.arrayMapPaths.add(prefix);
  }
}

function recordObjectContainer(
  prefix: string,
  entries: ReadonlyMap<string, ParsedValueNode>,
  target: MutableLocaleCatalog,
): void {
  if (prefix.length === 0) return;
  target.containers.add(prefix);
  if (entries.size === 0) return;
  for (const child of entries.values()) {
    if (child.kind !== "string") return;
  }
  target.mapPaths.add(prefix);
}

/** `key`, or the equal string `keys` already holds (recorded when it holds none). */
function internKey(keys: Map<string, string> | undefined, key: string): string {
  if (keys === undefined) return key;
  const known = keys.get(key);
  if (known !== undefined) return known;
  keys.set(key, key);
  return key;
}

/** Flatten a parsed catalog tree into dotted-key leaves and container metadata. */
export function flattenCatalogNode(
  node: ParsedValueNode,
  prefix: string,
  context: FlattenContext,
  inArray = false,
): void {
  const { file, target } = context;
  if (node.kind === "string") {
    if (prefix.length > 0) {
      const key = internKey(context.keys, prefix);
      const previous = context.onDuplicate ? target.leaves.get(key) : undefined;
      if (previous !== undefined) {
        context.onDuplicate?.({
          locale: target.locale,
          key,
          file,
          line: node.line,
          column: node.column,
          previous: { file: previous.file, line: previous.line, column: previous.column },
        });
      }
      target.leaves.set(key, {
        value: node.value,
        file,
        line: node.line,
        column: node.column,
        ...(inArray ? { isArrayItem: true } : {}),
      });
    }
    return;
  }

  if (node.kind === "array") {
    recordArrayContainer(prefix, node.value, target);
    for (const [index, item] of node.value.entries()) {
      const nextKey = prefix.length > 0 ? `${prefix}.${index}` : String(index);
      flattenCatalogNode(item, nextKey, context, true);
    }
    return;
  }

  recordObjectContainer(prefix, node.value, target);
  for (const duplicate of node.duplicates ?? []) {
    context.onDuplicate?.({
      locale: target.locale,
      key: joinKey(prefix, duplicate.key),
      file,
      line: duplicate.line,
      column: duplicate.column,
      previous: { file, line: duplicate.previousLine, column: duplicate.previousColumn },
    });
  }
  for (const [key, child] of node.value) {
    flattenCatalogNode(child, joinKey(prefix, key), context, inArray);
  }
}

/** Flatten a nested catalog object or array into dotted key-value string entries. */
export function flattenMessages(
  input: Record<string, unknown>,
  prefix = "",
  out: Record<string, string> = {},
): Record<string, string> {
  for (const [k, v] of Object.entries(input)) {
    const key = prefix.length > 0 ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      out[key] = v;
    } else if (isArr(v)) {
      for (const [i, el] of v.entries()) {
        const arrKey = `${key}.${i}`;
        if (typeof el === "string") {
          out[arrKey] = el;
        } else if (isObj(el)) {
          flattenMessages(el, arrKey, out);
        }
      }
    } else if (isObj(v)) {
      flattenMessages(v, key, out);
    }
  }
  return out;
}

function finalizeUnflatten(node: Record<string, unknown>): Record<string, unknown> | unknown[] {
  const keys = Object.keys(node);
  const allIndices = keys.length > 0 && keys.every((k, i) => k === String(i));
  if (allIndices) {
    return keys.map((k) => {
      const child = node[k];
      return isObj(child) ? finalizeUnflatten(child) : child;
    });
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (isWordKey(k)) {
      const child = node[k];
      out[k] = isObj(child) ? finalizeUnflatten(child) : child;
    }
  }
  return out;
}

/** The keys `a` and `a.b`: one would replace the other when nested. */
function conflictError(message: string, nested: string): Error {
  return new Error(
    `The keys "${message}" and "${nested}" conflict: "${message}" is a message and also holds "${nested}", so one would be lost. Rename one of them.`,
  );
}

/**
 * Write `value` at `parts` (all safe keys), creating plain objects: a numeric segment is an object
 * key like any other (`status.404`), never an array index, so no sparse array appears.
 *
 * @throws When a message is on the way (`a` then `a.b`), or an object is at the end (`a.b` then
 * `a`): nesting would lose one of them.
 */
function setPath(
  root: Record<string, unknown>,
  parts: readonly string[],
  value: string,
  leaves: Map<string, string>,
): void {
  let node = root;
  const last = parts.length - 1;
  for (const [index, part] of parts.entries()) {
    const existing = Object.hasOwn(node, part) ? node[part] : undefined;
    const path = parts.slice(0, index + 1).join(".");
    if (index === last) {
      if (isObj(existing)) {
        const nested = [...leaves.keys()].find((key) => key.startsWith(`${path}.`)) ?? path;
        throw conflictError(leaves.get(path) ?? path, leaves.get(nested) ?? nested);
      }
      node[part] = value;
      return;
    }
    if (typeof existing === "string") {
      throw conflictError(leaves.get(path) ?? path, parts.join("."));
    }
    if (isObj(existing)) {
      node = existing;
    } else {
      const child: Record<string, unknown> = {};
      node[part] = child;
      node = child;
    }
  }
}

/**
 * Reconstruct a nested catalog object from dotted keys safely. An object whose keys are exactly
 * `0` to `n - 1` becomes an array; other numeric keys (`status.404`) stay object keys.
 *
 * @param flat - Messages by dotted key.
 * @param splitKey - Splits a key into path segments. @default key.split(".")
 * @returns The nested catalog; `__proto__` keys are dropped.
 * @throws When one key is a message and the parent of another (`a` and `a.b`).
 */
export function unflattenMessages(
  flat: Record<string, string>,
  splitKey: (key: string) => readonly string[] = (key) => key.split("."),
): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  // Joined path -> the key as written, for conflict messages.
  const leaves = new Map<string, string>();
  for (const [fullKey, value] of Object.entries(flat)) {
    const parts = splitKey(fullKey);
    if (parts.length === 0 || parts.some((part) => !isWordKey(part))) continue;
    setPath(root, parts, value, leaves);
    leaves.set(parts.join("."), fullKey);
  }
  const finalized = finalizeUnflatten(root);
  return isObj(finalized) ? finalized : {};
}
