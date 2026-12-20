/**
 * `typedintl import --base <ref>`: a three-way comparison of a branch's exchange file now, the
 * same file at the revision it forked from (read with git), and the target's language files. What
 * the branch changed is imported, what it removed is pruned, and a key both sides changed is a
 * conflict.
 */

import { execFile } from "node:child_process";
import { isObj } from "@typedintl/shared";

const MAX_FILE_BYTES = 64 * 1024 * 1024;
/** What git says when a revision has no such path. */
const NO_PATH_RE = /does not exist in|exists on disk, but not in/u;

/** How a key the target and the branch both changed is resolved. */
export type ConflictChoice = "ours" | "theirs" | "fail";

/** Where the base copy of the imported file is: a revision, and a path in it when given. */
export interface BaseSpec {
  readonly ref: string;
  /** From the repository root (`--base <ref>:<path>`); else `--in`'s own path is used. */
  readonly path?: string | undefined;
}

/**
 * `--base <ref>` or `--base <ref>:<path>`. A ref name cannot hold `:`, so the first one outside a
 * `@{...}` (a reflog date such as `HEAD@{2026-12-01 10:00:00}`) splits them.
 *
 * @param value - The option's value.
 * @returns The revision, and the path when given.
 * @throws When the path is empty or absolute (it is read from the repository root).
 */
export function parseBase(value: string): BaseSpec {
  let depth = 0;
  for (let at = 0; at < value.length; at++) {
    const char = value[at];
    if (char === "{" && value[at - 1] === "@") depth++;
    else if (char === "}" && depth > 0) depth--;
    else if (char === ":" && depth === 0) return withPath(value.slice(0, at), value.slice(at + 1));
  }
  return { ref: value };
}

/** A base spec with an explicit path, checked. */
function withPath(ref: string, file: string): BaseSpec {
  if (file.length === 0) {
    throw new Error(
      `--base "${ref}:" names no path: give the file's path from the repository root after the colon, or leave the colon out.`,
    );
  }
  if (/^(?:[/\\]|[A-Za-z]:)/u.test(file)) {
    throw new Error(
      `--base "${ref}:${file}" names an absolute path: give the file's path from the repository root.`,
    );
  }
  return { ref, path: file };
}

function git(
  root: string,
  args: readonly string[],
): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(
      "git",
      args,
      { cwd: root, encoding: "utf8", maxBuffer: MAX_FILE_BYTES, windowsHide: true },
      (error, stdout, stderr) => {
        resolve({ ok: error === null, out: stdout, err: stderr.trim() || (error?.message ?? "") });
      },
    );
  });
}

/**
 * A file's content at a git revision.
 *
 * @param root - The project's directory (absolute): git runs there.
 * @param ref - A branch, tag or commit.
 * @param file - From the repository root, or `./`-relative to `root`.
 * @returns Its content, or `undefined` when the revision has no such file (a new file: an empty
 *   base).
 * @throws When `ref` names no commit (a shallow clone may lack it), or git cannot read the file.
 */
export async function fileAtRef(
  root: string,
  ref: string,
  file: string,
): Promise<string | undefined> {
  const verified = ref.startsWith("-")
    ? undefined
    : await git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
  const commit = verified?.ok === true ? verified.out.trim() : "";
  if (commit.length === 0) {
    throw new Error(
      `--base "${ref}" names no commit here. Name a branch, tag or commit; in a shallow clone, fetch it first (git fetch --unshallow).`,
    );
  }
  const shown = await git(root, ["show", `${commit}:${file.replaceAll("\\", "/")}`]);
  if (shown.ok) return shown.out;
  if (NO_PATH_RE.test(shown.err)) return undefined;
  throw new Error(`Cannot read ${file} at "${ref}" with git (${shown.err.split("\n")[0] ?? ""}).`);
}

/** A message of a tree: its path (list items by index) and its text. */
interface Leaf {
  readonly path: readonly string[];
  readonly value: unknown;
}

/** Whether two values are the same words. */
const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

/**
 * Every message of `node` by its path (as JSON). A list is one value: its items are compared, taken
 * and conflict together, as an item's index means nothing once another item is added or removed.
 */
function leavesOf(
  node: unknown,
  prefix: readonly string[] = [],
  out = new Map<string, Leaf>(),
  atoms: ReadonlySet<string> = new Set(),
) {
  const key = JSON.stringify(prefix);
  if (!isObj(node) || atoms.has(key)) {
    if (prefix.length > 0) out.set(key, { path: prefix, value: node });
    return out;
  }
  for (const [name, item] of Object.entries(node)) leavesOf(item, [...prefix, name], out, atoms);
  return out;
}

const INDEX_RE = /^(?:0|[1-9]\d*)$/u;

/** Whether `value` is a list, or a list in part: an object keyed by index only. */
function listLike(value: unknown): boolean {
  if (Array.isArray(value)) return true;
  return isObj(value) && Object.keys(value).every((key) => INDEX_RE.test(key));
}

