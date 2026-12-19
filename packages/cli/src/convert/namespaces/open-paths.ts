import path from "node:path";
import { isObj } from "@typedintl/shared";
import { LOCALE_EXPORTS_KEY } from "../../project/locale-imports.js";
import { bestKey, leaves, matchPattern, RESOLVE_EXTENSIONS } from "./resolve.js";

/** A package's `exports`, by subpath. */
export type ExportsMap = Readonly<Record<string, unknown>>;

/** The subpaths `"./locales/*"` takes over. */
const LOCALES = LOCALE_EXPORTS_KEY.slice(0, -1);
const EXTENSION_RE = /(?:\.d)?\.[^./]+$/u;
const INDEX_RE = /\/index$/u;

/**
 * Every other path into a package that had no `exports`: the file a path names (Node takes the
 * first target), else the one a bundler or TypeScript finds without its extension, or in a folder.
 */
export const EVERY_PATH = {
  "./*": ["./*", "./*.ts", "./*.tsx", "./*.js", "./*/index.ts", "./*/index.tsx", "./*/index.js"],
} as const;

/** The file of `files` a target (`./src/field`) names: itself, else as a bundler finds it. */
function fileAt(target: string, files: ReadonlySet<string>): string | undefined {
  return [
    target,
    ...RESOLVE_EXTENSIONS.map((extension) => `${target}${extension}`),
    ...RESOLVE_EXTENSIONS.map((extension) => `${target}/index${extension}`),
  ].find((file) => files.has(file));
}

/** The file `subpath` names through `map`. */
function fileOf(map: ExportsMap, subpath: string, files: ReadonlySet<string>): string | undefined {
  const found = bestKey(Object.keys(map), subpath);
  if (found === undefined) return undefined;
  for (const target of leaves(map[found.key], found.star)) {
    const file = fileAt(target, files);
    if (file !== undefined) return file;
  }
  return undefined;
}

/**
 * Whether `map` closes `subpath` on purpose: its entry is `null` under every condition. `"./*": null`
 * closes nothing by name: it is what a package without the entry has.
 */
function isClosed(map: unknown, subpath: string): boolean {
  if (!isSubpathMap(map)) return false;
  const found = bestKey(Object.keys(map), subpath);
  return found !== undefined && found.key !== "./*" && leaves(map[found.key], "").length === 0;
}

/** The ways to write a file's path: whole, without its extension, as its folder's index. */
function written(file: string): string[] {
  const bare = file.replace(EXTENSION_RE, "");
  return [file, bare, bare.replace(INDEX_RE, "")];
}

/** The subpaths under `./locales/` a file in a `locales` folder has by its place. */
function placesOf(file: string): string[] {
  const at = file.indexOf(LOCALES.slice(1));
  return at === -1 ? [] : written(`.${file.slice(at)}`);
}

/**
 * Whether a package keeps a namespace to itself: it closes its subpath, or the folder its file is in
 * while nothing else opens the subpath.
 *
 * @param map - The package's `exports`.
 * @param subpath - The namespace's (`./locales/secret`).
 * @param file - Its file, as a target (`./src/locales/secret/en.ts`).
 * @param isOpen - Whether the subpath names a file through `map`.
 */
export const closesNamespace = (
  map: unknown,
  subpath: string,
  file: string,
  isOpen: boolean,
): boolean => !isOpen && [subpath, ...placesOf(file)].some((name) => isClosed(map, name));

/** The subpaths under `./locales/` that `map` opens, with the file each names. */
function openLocales(map: ExportsMap, files: ReadonlySet<string>): Map<string, string> {
  const open = new Map<string, string>();
  const names = [...files].flatMap((file) => written(file));
  for (const [key, value] of Object.entries(map)) {
    for (const target of leaves(value, "*")) {
      for (const name of names) {
        const star = matchPattern(target, name);
        const subpath = star === undefined ? "" : key.replace("*", star);
        const file = subpath.startsWith(LOCALES) ? fileOf(map, subpath, files) : undefined;
        if (file !== undefined) open.set(subpath, file);
      }
    }
  }
  return open;
}

/** An `exports` value with its `*` as `star`, its conditions kept. */
function withStar(value: unknown, star: string): unknown {
  if (typeof value === "string") return value.replaceAll("*", star);
  if (Array.isArray(value)) return value.map((item) => withStar(item, star));
  if (!isObj(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, withStar(item, star)]),
  );
}

/** An `exports` value with the last `star` of each path as `*`. */
function withFamily(value: unknown, star: string): unknown {
  if (typeof value === "string") {
    const at = value.lastIndexOf(star);
    return at === -1 ? value : `${value.slice(0, at)}*${value.slice(at + star.length)}`;
  }
  if (Array.isArray(value)) return value.map((item) => withFamily(item, star));
  if (!isObj(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, withFamily(item, star)]),
  );
}

/** What a subpath mapped to: through the package's own entry, or as the file it is. */
function valueOf(before: ExportsMap, subpath: string, file: string): unknown {
  // A package without `exports` had no entry: the file itself, which Node finds too.
  if (before === EVERY_PATH) return file;
  const found = bestKey(Object.keys(before), subpath);
  return found === undefined ? file : withStar(before[found.key], found.star);
}

