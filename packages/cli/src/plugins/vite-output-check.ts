import { readdir } from "node:fs/promises";
import path from "node:path";
import type { ClientBuild } from "./namespace-chunks.js";

// The end of a server build that read a client build's hand-over checks that every file the
// hand-over names is in the client's output folder: the words files a server with
// `serverWords: "client"` reads, and every file a preload hint names, in every locale. A file
// that is not there would fail a request, or hint a URL that answers 404. One listing of each
// folder the files are in (`assets/`), so it costs milliseconds on a large app.

/** A file the hand-over names that the client's output folder does not hold. */
export interface MissingFile {
  /** Its path in the client's output folder. */
  readonly file: string;
  /** The ids of the namespaces whose words it holds, by locale. */
  readonly locales: ReadonlyMap<string, readonly string[]>;
}

/** A URL every page resolves alike (a file `experimental.renderBuiltUrl` named): not a file here. */
const URL_RE = /^(?:\/|[a-z][\d+.a-z-]*:)/iu;

/** File → locale → the ids of the namespaces it holds there, of every file the hand-over names. */
function namedFiles(built: ClientBuild): Map<string, Map<string, Set<string>>> {
  const out = new Map<string, Map<string, Set<string>>>();
  const add = (file: string, locale: string, id: string): void => {
    if (URL_RE.test(file)) return;
    let locales = out.get(file);
    if (locales === undefined) out.set(file, (locales = new Map<string, Set<string>>()));
    let ids = locales.get(locale);
    if (ids === undefined) locales.set(locale, (ids = new Set<string>()));
    ids.add(id);
  };
  for (const [id, entry] of Object.entries(built.words)) {
    for (const locale of entry.locales) add(`${entry.stem.replace("*", locale)}.json`, locale, id);
  }
  const { files, locales } = built.chunks;
  for (const [locale, byId] of Object.entries(locales)) {
    for (const [id, indexes] of Object.entries(byId)) {
      for (const index of indexes) {
        const file = files[index];
        if (file !== undefined) add(file, locale, id);
      }
    }
  }
  return out;
}

/**
 * The files a client build's hand-over names that its output folder does not hold.
 *
 * @param dir - The client build's absolute output folder.
 * @param built - The hand-over the server build read.
 * @param base - The path of Vite's `base` (`/app/`): a file is there under it too, for an app
 *   that moves its client output below its base path when the client build closes.
 * @returns The missing files, sorted.
 */
export async function missingFiles(
  dir: string,
  built: ClientBuild,
  base = "/",
): Promise<MissingFile[]> {
  const named = namedFiles(built);
  const folders = new Map<string, Promise<ReadonlySet<string>>>();
  const listed = (folder: string): Promise<ReadonlySet<string>> => {
    let names = folders.get(folder);
    if (names === undefined) {
      names = readdir(path.join(dir, folder)).then(
        (entries) => new Set(entries),
        () => new Set(),
      );
      folders.set(folder, names);
    }
    return names;
  };
  const missing: MissingFile[] = [];
  await Promise.all(
    [...named].map(async ([file, locales]) => {
      const name = path.posix.basename(file);
      if ((await listed(path.posix.dirname(file))).has(name)) return;
      if (
        base !== "/" &&
        (await listed(path.posix.join(base, path.posix.dirname(file)))).has(name)
      ) {
        return;
      }
      missing.push({
        file,
        locales: new Map([...locales].map(([locale, ids]) => [locale, [...ids].toSorted()])),
      });
    }),
  );
  return missing.toSorted((left, right) => (left.file < right.file ? -1 : 1));
}

/** How many missing files the message lists before it counts the rest. */
const LISTED = 10;

/**
 * The error of a server build whose client build's output lacks files the server reads or hints.
 *
 * @param missing - The missing files.
 * @param where - The client's output folder as the message shows it, and the file the hand-over
 *   was read from (`undefined`: this process's own client build).
 * @returns The message.
 */
export function missingFilesMessage(
  missing: readonly MissingFile[],
  where: { readonly dir: string; readonly source: string | undefined },
): string {
  const lines = missing.slice(0, LISTED).map(({ file, locales }) => {
    const held = [...locales].map(([locale, ids]) => `${locale}: ${ids.join(", ")}`).join("; ");
    return `  - ${file} (${held})`;
  });
  if (missing.length > LISTED) lines.push(`  - and ${missing.length - LISTED} more`);
  const cause =
    where.source === undefined
      ? "The client build of this run wrote them, and they were gone when the server build " +
        "ended: a later build into the same folder, or a step that moves or deletes files, " +
        "removed them."
      : `The record of the client build (${where.source}) is of an earlier build than the ` +
        "folder holds: build the client again, then the server, on the same machine.";
  return [
    `[typedintl] The client output ${where.dir} has no file for ${missing.length} of the words ` +
      "files this server build reads or hints (file, then locale: namespaces):",
    ...lines,
    `${cause} A server would fail to read them, or hint a URL that answers 404.`,
  ].join("\n");
}
