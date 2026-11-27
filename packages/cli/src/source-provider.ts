import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SourceProvider } from "./types.js";

const LEADING_DOT_SLASH_RE = /^\.\//u;
const LEADING_SLASHES_RE = /^\/+/u;
const BRACE_GROUP_RE = /\{([^{}]+)\}/u;

function normalizePosixPath(rawPath: string): string {
  return rawPath
    .replaceAll("\\", "/")
    .replace(LEADING_DOT_SLASH_RE, "")
    .replace(LEADING_SLASHES_RE, "");
}

function expandBraces(pattern: string): string[] {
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

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".tsbuild",
  "dist",
  "coverage",
  ".next",
  ".turbo",
  "build",
  "out",
  ".vercel",
  ".svelte-kit",
  ".output",
]);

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

/** Reduce directories to the minimal set where none is nested inside another. */
function collapseNestedDirs(dirs: Iterable<string>): string[] {
  const sorted = Array.from(new Set(dirs)).toSorted();
  const out: string[] = [];
  for (const dir of sorted) {
    const last = out.at(-1);
    if (last !== undefined && dir.startsWith(last)) continue;
    out.push(dir);
  }
  return out;
}

async function walkDisk(dir: string, root: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const subdirs: Promise<void>[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      subdirs.push(walkDisk(path.join(dir, entry.name), root, out));
    } else if (entry.isFile()) {
      const rel = path.relative(root, path.join(dir, entry.name));
      out.push(normalizePosixPath(rel));
    }
  }
  await Promise.all(subdirs);
}

/**
 * Create a disk-backed `SourceProvider` rooted at `cwd`.
 *
 * Directory walks are cached per provider instance (keyed by static glob directory) so
 * repeated `listFiles` calls in one run cost a single traversal. The cache is dropped on
 * `writeFile`; create a new provider to observe files changed outside it.
 *
 * @param cwd - Root directory; paths passed to the provider are relative to it.
 * @returns A provider reading and writing real files under `cwd`.
 * @example
 * ```ts
 * const sources = createDiskSourceProvider("./apps/web");
 * const result = await checkProject(sources, await loadCliConfig(sources));
 * ```
 */
export function createDiskSourceProvider(cwd: string = process.cwd()): SourceProvider {
  const root = path.resolve(cwd);
  const walkCache = new Map<string, Promise<readonly string[]>>();

  const walkDir = (dir: string): Promise<readonly string[]> => {
    for (const [cachedDir, cached] of walkCache) {
      if (dir.startsWith(cachedDir)) {
        return cached.then((files) =>
          cachedDir === dir ? files : files.filter((file) => file.startsWith(dir)),
        );
      }
    }
    const walked = (async (): Promise<readonly string[]> => {
      const out: string[] = [];
      await walkDisk(path.join(root, dir), root, out);
      return out;
    })();
    walkCache.set(dir, walked);
    return walked;
  };

  return {
    kind: "disk",
    root,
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
      const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(root, filePath);
      await mkdir(path.dirname(resolved), { recursive: true });
      await writeFile(resolved, content, "utf8");
      walkCache.clear();
    },
  };
}
