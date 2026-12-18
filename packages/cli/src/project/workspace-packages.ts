import { realpath } from "node:fs/promises";
import path from "node:path";
import { isObj } from "@typedintl/shared";
import { stripHashComment, trimEndOf } from "../terminal-text.js";
import type { SourceProvider } from "../types.js";
import { DEFAULT_CONFIG_PATHS, loadCliConfig, type CliConfig } from "./config.js";
import { findWorkspaceRoot } from "./project-path.js";
import { createDiskSourceProvider, normalizePosixPath } from "./source-provider.js";

const WORKSPACE_FILES = ["pnpm-workspace.yaml", "pnpm-workspace.yml"] as const;
const PACKAGES_KEY_RE = /^packages\s*:\s*(.*)$/u;
// An item may be indented or not (`packages:\n- apps/*` is a valid YAML block list).
const LIST_ITEM_RE = /^\s*-\s*(.*)$/u;
const TOP_LEVEL_RE = /^\S/u;
const QUOTES_RE = /^(["'])(.*)\1$/u;

/** `value` without surrounding quotes and a trailing comment. */
const unquote = (value: string): string => stripHashComment(value).trim().replace(QUOTES_RE, "$2");

/**
 * The `packages` globs of a `pnpm-workspace.yaml`: a block list (`- "apps/*"`) or a flow list
 * (`["apps/*"]`). Only that key is read, so the file needs no YAML parser.
 */
export function parseWorkspaceYaml(text: string): string[] {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => PACKAGES_KEY_RE.test(line));
  if (start === -1) return [];
  const match = PACKAGES_KEY_RE.exec(lines[start] ?? "")?.[1];
  const inline = match === undefined ? undefined : match.trim();
  if (inline?.startsWith("[") === true) return flowList(inline, lines.slice(start + 1));
  const globs: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (TOP_LEVEL_RE.test(line) && !line.startsWith("#") && !line.startsWith("-")) break;
    const item = unquote(LIST_ITEM_RE.exec(line)?.[1] ?? "");
    if (item.length > 0) globs.push(item);
  }
  return globs;
}

/** YAML doubles single quotes and uses backslash escapes inside double quotes. */
function quotedGlob(flow: string, start: number, quote: string): { value: string; end: number } {
  let value = "";
  for (let end = start + 1; end < flow.length; end++) {
    const char = flow[end];
    if (quote === '"' && char === "\\") value += flow[++end];
    else if (char === "'" && quote === "'" && flow[end + 1] === "'") {
      value += char;
      end++;
    } else if (char === quote) return { value, end };
    else value += char;
  }
  throw new Error("Unterminated quoted workspace glob in pnpm-workspace.yaml");
}

/** A YAML flow list (`["apps/*", "packages/*"]`) that starts at `first` and may span `rest`. */
function flowList(first: string, rest: readonly string[]): string[] {
  const globs: string[] = [];
  const flow = [first.slice(1), ...rest].join("\n");
  let item = "";
  for (let index = 0; index < flow.length; index++) {
    const char = flow[index];
    if (char === '"' || char === "'") {
      const quoted = quotedGlob(flow, index, char);
      item += quoted.value;
      index = quoted.end;
    } else if (char === "#" && /\s/u.test(flow[index - 1] ?? " ")) {
      const newline = flow.indexOf("\n", index);
      if (newline === -1) break;
      index = newline;
    } else if (char === "," || char === "]") {
      if (item.trim()) globs.push(item.trim());
      if (char === "]") return globs;
      item = "";
    } else item += char;
  }
  throw new Error("Unterminated packages list in pnpm-workspace.yaml");
}

/** `workspaces` of a root `package.json`: an array, or `{ packages: [...] }` (Yarn). */
function packageJsonWorkspaces(text: string): string[] {
  const parsed: unknown = JSON.parse(text);
  const field: unknown = isObj(parsed) ? parsed["workspaces"] : undefined;
  const list: unknown = isObj(field) ? field["packages"] : field;
  return Array.isArray(list) ? list.filter((glob) => typeof glob === "string") : [];
}

/** `glob` as the matcher reads it, without trailing slashes. */
export const cleanGlob = (glob: string): string => trimEndOf(normalizePosixPath(glob), "/");

/** Workspace globs from `pnpm-workspace.yaml`, else the root `package.json` `workspaces`. */
async function workspaceGlobs(sources: SourceProvider): Promise<string[]> {
  const found = await sources.listFiles([...WORKSPACE_FILES, "package.json"]);
  const yaml = WORKSPACE_FILES.find((file) => found.includes(file));
  if (yaml !== undefined) return parseWorkspaceYaml(await sources.readFile(yaml));
  return found.includes("package.json")
    ? packageJsonWorkspaces(await sources.readFile("package.json"))
    : [];
}

export const configPaths = (dir: string): string[] =>
  DEFAULT_CONFIG_PATHS.map((file) => (dir === "." ? file : `${dir}/${file}`));

