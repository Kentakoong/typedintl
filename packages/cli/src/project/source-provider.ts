import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { SourceProvider } from "../types.js";
import { writeProjectFile } from "./project-path.js";

const LEADING_DOT_SLASH_RE = /^\.\//u;
const LEADING_SLASHES_RE = /^\/+/u;
const BRACE_GROUP_RE = /\{([^{}]+)\}/u;

/**
 * A path or glob as the glob matcher reads it: POSIX separators, relative to the root, without a
 * leading `./` or `/` (`"/locales/*.json"` and `"./locales/*.json"` both mean `locales/*.json`).
 *
 * @param rawPath - Path or glob.
 * @returns The normalized path.
 */
export function normalizePosixPath(rawPath: string): string {
  return rawPath
    .replaceAll("\\", "/")
    .replace(LEADING_DOT_SLASH_RE, "")
    .replace(LEADING_SLASHES_RE, "");
}

/** Expand `{a,b}` groups of a glob into one glob per alternative (nested groups too). */
export function expandBraces(pattern: string): string[] {
  const match = BRACE_GROUP_RE.exec(pattern);
  if (!match) return [pattern];
  const full = match[0];
  const inner = match[1] ?? "";
  const idx = match.index;
  const prefix = pattern.slice(0, idx);
  const suffix = pattern.slice(idx + full.length);
  const out: string[] = [];
  for (const alt of inner.split(",")) {
    out.push(...expandBraces(`${prefix}${alt}${suffix}`));
  }
  return out;
}

function globToRegExp(glob: string): RegExp {
  const norm = normalizePosixPath(glob);
  let pattern = "^";
  let charIndex = 0;
  while (charIndex < norm.length) {
    const ch = norm[charIndex] ?? "";
    if (ch === "*") {
      if (norm[charIndex + 1] === "*") {
        if (norm[charIndex + 2] === "/") {
          pattern += "(?:.*/)?";
          charIndex += 3;
        } else {
          pattern += ".*";
          charIndex += 2;
        }
      } else {
        pattern += "[^/]*";
        charIndex += 1;
      }
    } else if (ch === "?") {
      pattern += "[^/]";
      charIndex += 1;
    } else if ("\\^$.|+()[]{}".includes(ch)) {
      pattern += `\\${ch}`;
      charIndex += 1;
    } else {
      pattern += ch;
      charIndex += 1;
    }
  }
  pattern += "$";
  return new RegExp(pattern, "u");
}

/** Compile a list of glob patterns (including brace expansion) into matchers. */
export function compileGlobs(patterns: readonly string[]): readonly RegExp[] {
  const out: RegExp[] = [];
  for (const pat of patterns) {
    for (const expanded of expandBraces(pat)) {
      out.push(globToRegExp(expanded));
    }
  }
  return out;
}

/** Test whether a relative POSIX path matches any compiled glob. */
export function matchesAnyGlob(filePath: string, matchers: readonly RegExp[]): boolean {
  const norm = normalizePosixPath(filePath);
  for (const re of matchers) {
    if (re.test(norm)) return true;
  }
  return false;
}

/**
 * Create an in-memory `SourceProvider` for zero-disk-I/O testing and programmatic runs.
 *
 * @param initialFiles - File contents keyed by POSIX path relative to the virtual root.
 * @returns A provider whose writes stay in memory.
 * @example
 * ```ts
 * const sources = createMemorySourceProvider({
 *   "locales/en.json": JSON.stringify({ home: { title: "Home" } }),
 *   "src/App.tsx": 'const t = useTranslations(); t("home.title");',
 * });
 * const result = await checkProject(sources, { defaultLocale: "en" });
 * ```
 */
export function createMemorySourceProvider(
  initialFiles: Record<string, string> = {},
): SourceProvider {
  const files = new Map<string, string>();
  for (const [k, v] of Object.entries(initialFiles)) {
    files.set(normalizePosixPath(k), v);
  }

  return {
    kind: "memory",
    listFiles(patterns, ignore = []) {
      const includeMatchers = compileGlobs(patterns);
      const excludeMatchers = compileGlobs(ignore);
      const matched: string[] = [];
      for (const filePath of files.keys()) {
        if (
          matchesAnyGlob(filePath, includeMatchers) &&
          !matchesAnyGlob(filePath, excludeMatchers)
        ) {
          matched.push(filePath);
        }
      }
      matched.sort();
      return Promise.resolve(matched);
    },
    readFile(filePath) {
      const norm = normalizePosixPath(filePath);
      const content = files.get(norm);
      if (content === undefined) {
        return Promise.reject(new Error(`Virtual file not found: ${filePath}`));
      }
      return Promise.resolve(content);
    },
    writeFile(filePath, content) {
      files.set(normalizePosixPath(filePath), content);
      return Promise.resolve();
    },
  };
}

