import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SourceProvider } from "./types.js";

const LEADING_DOT_SLASH_RE = /^\.\//u;
const LEADING_SLASHES_RE = /^\/+/u;
const BRACE_GROUP_RE = /\{([^{}]+)\}/u;

function normalizePosixPath(p: string): string {
  return p.replaceAll("\\", "/").replace(LEADING_DOT_SLASH_RE, "").replace(LEADING_SLASHES_RE, "");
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
  let re = "^";
  let i = 0;
  while (i < norm.length) {
    const ch = norm[i] ?? "";
    if (ch === "*") {
      if (norm[i + 1] === "*") {
        if (norm[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 3;
        } else {
          re += ".*";
          i += 2;
        }
      } else {
        re += "[^/]*";
        i += 1;
      }
    } else if (ch === "?") {
      re += "[^/]";
      i += 1;
    } else if ("\\^$.|+()[]{}".includes(ch)) {
      re += `\\${ch}`;
      i += 1;
    } else {
      re += ch;
      i += 1;
    }
  }
  re += "$";
  return new RegExp(re, "u");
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

/** Create an in-memory `SourceProvider` for zero-disk-I/O testing and programmatic runs. */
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

const SKIP_DIRS = new Set(["node_modules", ".git", ".tsbuild", "dist", "coverage"]);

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

/** Create a stateless disk-backed `SourceProvider` rooted at `cwd`. */
export function createDiskSourceProvider(cwd: string = process.cwd()): SourceProvider {
  const root = path.resolve(cwd);

  return {
    kind: "disk",
    async listFiles(patterns, ignore = []) {
      const includeMatchers = compileGlobs(patterns);
      const excludeMatchers = compileGlobs(ignore);
      const allFiles: string[] = [];
      await walkDisk(root, root, allFiles);
      const matched = allFiles.filter(
        (filePath) =>
          matchesAnyGlob(filePath, includeMatchers) && !matchesAnyGlob(filePath, excludeMatchers),
      );
      matched.sort();
      return matched;
    },
    readFile(filePath) {
      const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(root, filePath);
      return readFile(resolved, "utf8");
    },
    async writeFile(filePath, content) {
      const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(root, filePath);
      await mkdir(path.dirname(resolved), { recursive: true });
      await writeFile(resolved, content, "utf8");
    },
  };
}
