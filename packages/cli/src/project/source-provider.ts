import { realpathSync } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { SourceProvider } from "../types.js";
import { deleteProjectFile, writeProjectFile, writeProjectFiles } from "./project-path.js";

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
        const missing = Object.assign(new Error(`Virtual file not found: ${filePath}`), {
          code: "ENOENT",
        });
        return Promise.reject(missing);
      }
      return Promise.resolve(content);
    },
    writeFile(filePath, content) {
      files.set(normalizePosixPath(filePath), content);
      return Promise.resolve();
    },
    writeFiles(written) {
      for (const file of written) files.set(normalizePosixPath(file.path), file.content);
      return Promise.resolve();
    },
    deleteFile(filePath) {
      files.delete(normalizePosixPath(filePath));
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
  ".nuxt",
  ".angular",
  ".expo",
  ".docusaurus",
  ".parcel-cache",
  ".cache",
  ".tanstack",
  ".nitro",
  ".vinxi",
  ".wrangler",
  ".yarn",
  ".pnpm-store",
]);

/** Build output names that are only skipped directly under the project root (`src/build` is code). */
const ROOT_SKIP_DIRS = new Set(["dist", "coverage", "build", "out"]);

const GLOB_META_CHAR_RE = /[*?[]/u;
/** Characters the matcher reads as wildcards (`[` is literal there): a pattern without them names one file. */
const WILDCARD_RE = /[*?]/u;
const PRUNE_SUFFIX = "/**";
const TRAILING_SLASH_RE = /\/$/u;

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
   * Receives problems that do not stop a run: unreadable directories, broken symlinks, and
   * symlinks that point outside the project root (all skipped). An outside symlink is reported
   * only when it could have been an input: a file the patterns match and the ignore list keeps,
   * or a directory a pattern reaches into. Others (a symlinked `.oxlintrc.json`) are skipped
   * silently.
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

/** A symlink the walk did not follow because it resolves outside the root. */
interface SkippedSymlink {
  /** Path relative to the root (POSIX). */
  readonly rel: string;
  readonly isDir: boolean;
}

/** What one directory walk found. */
interface WalkResult {
  readonly files: readonly string[];
  readonly skipped: readonly SkippedSymlink[];
}

interface WalkContext {
  readonly root: string;
  /** Real path of `root`, for containment checks on symlink targets. */
  readonly realRoot: string;
  readonly out: string[];
  /** Symlinks out of the root: whether to warn depends on the patterns of each listing. */
  readonly skipped: SkippedSymlink[];
  readonly onWarning: ((message: string) => void) | undefined;
  /** Directories (relative, POSIX) whose every file is excluded: not walked. */
  readonly prune: readonly RegExp[];
}

/** A relative path made only of `..` segments: a directory above the root. */
const UP_ONLY_RE = /^\.\.(?:\/\.\.)*$/u;

/** `name` inside the directory at `rel` (relative to the root, POSIX; `""` for the root). */
const joinRel = (rel: string, name: string): string => (rel === "" ? name : `${rel}/${name}`);

/** Whether `name`, a directory inside `dir`, is never walked (tool, dependency or cache directory). */
const isSkippedDir = (name: string, atRoot: boolean): boolean =>
  SKIP_DIRS.has(name) || (atRoot && ROOT_SKIP_DIRS.has(name));

/**
 * Matchers for the directories an ignore list excludes whole: each `dir/**` pattern excludes every
 * file under a directory that `dir` matches, so the walk need not enter it.
 */
function pruneMatchers(ignore: readonly string[]): readonly RegExp[] {
  return compileGlobs(
    ignore
      .map((glob) => normalizePosixPath(glob))
      .filter((glob) => glob.endsWith(PRUNE_SUFFIX) && glob.length > PRUNE_SUFFIX.length)
      .map((glob) => glob.slice(0, -PRUNE_SUFFIX.length)),
  );
}

const isInside = (parent: string, child: string): boolean =>
  child === parent || child.startsWith(`${parent}${path.sep}`);

/**
 * Whether a failed {@link SourceProvider.readFile} means the file does not exist (`ENOENT`). Any
 * other failure (no permission, a directory) means it is there and could not be read: never take
 * it for missing, or a write would replace it.
 *
 * @param error - What `readFile` rejected with.
 * @returns `true` only for a missing file.
 */
export const isMissingFile = (error: unknown): boolean => errorCode(error) === "ENOENT";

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
  // Entry paths relative to the root: the directory's, computed once, plus the entry name. Only a
  // directory above the root (`..`, `../..`) can hold the root itself, where `path.relative`
  // folds the path back in, so its entries take the slow path.
  const rel = normalizePosixPath(path.relative(ctx.root, dir));
  const aboveRoot = UP_ONLY_RE.test(rel);
  const subdirs: Promise<void>[] = [];
  for (const entry of entries) {
    const entryRel = aboveRoot
      ? normalizePosixPath(path.relative(ctx.root, path.join(dir, entry.name)))
      : joinRel(rel, entry.name);
    if (entry.isDirectory()) {
      if (isSkippedDir(entry.name, atRoot) || isPruned(ctx, entryRel)) continue;
      subdirs.push(
        walkDisk(ctx, path.join(dir, entry.name), path.join(realDir, entry.name), chain),
      );
    } else if (entry.isFile()) {
      ctx.out.push(entryRel);
    } else if (entry.isSymbolicLink()) {
      subdirs.push(
        followSymlink(ctx, path.join(dir, entry.name), entry.name, {
          atRoot,
          chain,
          rel: entryRel,
        }),
      );
    }
  }
  await Promise.all(subdirs);
}

