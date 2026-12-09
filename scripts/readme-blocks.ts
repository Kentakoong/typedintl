// Generated regions of the READMEs, between marker comments that render as nothing:
//
//   <!-- name:start --> ... <!-- name:end -->   a block (a table, a list)
//   <!-- name -->value<!-- /name -->             an inline value in a sentence
//
// Scripts rebuild a region from its source of truth, format the file with the repo's oxfmt (so
// `pnpm format` and the generator agree), then either write it (`--write`) or report it as stale.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "..");

function escapeRegExp(text: string): string {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
}

/** Replaces the block between `<!-- name:start -->` and `<!-- name:end -->`. */
export function replaceBlock(content: string, file: string, name: string, body: string): string {
  const start = `<!-- ${name}:start -->`;
  const end = `<!-- ${name}:end -->`;
  const from = content.indexOf(start);
  const to = content.indexOf(end);
  if (from === -1 || to === -1 || to < from) {
    throw new Error(`[typedintl] ${relative(ROOT, file)}: missing "${start}" ... "${end}" markers`);
  }
  return `${content.slice(0, from + start.length)}\n\n${body.trim()}\n\n${content.slice(to)}`;
}

/** Replaces every inline `<!-- name -->value<!-- /name -->`; throws when there is none. */
export function replaceInline(content: string, file: string, name: string, value: string): string {
  const pattern = new RegExp(
    `(<!-- ${escapeRegExp(name)} -->).*?(<!-- /${escapeRegExp(name)} -->)`,
    "gu",
  );
  if (!pattern.test(content)) {
    throw new Error(`[typedintl] ${relative(ROOT, file)}: missing "<!-- ${name} -->" marker`);
  }
  return content.replaceAll(
    pattern,
    (_match, open: string, close: string) => `${open}${value}${close}`,
  );
}

/** Formats Markdown with the repo's oxfmt config (the same output `pnpm format:fix` writes). */
function formatMarkdown(content: string, file: string): string {
  return execFileSync(
    resolve(ROOT, "node_modules/.bin/oxfmt"),
    [`--stdin-filepath=${relative(ROOT, file)}`],
    { cwd: ROOT, input: content, encoding: "utf8" },
  );
}

/**
 * Applies `update` to each file. With `write`, saves the files that changed; without, leaves them
 * alone. Returns the files whose generated regions were stale (repo-relative).
 */
export function syncReadmes(
  files: readonly string[],
  update: (content: string, file: string) => string,
  write: boolean,
): string[] {
  const stale: string[] = [];
  for (const rel of files) {
    const file = resolve(ROOT, rel);
    const current = readFileSync(file, "utf8");
    const next = formatMarkdown(update(current, file), file);
    if (next === current) continue;
    stale.push(rel);
    if (write) writeFileSync(file, next);
  }
  return stale;
}
