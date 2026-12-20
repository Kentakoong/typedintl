/**
 * `typedintl import --base`: the three trees of a port (the branch's file now, its copy at the base
 * revision, the target's language files) read, and compared by {@link sinceBase}.
 */

import path from "node:path";
import type { CliConfig } from "../project/config.js";
import type { SourceProvider } from "../types.js";
import {
  type ConflictChoice,
  fileAtRef,
  parseBase,
  type SinceBase,
  sinceBase,
} from "./base-words.js";
import { projectWords } from "./tms-project.js";

/** An exchange file's words, and the entries it lists without a translation to import. */
export interface ExchangeWords {
  readonly messages: Record<string, unknown>;
  /** Entries left out of `messages` (dotted keys), as `importCatalog` reports them. */
  readonly skipped?: Readonly<Record<string, readonly string[]>> | undefined;
}

/** `--in`'s keys left out of its words, nested at `segments` (dotted). */
function listedKeys(words: ExchangeWords, segments: readonly string[]): string[] {
  const prefix = segments.length === 0 ? "" : `${segments.join(".")}.`;
  return Object.values(words.skipped ?? {}).flatMap((keys) => keys.map((key) => prefix + key));
}

/** What `import --base` compares. */
export interface ImportSinceInput {
  /** The imported file (`--in`), as given. */
  readonly file: string;
  /** `--base <ref>` or `--base <ref>:<path>`. */
  readonly base: string;
  readonly prune: boolean;
  readonly onConflict: ConflictChoice;
  /** The locale whose language files are the target. */
  readonly locale: string;
  /** Reads an exchange file's words, and the keys it lists untranslated (dotted). */
  readonly read: (text: string) => ExchangeWords;
  /** The namespace's keys `--out <file.ts>` names, above the file's words (else none). */
  readonly segments: readonly string[];
}

/**
 * What `--in` changed since its copy at the base revision, against the target's language files.
 *
 * @param sources - The project, on disk (git runs in its root).
 * @param config - Its config.
 * @param input - The file, the revision and the options.
 * @returns What {@link sinceBase} found.
 * @throws When the project is not on disk, `--in` is outside it and `--base` names no path, the
 *   revision names no commit, or a file cannot be read.
 */
export async function importSince(
  sources: SourceProvider,
  config: CliConfig,
  input: ImportSinceInput,
): Promise<SinceBase> {
  const { root } = sources;
  if (root === undefined) throw new Error("--base needs the project on disk, in a git repository.");
  const spec = parseBase(input.base);
  const relative = path.relative(root, path.resolve(root, input.file)).replaceAll("\\", "/");
  if (spec.path === undefined && (relative.startsWith("../") || path.isAbsolute(relative))) {
    throw new Error(
      `${input.file} is outside the project, so its copy at "${spec.ref}" has no path here: name it with --base <ref>:<path> (the path from the repository root).`,
    );
  }
  const [before, now, target] = await Promise.all([
    fileAtRef(root, spec.ref, spec.path ?? `./${relative}`),
    sources.readFile(input.file),
    projectWords(sources, config, input.locale),
  ]);
  const nest = (words: Record<string, unknown>): Record<string, unknown> =>
    input.segments.reduceRight<Record<string, unknown>>(
      (inner, segment) => ({ [segment]: inner }),
      words,
    );
  const branch = input.read(now);
  return sinceBase({
    base: nest(before === undefined ? {} : input.read(before).messages),
    branch: nest(branch.messages),
    listed: listedKeys(branch, input.segments),
    target,
    prune: input.prune,
    onConflict: input.onConflict,
  });
}