/**
 * The part of a language file's subpath that stands for its whole family: its extension
 * (`"./locales/*.ts"`), or its language (`"./locales/*\/th"`, `"./locales/th/*"`).
 */
function familyOf(
  subpath: string,
  locales: readonly string[],
): { readonly key: string; readonly star: string } | undefined {
  const rest = subpath.slice(LOCALES.length);
  const extension = EXTENSION_RE.exec(rest)?.[0];
  if (extension !== undefined) {
    return { key: `${LOCALES}*${extension}`, star: rest.slice(0, -extension.length) };
  }
  for (const locale of locales) {
    if (rest.endsWith(`/${locale}`)) {
      return { key: `${LOCALES}*/${locale}`, star: rest.slice(0, -locale.length - 1) };
    }
    if (rest.startsWith(`${locale}/`)) {
      return { key: `${LOCALES}${locale}/*`, star: rest.slice(locale.length + 1) };
    }
  }
  return undefined;
}

/** What joins a package's `exports`, and the subpaths of the namespaces that stay closed. */
interface LocaleExports {
  readonly entries: Readonly<Record<string, unknown>>;
  readonly closed: readonly string[];
}

/**
 * `"./locales/*"` for a package's `exports`, with the entries that keep open what it would close: the
 * paths under `locales/` that named a file through another entry (or, without `exports`, as they
 * are), and no longer would. A few patterns where they do, else one entry per path. What the package
 * closes with `null` stays closed, a namespace of a closed folder too.
 *
 * @param before - The map as it was ({@link EVERY_PATH} for a package without `exports`).
 * @param target - What `"./locales/*"` maps to now.
 * @param files - The package's files, as targets (`./src/field.ts`).
 * @param locales - The package's languages.
 * @returns The entries to add, and the namespaces' subpaths that stay closed.
 */
export function localeExports(
  before: ExportsMap,
  target: string,
  files: ReadonlySet<string>,
  locales: readonly string[],
): LocaleExports {
  const open = openLocales(before, files);
  const added: Record<string, unknown> = isClosed(before, LOCALE_EXPORTS_KEY)
    ? {}
    : { [LOCALE_EXPORTS_KEY]: target };
  const now = (): ExportsMap => ({ ...before, ...added });
  // A path that names a file either way is a namespace's name now.
  const lost = [...open].filter(([subpath]) => fileOf(now(), subpath, files) === undefined);
  for (const [subpath, file] of lost) {
    const family = familyOf(subpath, locales);
    if (family === undefined || family.star === "") continue;
    if (family.key in before || family.key in added) continue;
    // The mapping of this path, with what varies in the family as `*` again.
    added[family.key] = withFamily(valueOf(before, subpath, file), family.star);
  }
  const named = [...files].flatMap((file) => {
    const star = matchPattern(target, file);
    return star === undefined ? [] : [[`${LOCALES}${star}`, file] as const];
  });
  const closed = named.flatMap(([subpath, file]) =>
    closesNamespace(before, subpath, file, open.has(subpath)) ? [subpath] : [],
  );
  for (const [subpath, file] of named) {
    if (closed.includes(subpath) || fileOf(now(), subpath, files) === file) continue;
    added[subpath] = file;
  }
  for (const [subpath, file] of lost) {
    if (fileOf(now(), subpath, files) !== file) added[subpath] = valueOf(before, subpath, file);
  }
  const shut = [...files]
    .flatMap((file) => placesOf(file))
    .filter((name) => isClosed(before, name));
  for (const subpath of new Set([...closed, ...shut])) {
    if (fileOf(now(), subpath, files) !== undefined) added[subpath] = null;
  }
  return { entries: added, closed };
}

/**
 * What `"."` is for a package without `exports`: its `types`, what bundlers read (`module`) and
 * what Node does (`main`, else its index), each under its condition; one file alone is a string.
 *
 * @param field - Reads a member of its `package.json`.
 * @param files - The package's files, as targets.
 * @returns The entry, or `undefined` for a package with none.
 */
export function rootEntry(
  field: (name: string) => unknown,
  files: ReadonlySet<string>,
): string | Record<string, string> | undefined {
  const read = (name: string): string | undefined => {
    const value = field(name);
    if (typeof value !== "string" || value === "") return undefined;
    const target = `./${path.posix.normalize(value)}`;
    // `"main": "lib/index"`; a file a build makes is not there yet.
    return fileAt(target, files) ?? target;
  };
  const conditions: readonly (readonly [string, string | undefined])[] = [
    ["types", read("types") ?? read("typings")],
    ["module", read("module")],
    ["default", read("main") ?? fileAt("./index", files) ?? read("module")],
  ];
  const found = conditions.filter(
    (entry): entry is readonly [string, string] => entry[1] !== undefined,
  );
  const targets = new Set(found.map(([, file]) => file));
  const [only] = targets;
  return targets.size > 1 ? Object.fromEntries(found) : only;
}

/** Whether `exports` maps subpaths (not one entry, or its conditions). */
export const isSubpathMap = (exports: unknown): exports is ExportsMap =>
  isObj(exports) && Object.keys(exports).some((key) => key.startsWith("."));