/** Whether the directory at `rel` (relative to the root, POSIX) is excluded whole. */
const isPruned = (ctx: WalkContext, rel: string): boolean =>
  ctx.prune.length > 0 && matchesAnyGlob(rel, ctx.prune);

/**
 * Follow a symlink that stays inside the project root. One that leaves it is never followed, and
 * recorded for the listing to report if its patterns could have read it.
 */
async function followSymlink(
  ctx: WalkContext,
  full: string,
  name: string,
  where: { readonly atRoot: boolean; readonly chain: readonly string[]; readonly rel: string },
): Promise<void> {
  const { rel } = where;
  let target: string;
  let isDir: boolean;
  try {
    target = await realpath(full);
    isDir = (await stat(target)).isDirectory();
  } catch {
    ctx.onWarning?.(`Skipping broken symlink ${rel}.`);
    return;
  }
  // A directory that is never walked is not reported either, wherever it points.
  if (isDir && (isSkippedDir(name, where.atRoot) || isPruned(ctx, rel))) return;
  if (!isInside(ctx.realRoot, target)) {
    ctx.skipped.push({ rel, isDir });
    return;
  }
  if (!isDir) {
    ctx.out.push(rel);
    return;
  }
  if (where.chain.includes(target)) return; // cycle back into an ancestor
  await walkDisk(ctx, full, target, where.chain);
}

/** Whether one segment of a glob (no `/`, not `**`) matches a path segment, cached. */
const segmentMatchers = new Map<string, RegExp>();
function segmentMatches(globSegment: string, segment: string): boolean {
  let re = segmentMatchers.get(globSegment);
  if (re === undefined) {
    re = globToRegExp(globSegment);
    segmentMatchers.set(globSegment, re);
  }
  return re.test(segment);
}

/** Whether `glob` (brace-free, POSIX) could match a file below directory `dir`. */
function globReachesInto(glob: string, dir: string): boolean {
  const globSegments = glob.split("/");
  const dirSegments = dir.split("/");
  for (const [index, segment] of dirSegments.entries()) {
    const globSegment = globSegments[index];
    if (globSegment === undefined) return false;
    if (globSegment === "**") return true;
    if (!segmentMatches(globSegment, segment)) return false;
  }
  return globSegments.length > dirSegments.length;
}

/**
 * Whether a symlink the walk skipped could have been an input of the listing: a file its patterns
 * match and its ignore list keeps, or a directory a pattern reaches into that the ignore list does
 * not exclude whole.
 */
function couldBeInput(
  link: SkippedSymlink,
  input: {
    readonly includeMatchers: readonly RegExp[];
    readonly excludeMatchers: readonly RegExp[];
    readonly expanded: readonly string[];
    readonly ignore: readonly string[];
  },
): boolean {
  if (!link.isDir) {
    return (
      matchesAnyGlob(link.rel, input.includeMatchers) &&
      !matchesAnyGlob(link.rel, input.excludeMatchers)
    );
  }
  if (matchesAnyGlob(link.rel, pruneMatchers(input.ignore))) return false;
  return input.expanded.some((glob) => globReachesInto(glob, link.rel));
}

