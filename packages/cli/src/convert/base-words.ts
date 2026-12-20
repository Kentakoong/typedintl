/**
 * `typedintl import --base <ref>`: what a branch changed in its exchange file since `<ref>` (the
 * keys whose value differs, and with `--prune` the keys it removed), read with git.
 */

import { execFile } from "node:child_process";
import { isObj } from "@typedintl/shared";

const MAX_FILE_BYTES = 64 * 1024 * 1024;

/**
 * A file's content at a git revision.
 *
 * @param root - The project's directory (absolute): git runs there, and `file` is relative to it.
 * @param ref - A branch, tag or commit.
 * @param file - The file, relative to `root`.
 * @returns Its content at `ref`.
 * @throws When `ref` reads as an option, or git cannot show the file there (no repository, no such
 *   revision, no such file at it).
 */
export function fileAtRef(root: string, ref: string, file: string): Promise<string> {
  if (ref.startsWith("-") || ref.length === 0) {
    return Promise.reject(
      new Error(`--base "${ref}" is no revision: name a branch, tag or commit.`),
    );
  }
  const spec = `${ref}:./${file.replaceAll("\\", "/").replace(/^\.\//u, "")}`;
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["show", spec],
      { cwd: root, encoding: "utf8", maxBuffer: MAX_FILE_BYTES, windowsHide: true },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve(stdout);
          return;
        }
        const reason = stderr.trim().split("\n")[0] ?? "";
        reject(
          new Error(
            `Cannot read ${file} at "${ref}" with git (${reason.length > 0 ? reason : error.message}).`,
          ),
        );
      },
    );
  });
}

/** {@link changedWords} on any value: `undefined` when nothing changed. */
function changed(current: unknown, base: unknown): unknown {
  if (isObj(current) && isObj(base)) {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(current)) {
      const words = changed(value, Object.hasOwn(base, key) ? base[key] : undefined);
      if (words !== undefined) out[key] = words;
    }
    return Object.keys(out).length === 0 ? undefined : out;
  }
  return JSON.stringify(current) === JSON.stringify(base) ? undefined : current;
}

/**
 * The words of `current` whose value differs from `base`'s: a message that changed or is new. A
 * list that changed is taken whole (its items are one value); an object is compared key by key.
 *
 * @param current - The branch's words now.
 * @param base - Its words at the base revision.
 * @returns The changed words; none when nothing changed.
 */
export function changedWords(
  current: Record<string, unknown>,
  base: Record<string, unknown>,
): Record<string, unknown> {
  const words = changed(current, base);
  return isObj(words) ? words : {};
}

/**
 * The keys `base` holds and `current` lacks, each as its path of keys: what the branch removed. A
 * key whose words are all gone is one key (`preview`, not `preview.title` and `preview.body`);
 * lists are values, so their items are not compared.
 *
 * @param current - The branch's words now.
 * @param base - Its words at the base revision.
 * @param prefix - The path of both.
 * @returns The removed keys.
 */
export function removedKeys(
  current: unknown,
  base: unknown,
  prefix: readonly string[] = [],
): string[][] {
  if (!isObj(current) || !isObj(base)) return [];
  return Object.entries(base).flatMap(([key, value]) => {
    const path = [...prefix, key];
    const now = Object.hasOwn(current, key) ? current[key] : undefined;
    const emptied =
      isObj(now) && Object.keys(now).length === 0 && isObj(value) && Object.keys(value).length > 0;
    if (now === undefined || emptied) return [path];
    return removedKeys(now, value, path);
  });
}