/**
 * The list a listed (untranslated) key is an item of, if any, as its path, and whether it is new.
 * The first number-like key below which the base or the target holds a list names an existing
 * list (a key such as `404` above it is an object's); else the last below which the branch holds
 * something list-like names a new one.
 */
function listOf(
  path: readonly string[],
  trees: { readonly base: unknown; readonly branch: unknown; readonly target: unknown },
): { readonly list: readonly string[]; readonly isNew: boolean } | undefined {
  let found: readonly string[] | undefined;
  for (const [at, segment] of path.entries()) {
    if (at === 0 || !INDEX_RE.test(segment)) continue;
    const list = path.slice(0, at);
    const before = valueAt(trees.base, list);
    const now = valueAt(trees.target, list);
    if (Array.isArray(before) || Array.isArray(now)) return { list, isNew: false };
    if (before === undefined && now === undefined && listLike(valueAt(trees.branch, list))) {
      found = list;
    }
  }
  return found === undefined ? undefined : { list: found, isNew: true };
}

/**
 * The lists the branch holds with an untranslated item, by JSON path: such a list arrives in part
 * (an index-keyed object, or a shorter list), so it is never split into items nor trimmed. A new
 * one (neither the base nor the target has it) maps to its length, counting the untranslated items.
 */
function partialLists(
  listed: readonly (readonly string[])[],
  trees: { readonly base: unknown; readonly branch: unknown; readonly target: unknown },
): Map<string, number | undefined> {
  const found = new Map<string, number | undefined>();
  for (const path of listed) {
    const owner = listOf(path, trees);
    if (owner === undefined) continue;
    const key = JSON.stringify(owner.list);
    if (!owner.isNew) {
      found.set(key, undefined);
      continue;
    }
    const index = Number(path[owner.list.length]) + 1;
    const known = found.get(key) ?? sparse(valueAt(trees.branch, owner.list)).length;
    found.set(key, Math.max(known, index));
  }
  return found;
}

/** A list in part as a sparse list: an index-keyed object's items at their index. */
function sparse(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    const list: readonly unknown[] = value;
    return [...list];
  }
  const items: unknown[] = [];
  for (const [at, item] of Object.entries(isObj(value) ? value : {})) items[Number(at)] = item;
  return items;
}

/** Whether the items a partial list translates are those the base list has at their index. */
function translatedAsBefore(partial: unknown, before: unknown): boolean {
  if (!Array.isArray(before)) return false;
  const entries = Array.isArray(partial)
    ? partial.map((item, at) => [String(at), item] as const)
    : Object.entries(isObj(partial) ? partial : {});
  return entries.every(([at, item]) => same(item, before[Number(at)]));
}

/** Set `value` at `path` of `root`, creating objects. */
function setAt(root: Record<string, unknown>, path: readonly string[], value: unknown): void {
  let node = root;
  for (const segment of path.slice(0, -1)) {
    const next = Object.hasOwn(node, segment) ? node[segment] : undefined;
    const child: Record<string, unknown> = isObj(next) ? next : {};
    node[segment] = child;
    node = child;
  }
  const last = path.at(-1);
  if (last !== undefined) node[last] = value;
}

/** The objects `base` holds that `current` lacks, topmost only, as paths. */
function removedContainers(current: unknown, base: unknown, prefix: readonly string[] = []) {
  const paths: string[][] = [];
  if (!isObj(current) || !isObj(base)) return paths;
  for (const [key, value] of Object.entries(base)) {
    const path = [...prefix, key];
    const now = Object.hasOwn(current, key) ? current[key] : undefined;
    if (now === undefined && isObj(value)) paths.push(path);
    else paths.push(...removedContainers(now, value, path));
  }
  return paths;
}

/** The messages of the three trees by path, and whether a conflict takes the branch's side. */
interface Trees {
  readonly base: ReadonlyMap<string, Leaf>;
  readonly branch: ReadonlyMap<string, Leaf>;
  /** Keys the branch lists untranslated, as paths: kept, not removed. */
  readonly listed: readonly (readonly string[])[];
  /**
   * Lists the branch holds with an untranslated item (JSON paths): one value, never taken. A new
   * one maps to its length.
   */
  readonly partial: ReadonlyMap<string, number | undefined>;
  readonly target: ReadonlyMap<string, Leaf>;
  readonly theirs: boolean;
}

/** Whether the branch lists `path`, or a key below it, untranslated. */
function listedAt(listed: Trees["listed"], path: readonly string[]): boolean {
  return listed.some(
    (item) => item.length >= path.length && path.every((key, at) => item[at] === key),
  );
}

/**
 * The messages the branch changed or added, nested. One is imported when the target still has the
 * base's text (or, like the base, lacks it); else, unless the target already has the branch's text,
 * it is a conflict: the target changed it, deleted it, or wrote it as another type.
 */