/** Directory walks (cached by ignore list, then directory) and named-file lookups under `root`. */
interface DiskWalker {
  readonly walkDir: (dir: string, ignore: readonly string[]) => Promise<WalkResult>;
  /** A named file: found, missing, or a symlink out of the root (not followed). */
  readonly statFile: (rel: string) => Promise<"file" | "missing" | "outside">;
  /** Forget cached walks (after a write). */
  readonly clear: () => void;
}

function diskWalker(root: string, options: DiskSourceProviderOptions): DiskWalker {
  let realRoot: Promise<string> | undefined;
  const resolveRoot = (): Promise<string> => {
    realRoot ??= realpath(root).catch(() => root);
    return realRoot;
  };
  /** Walks by ignore list (which prunes them), then by static directory. */
  const walkCache = new Map<string, Map<string, Promise<WalkResult>>>();

  const walk = async (dir: string, prune: readonly RegExp[]): Promise<WalkResult> => {
    const resolvedRoot = await resolveRoot();
    const out: string[] = [];
    const skipped: SkippedSymlink[] = [];
    const warnings: string[] = [];
    const onWarning = (message: string): void => {
      warnings.push(message);
    };
    const ctx: WalkContext = { root, realRoot: resolvedRoot, out, skipped, onWarning, prune };
    const start = path.join(root, dir);
    const realStart = await realpath(start).catch(() => start);
    // A base directory inside the root that resolves outside it (a symlink) is skipped, as the
    // walk skips such a symlink below it. A base the config itself places outside (`../shared/`)
    // is walked.
    const lexicallyInside = !dir.startsWith("../") && dir !== "..";
    if (lexicallyInside && !isInside(resolvedRoot, realStart)) {
      return { files: out, skipped: [{ rel: dir.replace(TRAILING_SLASH_RE, ""), isDir: true }] };
    }
    await walkDisk(ctx, start, realStart, []);
    // Subdirectories are walked concurrently: report warnings in a stable order.
    for (const warning of warnings.toSorted()) options.onWarning?.(warning);
    return { files: out, skipped };
  };

  const walkDir = (dir: string, ignore: readonly string[]): Promise<WalkResult> => {
    const prune = pruneMatchers(ignore);
    const key = prune.map((re) => re.source).join("\0");
    let cache = walkCache.get(key);
    if (cache === undefined) {
      cache = new Map();
      walkCache.set(key, cache);
    }
    for (const [cachedDir, cached] of cache) {
      if (isNestedDir(dir, cachedDir)) {
        return cached.then((result) =>
          cachedDir === dir
            ? result
            : {
                files: result.files.filter((file) => file.startsWith(dir)),
                skipped: result.skipped.filter((link) => link.rel.startsWith(dir)),
              },
        );
      }
    }
    const walked = walk(dir, prune);
    cache.set(dir, walked);
    return walked;
  };

  /** One named file, found with a `stat` instead of a walk, under the walk's skip rules. */
  const statFile = async (rel: string): Promise<"file" | "missing" | "outside"> => {
    const segments = rel.split("/");
    const dirs = segments.slice(0, -1);
    if (dirs.some((name, index) => isSkippedDir(name, index === 0))) return "missing";
    const full = path.join(root, rel);
    try {
      const real = await realpath(full);
      if (!rel.startsWith("../") && !isInside(await resolveRoot(), real)) return "outside";
      return (await stat(real)).isFile() ? "file" : "missing";
    } catch {
      return "missing";
    }
  };

  return {
    walkDir,
    statFile,
    clear: () => {
      walkCache.clear();
    },
  };
}