/** Tool and dependency directories, never walked at any depth. */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".tsbuild",
  ".next",
  ".turbo",
  ".vercel",
  ".svelte-kit",
  ".output",
]);

/** Build output names that are only skipped directly under the project root (`src/build` is code). */
const ROOT_SKIP_DIRS = new Set(["dist", "coverage", "build", "out"]);

const GLOB_META_CHAR_RE = /[*?[]/u;

/**
 * Directory (POSIX, trailing slash or empty) that every file matching `pattern`
 * must live under; used to prune the disk walk.
 */
function globStaticDir(pattern: string): string {
  const norm = normalizePosixPath(pattern);
  const metaIndex = norm.search(GLOB_META_CHAR_RE);
  const literal = metaIndex === -1 ? norm : norm.slice(0, metaIndex);
  const lastSlash = literal.lastIndexOf("/");
  return lastSlash >= 0 ? literal.slice(0, lastSlash + 1) : "";
}

/** Whether static glob dir `dir` is inside `parent` (`""` is the root, which `../` dirs are not). */
const isNestedDir = (dir: string, parent: string): boolean =>
  dir.startsWith(parent) && !dir.slice(parent.length).startsWith("../");

/** Reduce directories to the minimal set where none is nested inside another. */
function collapseNestedDirs(dirs: Iterable<string>): string[] {
  const sorted = Array.from(new Set(dirs)).toSorted();
  const out: string[] = [];
  for (const dir of sorted) {
    const last = out.at(-1);
    if (last !== undefined && isNestedDir(dir, last)) continue;
    out.push(dir);
  }
  return out;
}

/** Options for {@link createDiskSourceProvider}. */
export interface DiskSourceProviderOptions {
  /**
   * Receives problems that do not stop a run: unreadable directories and symlinks that point
   * outside the project root (both skipped).
   */
  readonly onWarning?: ((message: string) => void) | undefined;
  /**
   * Let the config and `errors.registry` point at modules outside the root (the CLI imports and
   * runs them). The `--allow-outside-root` flag.
   *
   * @default false
   */
  readonly allowOutsideRoot?: boolean | undefined;
}

interface WalkContext {
  readonly root: string;
  /** Real path of `root`, for containment checks on symlink targets. */
  readonly realRoot: string;
  readonly out: string[];
  readonly onWarning: ((message: string) => void) | undefined;
}

const isInside = (parent: string, child: string): boolean =>
  child === parent || child.startsWith(`${parent}${path.sep}`);

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}

/**
 * Walk `dir` (whose real path is `realDir`); `ancestors` holds the real paths of the directories
 * above it, so a symlink back into one of them is not followed twice.
 */