function changedLeaves(
  trees: Trees,
  conflicts: string[],
  partial: { readonly untranslated: string[]; readonly refused: string[] },
): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const [key, leaf] of trees.branch) {
    const before = trees.base.get(key)?.value;
    const now = trees.target.get(key)?.value;
    if (trees.partial.has(key)) {
      const length = trees.partial.get(key);
      if (length !== undefined) {
        // A new list in part: imported with its gaps, which the import leaves out and reports.
        const items = sparse(leaf.value);
        items.length = length;
        setAt(changed, leaf.path, items);
        continue;
      }
      if (translatedAsBefore(leaf.value, before)) continue;
      // Taking a list in part would lose its untranslated items: `theirs` refuses it.
      (trees.theirs ? partial.refused : partial.untranslated).push(dotted(leaf.path));
      continue;
    }
    if (same(before, leaf.value) || same(now, leaf.value)) continue;
    const conflict = !same(now, before);
    if (conflict) conflicts.push(dotted(leaf.path));
    if (!conflict || trees.theirs) setAt(changed, leaf.path, leaf.value);
  }
  return changed;
}

/**
 * The items past the end of each list `changed` imports, in the target's list: an import writes a
 * list item by item, so a shorter list loses these too.
 */
function trimmedItems(trees: Trees, changed: Record<string, unknown>): string[][] {
  const paths: string[][] = [];
  for (const leaf of trees.target.values()) {
    if (!Array.isArray(leaf.value)) continue;
    const imported = valueAt(changed, leaf.path);
    if (!Array.isArray(imported)) continue;
    for (let at = leaf.value.length - 1; at >= imported.length; at--) {
      paths.push([...leaf.path, String(at)]);
    }
  }
  return paths;
}

/** The value at `path` of `words`, if any. */
function valueAt(words: unknown, path: readonly string[]): unknown {
  let node = words;
  for (const segment of path) node = isObj(node) ? node[segment] : undefined;
  return node;
}

/** The messages the branch removed that the target still has, as paths. */
function removedLeaves(trees: Trees, conflicts: string[]): (readonly string[])[] {
  const remove: (readonly string[])[] = [];
  for (const [key, leaf] of trees.base) {
    const now = trees.target.get(key);
    if (trees.branch.has(key) || now === undefined || listedAt(trees.listed, leaf.path)) continue;
    const conflict = !same(now.value, leaf.value);
    if (conflict) conflicts.push(dotted(leaf.path));
    if (!conflict || trees.theirs) remove.push(leaf.path);
  }
  return remove;
}

/** What {@link sinceBase} found. */
export interface SinceBase {
  /** The messages to import, nested (a list whole). */
  readonly changed: Record<string, unknown>;
  /** The messages to remove (`prune` only), each as its path. */
  readonly remove: readonly (readonly string[])[];
  /** Objects and lists the branch removed whole, topmost only (`prune` only). */
  readonly removedObjects: readonly (readonly string[])[];
  /** Keys the target and the branch both changed (dotted), with how each was resolved. */
  readonly conflicts: readonly string[];
  /**
   * Lists the branch changed but holds with an untranslated item, under `theirs` (dotted): not
   * taken, as a list in part would lose items.
   */
  readonly refused: readonly string[];
  /**
   * Lists the branch changed but holds with an untranslated item, under `fail` or `ours` (dotted):
   * a conflict of their own, as translating them, or `theirs`, resolves it.
   */
  readonly untranslatedLists: readonly string[];
}

const dotted = (path: readonly string[]): string => path.join(".");

/**
 * What the branch changed since the base, against the target. A message the branch changed (or
 * added) is imported unless the target already has the branch's text; one it removed is pruned
 * unless the target no longer has it. A message the target changed too (to other text) is a
 * conflict: `theirs` takes the branch's side, `ours` keeps the target's, `fail` lists them.
 *
 * @param input - The three trees (nested by namespace), and the options.
 * @returns What to import and remove, and the conflicts.
 */
export function sinceBase(input: {
  readonly base: unknown;
  readonly branch: unknown;
  /**
   * Keys the branch's file lists without a translation to import (paths, nested like the trees):
   * a fuzzy or empty PO entry, an XLIFF unit to translate or review, a `null` JSON value. They are
   * no removed keys.
   */
  readonly listed?: readonly (readonly string[])[] | undefined;
  readonly target: unknown;
  readonly prune: boolean;
  readonly onConflict: ConflictChoice;
}): SinceBase {
  const listed = input.listed ?? [];
  const partial = partialLists(listed, input);
  const trees: Trees = {
    base: leavesOf(input.base),
    branch: leavesOf(input.branch, [], new Map(), new Set(partial.keys())),
    listed,
    partial,
    target: leavesOf(input.target),
    theirs: input.onConflict === "theirs",
  };
  const conflicts: string[] = [];
  const refused: string[] = [];
  const untranslatedLists: string[] = [];
  const changed = changedLeaves(trees, conflicts, { untranslated: untranslatedLists, refused });
  const remove = [
    ...(input.prune ? removedLeaves(trees, conflicts) : []),
    ...trimmedItems(trees, changed),
  ];
  return {
    changed,
    remove,
    removedObjects: input.prune
      ? removedContainers(input.branch, input.base).filter((path) => !listedAt(listed, path))
      : [],
    conflicts,
    refused,
    untranslatedLists,
  };
}