/**
 * Create a disk-backed `SourceProvider` rooted at `cwd`.
 *
 * Directory walks are cached per provider instance (keyed by static glob directory) so
 * repeated `listFiles` calls in one run cost a single traversal. The cache is dropped on
 * `writeFile`; create a new provider to observe files changed outside it.
 *
 * Symlinks are followed when their target stays inside the root (with a cycle guard); others are
 * skipped, a pattern's base directory included, with a warning when the patterns could have read
 * them. `node_modules`, `.git`, package-manager stores and framework caches are skipped at any
 * depth, `dist`, `build`, `out` and `coverage` only directly under the root, and directories an
 * ignore pattern excludes whole (`dir/**`) are not entered. A pattern without wildcards is looked
 * up with one `stat`.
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
  const { walkDir, statFile, clear } = diskWalker(root, options);
  /** Skipped symlinks already reported: walks are shared by listings, each warns once. */
  const reported = new Set<string>();

  return {
    kind: "disk",
    root,
    allowOutsideRoot: options.allowOutsideRoot === true,
    async listFiles(patterns, ignore = []) {
      const includeMatchers = compileGlobs(patterns);
      const excludeMatchers = compileGlobs(ignore);
      const expanded = patterns.flatMap((pattern) =>
        expandBraces(pattern).map((glob) => normalizePosixPath(glob)),
      );
      // A pattern without wildcards names one file: `stat` it rather than walk its directory.
      const named = expanded.filter((glob) => glob.length > 0 && !WILDCARD_RE.test(glob));
      const globs = expanded.filter((glob) => glob.length === 0 || WILDCARD_RE.test(glob));
      const dirs = collapseNestedDirs(globs.map((glob) => globStaticDir(glob)));
      const [walks, found] = await Promise.all([
        Promise.all(dirs.map((dir) => walkDir(dir, ignore))),
        Promise.all(
          named.map(async (file): Promise<WalkResult> => {
            const state = await statFile(file);
            if (state === "outside") return { files: [], skipped: [{ rel: file, isDir: false }] };
            return { files: state === "file" ? [file] : [], skipped: [] };
          }),
        ),
      ]);
      const results = [...walks, ...found];
      const skipped = results.flatMap((result) => result.skipped);
      if (skipped.length > 0) {
        const input = { includeMatchers, excludeMatchers, expanded, ignore };
        // Subdirectories are walked concurrently: report in a stable order.
        for (const link of skipped.toSorted((left, right) => (left.rel < right.rel ? -1 : 1))) {
          if (reported.has(link.rel) || !couldBeInput(link, input)) continue;
          reported.add(link.rel);
          options.onWarning?.(`Skipping symlink ${link.rel}: it points outside the project root.`);
        }
      }
      const matched = new Set<string>();
      for (const { files } of results) {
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
      clear();
      reported.clear();
    },
    async writeFiles(written) {
      try {
        await writeProjectFiles(root, written, { allowOutsideRoot: options.allowOutsideRoot });
      } finally {
        clear();
        reported.clear();
      }
    },
    async deleteFile(filePath) {
      // Deletes stay inside the root, whatever allowOutsideRoot lets writes do.
      await deleteProjectFile(root, filePath);
      clear();
    },
  };
}

/** Real paths of directories, for {@link realDirOf}; cleared when it reaches the bound. */
const realDirs = new Map<string, string>();
const MAX_REAL_DIRS = 10_000;

/**
 * Real path of the directory `dir` (symlinks resolved, as bundlers report module ids), cached: the
 * build transforms ask for module ids outside the root on every call. A directory that does not
 * exist keeps its missing part under the real path of its nearest existing ancestor.
 *
 * @param dir - Absolute directory path.
 * @returns Its real path, or `dir`.
 */
export function realDirOf(dir: string): string {
  let real = realDirs.get(dir);
  if (real === undefined) {
    try {
      real = realpathSync.native(dir);
    } catch {
      // Not there (yet): resolve the nearest directory that is, and keep the rest.
      const parent = path.dirname(dir);
      real = parent === dir ? dir : path.join(realDirOf(parent), path.basename(dir));
    }
    if (realDirs.size >= MAX_REAL_DIRS) realDirs.clear();
    realDirs.set(dir, real);
  }
  return real;
}

/**
 * `file` with the symlinks of its directory resolved ({@link realDirOf}); the file name is kept.
 *
 * @param file - Absolute file path.
 * @returns The path under the real directory.
 */
export function realPathOf(file: string): string {
  return path.join(realDirOf(path.dirname(file)), path.basename(file));
}