async function walkDisk(
  ctx: WalkContext,
  dir: string,
  realDir: string,
  ancestors: readonly string[],
): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    // A pattern's base directory that does not exist simply matches nothing.
    const code = errorCode(error);
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      ctx.onWarning?.(
        `Cannot read directory ${path.relative(ctx.root, dir) || "."}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return;
  }
  const atRoot = dir === ctx.root;
  const chain = [...ancestors, realDir];
  const subdirs: Promise<void>[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || (atRoot && ROOT_SKIP_DIRS.has(entry.name))) continue;
      subdirs.push(walkDisk(ctx, full, path.join(realDir, entry.name), chain));
    } else if (entry.isFile()) {
      ctx.out.push(normalizePosixPath(path.relative(ctx.root, full)));
    } else if (entry.isSymbolicLink()) {
      subdirs.push(followSymlink(ctx, full, entry.name, { atRoot, chain }));
    }
  }
  await Promise.all(subdirs);
}

/** Follow a symlink that stays inside the project root; warn about and skip the others. */
async function followSymlink(
  ctx: WalkContext,
  full: string,
  name: string,
  where: { readonly atRoot: boolean; readonly chain: readonly string[] },
): Promise<void> {
  const rel = normalizePosixPath(path.relative(ctx.root, full));
  let target: string;
  let isDir: boolean;
  try {
    target = await realpath(full);
    isDir = (await stat(target)).isDirectory();
  } catch {
    ctx.onWarning?.(`Skipping broken symlink ${rel}.`);
    return;
  }
  if (!isInside(ctx.realRoot, target)) {
    ctx.onWarning?.(`Skipping symlink ${rel}: it points outside the project root.`);
    return;
  }
  if (!isDir) {
    ctx.out.push(rel);
    return;
  }
  if (SKIP_DIRS.has(name) || (where.atRoot && ROOT_SKIP_DIRS.has(name))) return;
  if (where.chain.includes(target)) return; // cycle back into an ancestor
  await walkDisk(ctx, full, target, where.chain);
}

/**
 * Create a disk-backed `SourceProvider` rooted at `cwd`.
 *
 * Directory walks are cached per provider instance (keyed by static glob directory) so
 * repeated `listFiles` calls in one run cost a single traversal. The cache is dropped on
 * `writeFile`; create a new provider to observe files changed outside it.
 *
 * Symlinks are followed when their target stays inside the root (with a cycle guard); others are
 * skipped with a warning. `node_modules`, `.git` and framework caches are skipped at any depth,
 * `dist`, `build`, `out` and `coverage` only directly under the root.
 *
 * @param cwd - Root directory; paths passed to the provider are relative to it.
 * @param options - Warning sink for skipped symlinks and unreadable directories.
 * @returns A provider reading and writing real files under `cwd`.
 * @example
 * ```ts
 * const sources = createDiskSourceProvider("./apps/web");
 * const result = await checkProject(sources, await loadCliConfig(sources));
 * ```
 */
export function createDiskSourceProvider(
  cwd: string = process.cwd(),
  options: DiskSourceProviderOptions = {},
): SourceProvider {
  const root = path.resolve(cwd);
  let realRoot: Promise<string> | undefined;
  const walkCache = new Map<string, Promise<readonly string[]>>();

  const walkDir = (dir: string): Promise<readonly string[]> => {
    for (const [cachedDir, cached] of walkCache) {
      if (isNestedDir(dir, cachedDir)) {
        return cached.then((files) =>
          cachedDir === dir ? files : files.filter((file) => file.startsWith(dir)),
        );
      }
    }
    const walked = (async (): Promise<readonly string[]> => {
      realRoot ??= realpath(root).catch(() => root);
      const resolvedRoot = await realRoot;
      const out: string[] = [];
      const warnings: string[] = [];
      const onWarning = (message: string): void => {
        warnings.push(message);
      };
      const ctx: WalkContext = { root, realRoot: resolvedRoot, out, onWarning };
      const start = path.join(root, dir);
      const realStart = await realpath(start).catch(() => start);
      await walkDisk(ctx, start, realStart, []);
      // Subdirectories are walked concurrently: report warnings in a stable order.
      for (const warning of warnings.toSorted()) options.onWarning?.(warning);
      return out;
    })();
    walkCache.set(dir, walked);
    return walked;
  };

  return {
    kind: "disk",
    root,
    allowOutsideRoot: options.allowOutsideRoot === true,
    async listFiles(patterns, ignore = []) {
      const includeMatchers = compileGlobs(patterns);
      const excludeMatchers = compileGlobs(ignore);
      const dirs = collapseNestedDirs(
        patterns.flatMap((pattern) =>
          expandBraces(pattern).map((expanded) => globStaticDir(expanded)),
        ),
      );
      const walks = await Promise.all(dirs.map((dir) => walkDir(dir)));
      const matched = new Set<string>();
      for (const files of walks) {
        for (const filePath of files) {
          if (
            matchesAnyGlob(filePath, includeMatchers) &&
            !matchesAnyGlob(filePath, excludeMatchers)
          ) {
            matched.add(filePath);
          }
        }
      }
      return Array.from(matched).toSorted();
    },
    readFile(filePath) {
      const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(root, filePath);
      return readFile(resolved, "utf8");
    },
    async writeFile(filePath, content) {
      await writeProjectFile(root, filePath, content, {
        allowOutsideRoot: options.allowOutsideRoot,
      });
      walkCache.clear();
    },
  };
}
