import { readFile } from "node:fs/promises";
import path from "node:path";
import { createDiskSourceProvider } from "../../project/source-provider.js";
import { lineOf } from "./ast.js";
import { gitIgnored } from "./git.js";
import { importedSpecifiers } from "./imports.js";
import type { SpecifierResolver } from "./resolve.js";

/** Files that may import a catalog: scripts, and the components that hold one. */
const IMPORTING_GLOB = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,vue,svelte,astro,mdx}";
/** Dependencies and tool caches. Build output is read: it may run from a catalog's source. */
const CACHES = [
  "**/node_modules/**",
  "**/.git/**",
  "**/.next/**",
  "**/.output/**",
  "**/.turbo/**",
  "**/coverage/**",
];
/** Files read at a time. */
const BATCH = 64;

/** An import in a file the run does not rewrite, resolved before anything changed. */
export interface OutsideImport {
  readonly file: string;
  readonly line: number;
  readonly specifier: string;
  /** The file it names; `undefined` for an alias the codemod cannot follow. */
  readonly target: string | undefined;
  /** Whether git ignores the importing file: it counts as an importer, and nothing is said of it. */
  readonly ignored: boolean;
}

/**
 * The imports of every file of the workspace the run does not rewrite, whether or not its package
 * has a typedintl config: a service, a script Node runs, a file git ignores. They keep importing what
 * they import, so it must stay, and stay reachable.
 *
 * @param resolver - Resolves them, as the workspace is before the run changes it.
 * @param known - The files the run rewrites, and the catalogs.
 * @param included - Files a project's `include` lists, wherever they are.
 * @returns The imports that name a file of the workspace, or might.
 */
export async function outsideImports(
  resolver: SpecifierResolver,
  known: ReadonlySet<string>,
  included: Iterable<string>,
): Promise<OutsideImport[]> {
  const { root } = resolver;
  const listed = await createDiskSourceProvider(root).listFiles([IMPORTING_GLOB], CACHES);
  const all = new Set([...listed.map((file) => path.join(root, file)), ...included]);
  const files = [...all].filter((file) => !known.has(file)).toSorted();
  const ignored = await gitIgnored(root);
  const found: OutsideImport[] = [];
  for (let start = 0; start < files.length; start += BATCH) {
    const batch = files.slice(start, start + BATCH);
    // oxlint-disable-next-line no-await-in-loop -- A bounded number of files in memory
    const codes = await Promise.all(batch.map((file) => readFile(file, "utf8").catch(() => "")));
    for (const [at, file] of batch.entries()) {
      const code = codes[at] ?? "";
      for (const { specifier, start: offset } of importedSpecifiers(file, code)) {
        const resolved = resolver.resolve(file, specifier);
        if (resolved.kind === "external") continue;
        // A missing relative path names nothing.
        if (resolved.kind === "unresolved" && specifier.startsWith(".")) continue;
        found.push({
          file,
          line: lineOf(code, offset),
          specifier,
          target: resolved.kind === "file" ? resolved.file : undefined,
          ignored: ignored(file),
        });
      }
    }
  }
  return found;
}

const EXTENSION_RE = /\.[^./]+$/u;
const INDEX_RE = /\/index$/u;

/** The last name of a path, without its extension or `/index`. */
const lastName = (file: string): string =>
  path.posix.basename(file.replaceAll("\\", "/").replace(EXTENSION_RE, "").replace(INDEX_RE, ""));

/** Whether an alias that cannot be followed may name `file`: their paths end the same. */
export const mayName = (specifier: string, file: string): boolean =>
  lastName(specifier) === lastName(file);
