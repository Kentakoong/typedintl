/**
 * `typedintl import --base <ref>`: a three-way comparison of a branch's exchange file now, the
 * same file at the revision it forked from (read with git), and the target's language files. What
 * the branch changed is imported, what it removed is pruned, and a key both sides changed is a
 * conflict.
 */

import { execFile } from "node:child_process";
import { isArr, isObj } from "@typedintl/shared";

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
 * `--base <ref>` or `--base <ref>:<path>`. A git ref cannot hold `:`, so the first one splits them.
 *
 * @param value - The option's value.
 * @returns The revision, and the path when given.
 */
export function parseBase(value: string): BaseSpec {
  const colon = value.indexOf(":");
  if (colon === -1) return { ref: value };
  return { ref: value.slice(0, colon), path: value.slice(colon + 1) };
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

/** Every message of `node` by its path (as JSON); lists are walked by index. */
/** The entries of a list (by index) or an object; `undefined` for a message. */
function entriesOf(node: unknown): (readonly [string, unknown])[] | undefined {
  if (isArr(node)) return node.map((item, at) => [String(at), item] as const);
  return isObj(node) ? Object.entries(node) : undefined;
}

/** Whether two values are the same words. */
const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

function leavesOf(node: unknown, prefix: readonly string[] = [], out = new Map<string, Leaf>()) {
  const entries = entriesOf(node);
  if (entries === undefined) {
    if (prefix.length > 0) out.set(JSON.stringify(prefix), { path: prefix, value: node });
    return out;
  }
  for (const [key, item] of entries) leavesOf(item, [...prefix, key], out);
  return out;
}

/** Set `value` at `path` of `root`, creating objects (list items keyed by index). */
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

/** The objects and lists `base` holds that `current` lacks, topmost only, as paths. */
function removedContainers(current: unknown, base: unknown, prefix: readonly string[] = []) {
  const paths: string[][] = [];
  if (!isObj(current) || !isObj(base)) return paths;
  for (const [key, value] of Object.entries(base)) {
    const path = [...prefix, key];
    const now = Object.hasOwn(current, key) ? current[key] : undefined;
    if (now === undefined && (isObj(value) || isArr(value))) paths.push(path);
    else paths.push(...removedContainers(now, value, path));
  }
  return paths;
}

/** `changed` with each list the branch holds whole (every item changed) a list again. */
function relist(changed: unknown, branch: unknown): unknown {
  if (!isObj(changed)) return changed;
  const out: Record<string, unknown> = {};
  const mine = new Map(entriesOf(branch) ?? []);
  for (const [key, value] of Object.entries(changed)) out[key] = relist(value, mine.get(key));
  if (!isArr(branch)) return out;
  const items = branch.map((_, at) => out[String(at)]);
  const whole = Object.keys(out).length === branch.length && !items.includes(undefined);
  return whole ? items : out;
}

/** The messages of the three trees by path, and whether a conflict takes the branch's side. */
interface Trees {
  readonly base: ReadonlyMap<string, Leaf>;
  readonly branch: ReadonlyMap<string, Leaf>;
  /** Keys the branch lists untranslated (dotted): kept, not removed. */
  readonly listed: ReadonlySet<string>;
  readonly target: ReadonlyMap<string, Leaf>;
  readonly theirs: boolean;
}

/** Whether the branch lists `path`, or a key below it, untranslated. */
function listedAt(listed: ReadonlySet<string>, path: readonly string[]): boolean {
  const key = dotted(path);
  if (listed.has(key)) return true;
  for (const item of listed) if (item.startsWith(`${key}.`)) return true;
  return false;
}

/** The messages the branch changed or added, the target lacks in that form, nested. */
function changedLeaves(trees: Trees, conflicts: string[]): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const [key, leaf] of trees.branch) {
    const before = trees.base.get(key);
    const now = trees.target.get(key);
    if (before !== undefined && same(before.value, leaf.value)) continue;
    if (now !== undefined && same(now.value, leaf.value)) continue;
    const conflict = now !== undefined && !same(now.value, before?.value);
    if (conflict) conflicts.push(dotted(leaf.path));
    if (!conflict || trees.theirs) setAt(changed, leaf.path, leaf.value);
  }
  return changed;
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
  /** The messages to import, nested (list items keyed by index). */
  readonly changed: Record<string, unknown>;
  /** The messages to remove (`prune` only), each as its path. */
  readonly remove: readonly (readonly string[])[];
  /** Objects and lists the branch removed whole, topmost only (`prune` only). */
  readonly removedObjects: readonly (readonly string[])[];
  /** Keys the target and the branch both changed (dotted), with how each was resolved. */
  readonly conflicts: readonly string[];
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
   * Keys the branch's file lists without a translation to import (dotted, nested like the trees):
   * a fuzzy or empty PO entry, an XLIFF unit to translate or review, a `null` JSON value. They are
   * no removed keys.
   */
  readonly listed?: readonly string[] | undefined;
  readonly target: unknown;
  readonly prune: boolean;
  readonly onConflict: ConflictChoice;
}): SinceBase {
  const listed = new Set(input.listed ?? []);
  const trees: Trees = {
    base: leavesOf(input.base),
    branch: leavesOf(input.branch),
    listed,
    target: leavesOf(input.target),
    theirs: input.onConflict === "theirs",
  };
  const conflicts: string[] = [];
  const changed = changedLeaves(trees, conflicts);
  const remove = input.prune ? removedLeaves(trees, conflicts) : [];
  const relisted = relist(changed, input.branch);
  return {
    changed: isObj(relisted) ? relisted : {},
    remove,
    removedObjects: input.prune
      ? removedContainers(input.branch, input.base).filter((path) => !listedAt(listed, path))
      : [],
    conflicts,
  };
}
