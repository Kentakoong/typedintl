import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { SourceProvider } from "../types.js";

/** Symlink hops followed when resolving a dangling symlink (the OS limit is similar). */
const MAX_LINK_HOPS = 40;

/**
 * Real path of `file`; for a file that does not exist yet (an output), of its nearest existing
 * ancestor. A dangling symlink resolves to its target (where a write would land), not to its parent.
 */
const realOr = async (file: string, hops = 0): Promise<string> => {
  try {
    return await realpath(file);
  } catch {
    const link = hops < MAX_LINK_HOPS ? await readlink(file).catch(() => undefined) : undefined;
    if (link !== undefined) return realOr(path.resolve(path.dirname(file), link), hops + 1);
    const parent = path.dirname(file);
    return parent === file ? file : path.join(await realOr(parent, hops), path.basename(file));
  }
};

const isInside = (dir: string, file: string): boolean => {
  const relative = path.relative(dir, file);
  return !(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative));
};

const exists = (file: string): Promise<boolean> =>
  stat(file).then(
    () => true,
    () => false,
  );

/** `true` when `dir/package.json` declares `workspaces` (npm, Yarn, Bun). */
const declaresWorkspaces = async (dir: string): Promise<boolean> => {
  try {
    const pkg: unknown = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
    return typeof pkg === "object" && pkg !== null && "workspaces" in pkg;
  } catch {
    return false;
  }
};

const isWorkspaceRoot = async (dir: string): Promise<boolean> =>
  (await exists(path.join(dir, "pnpm-workspace.yaml"))) ||
  (await declaresWorkspaces(dir)) ||
  exists(path.join(dir, ".git"));

/**
 * Where config-referenced modules may live: the nearest ancestor of `root` (itself included) with
 * `pnpm-workspace.yaml`, a `package.json` with `workspaces`, or a `.git` directory or file, so
 * sibling packages of a monorepo are reachable; else the project root itself. Returned as a real
 * path, to compare with real paths.
 *
 * The ancestors searched are those of the logical root (`--cwd` as given), not of its real path: a
 * project directory that is a symlink to elsewhere (`apps/web -> /tmp/x/web`) keeps the checkout
 * as its boundary instead of moving it to the symlink target's ancestors.
 */
async function findBoundary(root: string): Promise<{ dir: string; kind: string }> {
  const logical = path.resolve(root);
  const ancestors = [logical];
  for (let dir = logical; path.dirname(dir) !== dir; dir = path.dirname(dir)) {
    ancestors.push(path.dirname(dir));
  }
  const matches = await Promise.all(ancestors.map((dir) => isWorkspaceRoot(dir)));
  const workspace = ancestors[matches.indexOf(true)];
  return workspace === undefined
    ? { dir: await realOr(logical), kind: "project" }
    : { dir: await realOr(workspace), kind: "workspace" };
}

/**
 * Real path of the workspace root around `root`: the nearest ancestor with `pnpm-workspace.yaml`,
 * a `package.json` with `workspaces`, or `.git` (the boundary config modules may be loaded from);
 * else `root` itself. The build plugins precompile catalogs anywhere inside it.
 *
 * @param root - Project root.
 * @returns The absolute real path of the boundary.
 */
export async function findWorkspaceRoot(root: string): Promise<string> {
  return (await findBoundary(root)).dir;
}

/**
 * Absolute path of a file the config points the CLI at (the config module itself, `errors.registry`),
 * after checking that it resolves (through symlinks) inside the workspace root, or the project root
 * outside a workspace: the CLI imports and runs such modules, so a checkout must not reach files
 * outside itself. `allowOutsideRoot` on the provider (`--allow-outside-root`) lifts the check.
 * In-memory providers return `file` unchanged.
 *
 * @param sources - Project file access.
 * @param file - Path relative to the project root.
 * @param what - What the file is, for the error message (e.g. `Registry`).
 * @returns The absolute path (or `file` for an in-memory provider).
 * @throws When the file resolves outside the workspace (or project) root.
 */
