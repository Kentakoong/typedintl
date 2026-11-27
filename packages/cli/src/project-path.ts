import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { SourceProvider } from "./types.js";

const realOr = (file: string): Promise<string> => realpath(file).catch(() => file);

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
 * Where config-referenced modules may live: the nearest ancestor of `realRoot` (itself included)
 * with `pnpm-workspace.yaml`, a `package.json` with `workspaces`, or a `.git` directory or file,
 * so sibling packages of a monorepo are reachable; else the project root itself.
 */
async function findBoundary(realRoot: string): Promise<{ dir: string; kind: string }> {
  const ancestors = [realRoot];
  for (let dir = realRoot; path.dirname(dir) !== dir; dir = path.dirname(dir)) {
    ancestors.push(path.dirname(dir));
  }
  const matches = await Promise.all(ancestors.map((dir) => isWorkspaceRoot(dir)));
  const workspace = ancestors[matches.indexOf(true)];
  return workspace === undefined
    ? { dir: realRoot, kind: "project" }
    : { dir: workspace, kind: "workspace" };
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
  if (sources.allowOutsideRoot === true) return resolved;
  const [realRoot, realFile] = await Promise.all([realOr(sources.root), realOr(resolved)]);
  const boundary = await findBoundary(realRoot);
  const relative = path.relative(boundary.dir, realFile);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(
      `${what} "${file}" resolves outside the ${boundary.kind} root ${boundary.dir}. The CLI ` +
        "imports and runs config and registry modules, so it only loads them from inside the " +
        `${boundary.kind}. Move the file into it, or pass --allow-outside-root if you trust it.`,
    );
  }
  return resolved;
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
    const module: unknown = await import(pathToFileURL(resolved).href);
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