/**
 * Workspace packages that have a typedintl config: the directories the workspace globs match that
 * hold a `package.json` and one of the config files `loadCliConfig` looks for. The root itself is
 * not a package here, even with a config.
 *
 * Packages outside the workspace root (`packages: ["../outside/*"]`, or a symlink to elsewhere)
 * are left out, unless the provider allows paths outside the root (`--allow-outside-root`).
 *
 * @param sources - Provider rooted at the workspace root.
 * @returns Package directories relative to the root, sorted.
 */
export async function findWorkspacePackages(sources: SourceProvider): Promise<string[]> {
  const globs = await workspaceGlobs(sources);
  const include = globs.filter((glob) => !glob.startsWith("!")).map((glob) => cleanGlob(glob));
  const exclude = globs
    .filter((glob) => glob.startsWith("!"))
    .map((glob) => cleanGlob(glob.slice(1)));
  if (include.length === 0) return [];
  const manifests = await sources.listFiles(
    include.map((glob) => `${glob}/package.json`),
    ["**/node_modules/**", ...exclude.flatMap((glob) => [`${glob}/package.json`, `${glob}/**`])],
  );
  const dirs = await insideRoot(
    sources,
    [...new Set(manifests.map((file) => path.posix.dirname(file)))].filter((dir) => dir !== "."),
  );
  const configs = new Set(await sources.listFiles(dirs.flatMap((dir) => configPaths(dir))));
  return dirs.filter((dir) => configPaths(dir).some((file) => configs.has(file))).toSorted();
}

const isInsideDir = (parent: string, child: string): boolean => {
  const relative = path.relative(parent, child);
  return !(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative));
};

/** The package directories whose real path is inside the workspace root's real path. */
async function insideRoot(sources: SourceProvider, dirs: readonly string[]): Promise<string[]> {
  const { root } = sources;
  if (sources.allowOutsideRoot === true) return [...dirs];
  const lexical = dirs.filter((dir) => dir !== ".." && !dir.startsWith("../"));
  if (root === undefined) return lexical;
  const realRoot = await realpath(root).catch(() => path.resolve(root));
  const inside = await Promise.all(
    lexical.map(async (dir) => {
      const real = await realpath(path.join(root, dir)).catch(() => undefined);
      return real !== undefined && isInsideDir(realRoot, real);
    }),
  );
  return lexical.filter((_, index) => inside[index] === true);
}

/** Another project of the workspace: the checked project may import its catalog modules. */
export interface WorkspaceProject {
  /** Its directory, relative to the workspace root (POSIX separators). */
  readonly dir: string;
  /** Lists and reads its files (paths relative to `dir`). */
  readonly sources: SourceProvider;
  /** Its config, whose `catalogs` name its namespaces. */
  readonly config: CliConfig;
}

/** Where the checked project sits in its workspace, and the workspace's other projects. */
export interface WorkspaceView {
  /** The checked project's directory, relative to the workspace root (`"."` for the root). */
  readonly dir: string;
  /** The other projects with a typedintl config. */
  readonly projects: readonly WorkspaceProject[];
}

/** The workspace around a checked project, read on first need (an import no own catalog is). */
export type CheckWorkspace = () => Promise<WorkspaceView>;

/** A project outside any workspace: nothing else to import from. */
export const NO_WORKSPACE: WorkspaceView = { dir: ".", projects: [] };

const toPosix = (file: string): string => file.split(path.sep).join("/");

/**
 * The workspace around a project on disk (`typedintl check` without `--workspace`): the packages
 * with a typedintl config that `findWorkspacePackages` finds from the nearest workspace root, each
 * with the config its own directory loads. A package whose config does not load is left out.
 *
 * @param sources - The project's provider.
 * @returns The workspace, or `undefined` for a provider that is not on disk.
 */
export function diskWorkspace(sources: SourceProvider): CheckWorkspace | undefined {
  const { root } = sources;
  if (sources.kind !== "disk" || root === undefined) return undefined;
  let found: Promise<WorkspaceView> | undefined;
  return () => {
    found ??= (async (): Promise<WorkspaceView> => {
      const workspaceRoot = await findWorkspaceRoot(root);
      const realRoot = await realpath(root).catch(() => path.resolve(root));
      const dir = toPosix(path.relative(workspaceRoot, realRoot)) || ".";
      if (dir === ".." || dir.startsWith("../")) return NO_WORKSPACE;
      const options = { allowOutsideRoot: sources.allowOutsideRoot };
      const dirs = await findWorkspacePackages(
        createDiskSourceProvider(workspaceRoot, options),
      ).catch(() => []);
      const loaded = await Promise.all(
        dirs
          .filter((other) => other !== dir)
          .map(async (other): Promise<WorkspaceProject | undefined> => {
            const provider = createDiskSourceProvider(path.join(workspaceRoot, other), options);
            const config = await loadCliConfig(provider).catch(() => undefined);
            return config === undefined ? undefined : { dir: other, sources: provider, config };
          }),
      );
      return { dir, projects: loaded.filter((project) => project !== undefined) };
    })();
    return found;
  };
}