export async function resolveProjectFile(
  sources: SourceProvider,
  file: string,
  what: string,
): Promise<string> {
  if (sources.root === undefined) return file;
  const resolved = path.resolve(sources.root, file);
  const boundary = await outsideRoot(sources, file);
  if (boundary !== undefined) {
    throw new Error(
      `${what} "${file}" resolves outside the ${boundary.kind} root ${boundary.dir}. The CLI ` +
        "imports and runs config and registry modules, so it only loads them from inside the " +
        `${boundary.kind}. Move the file into it, or pass --allow-outside-root if you trust it.`,
    );
  }
  return resolved;
}

/**
 * The workspace (or project) root that `file` resolves outside of, through symlinks; `undefined`
 * when it is inside, when `allowOutsideRoot` is set (`--allow-outside-root`), or for an in-memory
 * provider.
 *
 * @param sources - Project file access.
 * @param file - Path relative to the project root.
 * @returns The root and its kind, when `file` is outside it.
 */
export async function outsideRoot(
  sources: SourceProvider,
  file: string,
): Promise<{ readonly dir: string; readonly kind: string } | undefined> {
  if (sources.root === undefined || sources.allowOutsideRoot === true) return undefined;
  const resolved = path.resolve(sources.root, file);
  const [boundary, realFile] = await Promise.all([findBoundary(sources.root), realOr(resolved)]);
  return isInside(boundary.dir, realFile) ? undefined : boundary;
}

/** Options for {@link writeProjectFile}. */
export interface WriteProjectFileOptions {
  /** Lift the workspace-boundary check (`--allow-outside-root`); symlinks are still refused. */
  readonly allowOutsideRoot?: boolean | undefined;
}

/**
 * Check that `file` may be written: it is not an existing symlink (or other non-regular file), and
 * it resolves (through symlinked parent directories) inside the workspace root, or the project
 * root outside a workspace.
 *
 * @returns The absolute path.
 * @throws When the file is a symlink, not a regular file, or resolves outside the boundary.
 */
async function checkWrite(
  root: string,
  file: string,
  options: WriteProjectFileOptions,
): Promise<string> {
  const resolved = path.resolve(root, file);
  const info = await lstat(resolved).catch(() => undefined);
  if (info?.isSymbolicLink() === true) {
    throw new Error(
      `Refusing to write "${file}": it is a symlink. The CLI never writes through symlinks; ` +
        "replace it with a regular file.",
    );
  }
  if (info !== undefined && !info.isFile()) {
    throw new Error(`Refusing to write "${file}": it is not a regular file.`);
  }
  if (options.allowOutsideRoot === true) return resolved;
  const [boundary, realFile] = await Promise.all([findBoundary(root), realOr(resolved)]);
  if (!isInside(boundary.dir, realFile)) {
    throw new Error(
      `Output "${file}" resolves outside the ${boundary.kind} root ${boundary.dir}. The CLI only ` +
        `writes inside the ${boundary.kind}. Choose a path inside it, or pass ` +
        "--allow-outside-root if you trust the destination.",
    );
  }
  return resolved;
}

/**
 * Delete a project file, on stricter terms than {@link writeProjectFile} writes one: never through
 * a symlink (the file's or a directory's on the way), never outside the boundary, whatever
 * `allowOutsideRoot` lets writes do. A missing file is not an error.
 *
 * @param root - Project root.
 * @param file - Path relative to the root.
 * @throws When the path is refused.
 */
export async function deleteProjectFile(root: string, file: string): Promise<void> {
  const target = await checkWrite(root, file, {});
  let dir = path.resolve(root);
  for (const part of path.relative(dir, target).split(path.sep).slice(0, -1)) {
    dir = path.join(dir, part);
    // oxlint-disable-next-line no-await-in-loop -- Each directory on the way, in order.
    const info = await lstat(dir).catch(() => undefined);
    if (info?.isSymbolicLink() === true) {
      throw new Error(`Refusing to delete "${file}": ${part} on the way is a symlink.`);
    }
  }
  await rm(target, { force: true });
}

/**
 * Check, without writing, that {@link writeProjectFile} would accept `file` (so a command can
 * refuse before writing any of its outputs). In-memory providers accept every path.
 *
 * @param sources - Project file access.
 * @param file - Path relative to the project root.
 * @throws When the file is a symlink, not a regular file, or resolves outside the boundary.
 */
export async function checkProjectOutput(sources: SourceProvider, file: string): Promise<void> {
  if (sources.root === undefined) return;
  await checkWrite(sources.root, file, { allowOutsideRoot: sources.allowOutsideRoot });
}

/**
 * Write `files` through `sources` as one change: with {@link SourceProvider.writeFiles} when it has
 * it (nothing changes unless every file is written), else each path checked first and the files
 * written one by one.
 *
 * @param sources - Project file access.
 * @param files - Paths relative to the project root, and their text.
 * @throws When a path is refused or a write fails.
 */
export async function writeAllFiles(
  sources: SourceProvider,
  files: readonly { readonly path: string; readonly content: string }[],
): Promise<void> {
  if (files.length === 0) return;
  if (sources.writeFiles !== undefined) {
    await sources.writeFiles(files);
    return;
  }
  await Promise.all(files.map((file) => checkProjectOutput(sources, file.path)));
  for (const file of files) {
    // oxlint-disable-next-line no-await-in-loop -- One at a time: a failure stops the rest.
    await sources.writeFile(file.path, file.content);
  }
}

/**
 * The one way the CLI writes a file: refuse existing symlinks (`lstat`) and paths that resolve
 * outside the workspace root (through symlinked parents too), create missing directories, write a
 * temporary file next to the target (`O_EXCL | O_NOFOLLOW`) and rename it over the target, so a
 * reader never sees a partial file and no symlink is ever followed.
 *
 * @param root - Project root; relative paths resolve against it.
 * @param file - Path to write (relative to `root`, or absolute).
 * @param content - UTF-8 text.
 * @param options - `allowOutsideRoot` lifts the boundary check.
 * @throws When the path is refused or the write fails (the temporary file is removed).
 */
export async function writeProjectFile(
  root: string,
  file: string,
  content: string,
  options: WriteProjectFileOptions = {},
): Promise<void> {
  await writeProjectFiles(root, [{ path: file, content }], options);
}

/** A file written next to its target, to be renamed over it. */
interface StagedFile {
  readonly temp: string;
  readonly target: string;
  /** The first directory created for it, removed when the write is undone. */
  readonly created: string | undefined;
}

/** Write `content` to a temporary file next to `target` (`O_EXCL | O_NOFOLLOW`), keeping its mode. */
async function stage(
  root: string,
  file: string,
  content: string,
  options: WriteProjectFileOptions,
): Promise<StagedFile> {
  const target = await checkWrite(root, file, options);
  const dir = path.dirname(target);
  const created = await mkdir(dir, { recursive: true });
  try {
    // Directories created (or swapped) since the first check must not lead outside either.
    await checkWrite(root, file, options);
    const existing = await stat(target).catch(() => undefined);
    const temp = path.join(dir, `.${path.basename(target)}.${randomBytes(6).toString("hex")}.tmp`);
    const flags =
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
    const handle = await open(temp, flags, 0o666);
    try {
      await handle.writeFile(content, "utf8");
      if (existing !== undefined) await handle.chmod(existing.mode & 0o7777);
    } catch (error) {
      await handle.close();
      await unlink(temp).catch(() => undefined);
      throw error;
    }
    await handle.close();
    return { temp, target, created };
  } catch (error) {
    if (created !== undefined) await rm(created, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Write several files as one change: every path is checked ({@link checkProjectOutput}), then each
 * file is written to a temporary file next to its target, and only when all of them are written
 * are they renamed over their targets. When a check or a write fails (a read-only directory, a full
 * disk), the temporary files and the directories made for them are removed and no target changes.
 *
 * @param root - Project root; relative paths resolve against it.
 * @param files - Paths (relative to `root`, or absolute) and their UTF-8 text.
 * @param options - `allowOutsideRoot` lifts the boundary check.
 * @throws When a path is refused or a write fails; nothing was written then.
 */
export async function writeProjectFiles(
  root: string,
  files: readonly { readonly path: string; readonly content: string }[],
  options: WriteProjectFileOptions = {},
): Promise<void> {
  await Promise.all(files.map((file) => checkWrite(root, file.path, options)));
  const settled = await Promise.allSettled(
    files.map((file) => stage(root, file.path, file.content, options)),
  );
  const staged = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  const failed = settled.find((result) => result.status === "rejected");
  if (failed !== undefined) {
    await undo(staged);
    throw failed.reason;
  }
  for (const [at, file] of staged.entries()) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- One rename at a time: a failure stops the rest.
      await rename(file.temp, file.target);
    } catch (error) {
      // oxlint-disable-next-line no-await-in-loop -- Undone once, then the loop ends.
      await undo(staged.slice(at));
      throw error;
    }
  }
}

/** Remove staged files and the directories made for them. */
async function undo(staged: readonly StagedFile[]): Promise<void> {
  await Promise.all(staged.map((file) => unlink(file.temp).catch(() => undefined)));
  for (const file of staged) {
    if (file.created === undefined) continue;
    // oxlint-disable-next-line no-await-in-loop -- Nested directories, removed one by one.
    await rm(file.created, { recursive: true, force: true });
  }
}

const TS_MODULE_RE = /\.[cm]?ts$/u;
/** Import failures caused by the limits of Node's type stripping on what a module imports. */
const TYPE_STRIPPING_LIMITS: ReadonlySet<unknown> = new Set([
  "ERR_MODULE_NOT_FOUND",
  "ERR_UNSUPPORTED_DIR_IMPORT",
  "ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING",
]);

const errorCode = (error: unknown): unknown =>
  typeof error === "object" && error !== null && "code" in error ? error.code : undefined;

/** Content hash of each module when it was first imported. */
const importedAs = new Map<string, string>();

/**
 * URL to import `resolved` from. A file whose content changed since its first import gets a
 * `?v=` query (a hash of the content) that busts Node's module cache, so a long-lived process (a
 * dev server restarting after a config edit) sees the edit. The content decides, not the
 * modification time: two writes within the file system's timestamp resolution share an mtime.
 * The first import, and any import of unchanged content, has no query.
 */
async function moduleUrl(resolved: string): Promise<string> {
  const href = pathToFileURL(resolved).href;
  const content = await readFile(resolved).catch(() => undefined);
  if (content === undefined) return href;
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 16);
  const first = importedAs.get(resolved);
  if (first === undefined) importedAs.set(resolved, hash);
  return first === undefined || first === hash ? href : `${href}?v=${hash}`;
}

/**
 * Import a module resolved by {@link resolveProjectFile}. When a TypeScript module fails on what it
 * imports, the error explains the limits of Node's type stripping.
 *
 * @param resolved - Absolute path.
 * @param file - The path as written, for the error message.
 * @returns The module namespace.
 * @throws The import error, with a hint for type-stripping limits (`cause` is the original).
 */
export async function importProjectModule(resolved: string, file: string): Promise<unknown> {
  try {
    const module: unknown = await import(await moduleUrl(resolved));
    return module;
  } catch (error) {
    if (!TS_MODULE_RE.test(file) || !TYPE_STRIPPING_LIMITS.has(errorCode(error))) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${reason}\nThe CLI loads ${file} with Node's type stripping: import relative files with ` +
        "their extension (./codes.ts, not ./codes), and do not import TypeScript from " +
        "node_modules. Or use a .json registry (typedintl gen errors --lang json).",
      { cause: error },
    );
  }
}
