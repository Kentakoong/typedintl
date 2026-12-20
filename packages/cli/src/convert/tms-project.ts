/**
 * `typedintl export` and `import` on a project's catalog modules: a locale's words read from its
 * namespace language files, nested by namespace, and translations written back into them.
 */

import { isObj } from "@typedintl/shared";
import {
  catalogFilesInMergeOrder,
  type ListedCatalogFile,
  parseModuleCatalog,
  type UnresolvedCatalogValue,
} from "../catalog/catalog.js";
import { matchCatalogEntry } from "../catalog/patterns.js";
import type { CliConfig } from "../project/config.js";
import { writeAllFiles } from "../project/project-path.js";
import type { SourceProvider } from "../types.js";
import {
  languageFileWith,
  leafKeys,
  type PlannedFile,
  plainValue,
  shaped,
  withoutExtra,
} from "./language-file-words.js";

const JSON_EXT_RE = /\.json$/iu;

const GLOB_META_RE = /[*?[\]{}]/u;
const BOM_RE = /^\uFEFF/u;

/**
 * The words of one catalog file: a JSON object, or the catalog object of a module (a language
 * file's `defineMessages({ ... })` or `{ ... } satisfies TranslationOf<…>`), read without running it.
 *
 * @param sources - Reads the file.
 * @param file - Its path, relative to the root.
 * @param skipped - Receives the values of a module that cannot be read without running it
 *   (`file:line:column (why)`): they are not in the words.
 * @returns The words.
 * @throws When the file does not parse, or is not an object.
 */
export async function readCatalogWords(
  sources: SourceProvider,
  file: string,
  skipped?: string[],
): Promise<Record<string, unknown>> {
  const content = await sources.readFile(file);
  const unresolved: UnresolvedCatalogValue[] = [];
  const value: unknown = JSON_EXT_RE.test(file)
    ? JSON.parse(content.replace(BOM_RE, ""))
    : plainValue(parseModuleCatalog(file, content, unresolved));
  for (const item of unresolved)
    skipped?.push(`${file}:${item.line}:${item.column} (${item.reason})`);
  if (!isObj(value)) throw new Error(`Expected a catalog object in ${file}`);
  return value;
}

/** `words` merged into `target` at the dotted `namespace` (objects merge; a later value wins). */
function mergeAt(target: Record<string, unknown>, namespace: string, words: unknown): void {
  let node = target;
  const segments = namespace === "" ? [] : namespace.split(".");
  for (const segment of segments.slice(0, -1)) {
    const current = node[segment];
    const next: Record<string, unknown> = isObj(current) ? current : {};
    node[segment] = next;
    node = next;
  }
  const last = segments.at(-1);
  if (last === undefined) {
    if (isObj(words)) deepMerge(node, words);
    return;
  }
  const current = node[last];
  if (isObj(current) && isObj(words)) deepMerge(current, words);
  else node[last] = words;
}

function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(source)) {
    const current = target[key];
    if (isObj(current) && isObj(value)) deepMerge(current, value);
    else target[key] = value;
  }
}

/**
 * A locale's words across the config's catalog modules, each namespace nested at its dotted path
 * (`checkout.title` for `title` in the `checkout` namespace), merged in the order the runtime
 * merges them.
 *
 * @param sources - Reads the files.
 * @param config - The project's config.
 * @param locale - The locale.
 * @param skipped - Receives the values {@link readCatalogWords} cannot read.
 * @returns The words; none for a declared locale that has no catalog yet.
 * @throws When the config lists no catalog of the default locale, `locale` is not declared, or a
 *   namespace's key lies where another namespace is.
 */
export async function projectWords(
  sources: SourceProvider,
  config: CliConfig,
  locale: string,
  skipped?: string[],
): Promise<Record<string, unknown>> {
  const listed = (await catalogFilesInMergeOrder(sources, config)).filter(
    (entry) => entry.locale === locale,
  );
  const declared = config.locales ?? [];
  if (listed.length === 0 && (locale === config.defaultLocale || !declared.includes(locale))) {
    throw new Error(
      locale === config.defaultLocale || declared.length === 0
        ? `The config's "catalogs" list no catalog of the locale "${locale}".`
        : `"${locale}" is not one of the config's "locales" (${declared.join(", ")}).`,
    );
  }
  const read = await Promise.all(
    listed.map((entry) => readCatalogWords(sources, entry.file, skipped)),
  );
  return nestedWords(listed, read);
}

/**
 * The words of `listed` (read as `read`), each namespace nested at its path.
 *
 * @throws When a namespace's key lies where another namespace is ({@link namespaceOverlap}).
 */
function nestedWords(
  listed: readonly ListedCatalogFile[],
  read: readonly Record<string, unknown>[],
): Record<string, unknown> {
  const overlap = namespaceOverlap(listed.map((entry, at) => ({ ...entry, words: read[at] })));
  if (overlap !== undefined) throw new Error(overlap);
  const words: Record<string, unknown> = {};
  for (const [at, entry] of listed.entries()) mergeAt(words, entry.namespace, read[at]);
  return words;
}

/**
 * The first key of a namespace that lies where a deeper namespace of the same locale is (the key
 * `payment` of `checkout` beside the namespace `checkout.payment`), or a message on its way: in an
 * exchange file both are below `checkout.payment`, so their words cannot be told apart.
 *
 * @param entries - Language files of one locale, with their words.
 * @returns What to fix, or `undefined` when none overlap.
 */
export function namespaceOverlap(
  entries: readonly {
    readonly file: string;
    readonly namespace: string;
    readonly words: unknown;
  }[],
): string | undefined {
  for (const child of entries) {
    for (const parent of entries) {
      const prefix = parent.namespace === "" ? "" : `${parent.namespace}.`;
      if (child.namespace === parent.namespace || !child.namespace.startsWith(prefix)) continue;
      const segments = child.namespace.slice(prefix.length).split(".");
      let node: unknown = parent.words;
      for (const [at, segment] of segments.entries()) {
        if (!isObj(node) || !Object.hasOwn(node, segment)) break;
        node = node[segment];
        if (at < segments.length - 1 && typeof node !== "string") continue;
        const key = `${prefix}${segments.slice(0, at + 1).join(".")}`;
        return `The key "${key}" of the namespace "${parent.namespace}" (${parent.file}) lies where the namespace "${child.namespace}" (${child.file}) is: an exchange file cannot tell their words apart. Rename the key, or move its words into the namespace.`;
      }
    }
  }
  return undefined;
}

const depth = (namespace: string): number => (namespace === "" ? 0 : namespace.split(".").length);

/** What {@link writeProjectWords} did. */
export interface WrittenWords {
  /** The language files written (those whose words changed), sorted. */
  readonly files: readonly string[];
  /** How many imported keys fell in a namespace of the project (changed or not). */
  readonly placed: number;
  /** Imported keys that fall in no namespace of the project (dotted). */
  readonly unplaced: readonly string[];
  /**
   * Imported keys of a namespace that its default-locale file lacks (dotted): left out of the other
   * locales' files, whose `satisfies TranslationOf` would reject them.
   */
  readonly extra: readonly string[];
  /** Lists translated only in part, which a new file cannot hold whole: left out (dotted). */
  readonly partial: readonly string[];
  /** Keys removed from the language files (`remove`), dotted. */
  readonly removed: readonly string[];
  /** Keys the target added below an object the branch removed: kept (dotted). */
  readonly kept: readonly string[];
  /** Namespaces the branch removed whole, with their language files, which are left to delete. */
  readonly removedNamespaces: readonly {
    readonly namespace: string;
    readonly files: readonly string[];
  }[];
  /** Keys removed from the default locale that other locales still hold: `key (de, fr)`. */
  readonly elsewhere: readonly string[];
}

/** What {@link writeProjectWords} writes. */
export interface ImportedWords {
  /** The words, nested by namespace (as {@link projectWords} returns them). */
  readonly words: Record<string, unknown>;
  /**
   * Keys to remove from the locale's language files, each a path of keys nested by namespace
   * (`["editor", "preview"]`): what `import --base --prune` found the branch removed. A key no
   * file holds is skipped.
   */
  readonly remove?: readonly (readonly string[])[] | undefined;
  /**
   * Objects the branch removed whole (paths nested by namespace): a namespace among them is
   * reported, not emptied, and keys the target added below one are kept and reported.
   */
  readonly removedObjects?: readonly (readonly string[])[] | undefined;
}

/** The words below the dotted `namespace`, taken out of `words` (`undefined` when none). */
function takeAt(
  words: Record<string, unknown>,
  namespace: string,
): Record<string, unknown> | undefined {
  const segments = namespace.split(".");
  let node: unknown = words;
  for (const segment of segments.slice(0, -1)) {
    node = isObj(node) ? node[segment] : undefined;
  }
  const last = segments.at(-1) ?? "";
  if (!isObj(node) || !isObj(node[last])) return undefined;
  const taken = node[last];
  delete node[last];
  return taken;
}

/** Where the language file of `namespace` in `locale` goes, from its main language's file. */
function languagePath(
  config: CliConfig,
  main: ListedCatalogFile,
  locale: string,
): string | undefined {
  const patterns = config.catalogPatterns ?? [];
  const found = matchCatalogEntry(main.file, patterns, undefined);
  const pattern = found === undefined ? undefined : patterns[found.entry];
  if (pattern === undefined) return undefined;
  const namespace = pattern.namespaceFirst ? main.namespace.replaceAll(".", "/") : main.namespace;
  const file = pattern.pattern.replaceAll("{locale}", locale).replaceAll("{namespace}", namespace);
  return GLOB_META_RE.test(file) ? undefined : file.replace(/^\.\//u, "");
}

/** @throws When the config declares its locales and `locale` is not one of them. */
function assertDeclared(config: CliConfig, locale: string): void {
  const declared = config.locales ?? [];
  if (declared.length > 0 && !declared.includes(locale)) {
    throw new Error(`"${locale}" is not one of the config's "locales" (${declared.join(", ")}).`);
  }
}

/**
 * Write imported words into the language files of `locale`, one per namespace of the project (its
 * default locale's modules). The words take the default locale's shape first (lists, objects keyed
 * by index, dotted keys). A key goes to the deepest namespace it is below; a language file that
 * exists has the words merged in key by key (keys the import lacks stay), a new one is placed by the
 * config's catalogs pattern. In a locale other than the default, keys the default locale lacks are
 * left out (`extra`).
 *
 * @param sources - Reads and writes the files.
 * @param config - The project's config.
 * @param locale - The locale the words translate into.
 * @param input - The words, nested by namespace, and the keys to remove.
 * @returns The files written, and the keys no namespace holds.
 * @throws When `locale` is not one of the config's locales, the project has no namespace modules, a
 *   namespace's key lies where another namespace is, a new language file has no path (or would be
 *   JavaScript, which cannot carry its check), an existing one cannot be read or cannot take the
 *   words (it does not parse, its words are not an object literal, a changed key is not a literal),
 *   or a file cannot be written (a symlink, outside the root, a read-only directory); nothing is
 *   written then.
 */
export async function writeProjectWords(
  sources: SourceProvider,
  config: CliConfig,
  locale: string,
  input: ImportedWords,
): Promise<WrittenWords> {
  const { words } = input;
  assertDeclared(config, locale);
  const listed = await catalogFilesInMergeOrder(sources, config);
  const mains = listed.filter((entry) => entry.locale === config.defaultLocale);
  if (mains.length === 0) {
    throw new Error(
      `The config's "catalogs" list no catalog of the default locale "${config.defaultLocale}".`,
    );
  }
  const mainWords = await Promise.all(mains.map((entry) => readCatalogWords(sources, entry.file)));
  const shape = nestedWords(mains, mainWords);
  const shapedWords = shaped(structuredClone(words), shape);
  const remaining = isObj(shapedWords) ? shapedWords : {};
  const plan = planFiles(sources, config, locale, {
    listed,
    mains: mains.map((entry, at) => ({ entry, words: mainWords[at] })),
    remaining,
    remove: input.remove ?? [],
    removedObjects: input.removedObjects ?? [],
  });
  const atRoot = mains.some((main) => main.namespace === "");
  const unplaced = [...(atRoot ? [] : leafKeys(remaining)), ...plan.unplacedRemovals];
  // Every file is planned before any is written, and they are written as one change: one that
  // cannot take the words, or cannot be written, writes nothing.
  const contents = await Promise.all(plan.files.map((entry) => entry.content));
  const written = plan.files.filter((_, at) => contents[at]?.changed === true);
  await writeAllFiles(
    sources,
    plan.files.flatMap((entry, at) => {
      const content = contents[at];
      return content?.changed === true ? [{ path: entry.file, content: content.content }] : [];
    }),
  );
  return {
    files: written.map((entry) => entry.file).toSorted(),
    placed: plan.placed,
    unplaced,
    extra: plan.extra,
    partial: contents.flatMap((content) => content.partial),
    removed: contents.flatMap((content, at) =>
      content.removed.map((path) => joinPath(plan.files[at]?.namespace ?? "", path)),
    ),
    kept: contents.flatMap((content) => content.kept),
    removedNamespaces: plan.removedNamespaces,
    elsewhere:
      locale === config.defaultLocale
        ? await stillElsewhere(
            sources,
            listed.filter((file) => file.locale !== locale),
            plan.files.map((entry, at) => ({
              namespace: entry.namespace,
              removed: contents[at]?.removed ?? [],
            })),
          )
        : [],
  };
}

const joinPath = (namespace: string, path: readonly string[]): string =>
  [...(namespace === "" ? [] : [namespace]), ...path].join(".");

/** The keys removed from the default locale that other locales' files still hold: `key (de)`. */
async function stillElsewhere(
  sources: SourceProvider,
  otherLocales: readonly ListedCatalogFile[],
  files: readonly {
    readonly namespace: string;
    readonly removed: readonly (readonly string[])[];
  }[],
): Promise<string[]> {
  const found = new Map<string, string[]>();
  await Promise.all(
    files.map(async ({ namespace, removed }) => {
      if (removed.length === 0) return;
      const entry = { namespace };
      const others = otherLocales.filter((file) => file.namespace === namespace);
      const words = await Promise.all(others.map((file) => readCatalogWords(sources, file.file)));
      for (const path of removed) {
        const key = joinPath(entry.namespace, path);
        for (const [index, other] of others.entries()) {
          if (valueAt(words[index], path) === undefined) continue;
          found.set(key, [...(found.get(key) ?? []), other.locale]);
        }
      }
    }),
  );
  return [...found].map(([key, locales]) => `${key} (${locales.toSorted().join(", ")})`).toSorted();
}

function valueAt(words: unknown, path: readonly string[]): unknown {
  let node = words;
  for (const segment of path) node = isObj(node) ? node[segment] : undefined;
  return node;
}

/** What {@link planFiles} works from. */
interface PlanInput {
  readonly listed: readonly ListedCatalogFile[];
  /** The default locale's files, with their words. */
  readonly mains: readonly { readonly entry: ListedCatalogFile; readonly words: unknown }[];
  /** The imported words, in the default locale's shape; each namespace's are taken out. */
  readonly remaining: Record<string, unknown>;
  readonly remove: readonly (readonly string[])[];
  readonly removedObjects: readonly (readonly string[])[];
}

/** The namespaces at or below an object the branch removed whole, with their files. */
function removedNamespacesOf(
  input: PlanInput,
): { readonly namespace: string; readonly files: readonly string[] }[] {
  return input.mains.flatMap(({ entry }) => {
    if (entry.namespace === "") return [];
    const segments = entry.namespace.split(".");
    const gone = input.removedObjects.some(
      (path) => path.length <= segments.length && path.every((key, at) => segments[at] === key),
    );
    if (!gone) return [];
    const files = input.listed
      .filter((file) => file.namespace === entry.namespace)
      .map((file) => file.file)
      .toSorted();
    return [{ namespace: entry.namespace, files }];
  });
}

/** `paths` by the namespace that holds each, relative to it; none for `gone` namespaces. */
function byNamespace(
  paths: readonly (readonly string[])[],
  mains: PlanInput["mains"],
  gone: ReadonlySet<string>,
): { readonly held: Map<string, (readonly string[])[]>; readonly unheld: string[] } {
  const held = new Map<string, (readonly string[])[]>();
  const unheld: string[] = [];
  for (const path of paths) {
    const owner = ownerOf(path, mains);
    if (owner === undefined) unheld.push(path.join("."));
    else if (!gone.has(owner.namespace)) {
      held.set(owner.namespace, [...(held.get(owner.namespace) ?? []), owner.rest]);
    }
  }
  return { held, unheld };
}

/** The namespace of `mains` deepest above `path` (whose keys start with its own). */
function ownerOf(
  path: readonly string[],
  mains: PlanInput["mains"],
): { readonly namespace: string; readonly rest: readonly string[] } | undefined {
  let owner: string | undefined;
  for (const { entry } of mains) {
    const segments = entry.namespace === "" ? [] : entry.namespace.split(".");
    const inside =
      segments.length < path.length && segments.every((segment, at) => path[at] === segment);
    if (inside && (owner === undefined || depth(entry.namespace) > depth(owner))) {
      owner = entry.namespace;
    }
  }
  return owner === undefined ? undefined : { namespace: owner, rest: path.slice(depth(owner)) };
}

/** The language files to write: each namespace's words and removals, in the file of `locale`. */
function planFiles(
  sources: SourceProvider,
  config: CliConfig,
  locale: string,
  input: PlanInput,
): {
  readonly files: readonly {
    readonly file: string;
    readonly namespace: string;
    readonly content: Promise<PlannedFile>;
  }[];
  readonly placed: number;
  readonly extra: string[];
  readonly unplacedRemovals: readonly string[];
  readonly removedNamespaces: ReturnType<typeof removedNamespacesOf>;
} {
  const isMain = locale === config.defaultLocale;
  const removedNamespaces = removedNamespacesOf(input);
  const gone = new Set(removedNamespaces.map((entry) => entry.namespace));
  const { held: removals, unheld: unplacedRemovals } = byNamespace(input.remove, input.mains, gone);
  const { held: objects } = byNamespace(input.removedObjects, input.mains, gone);
  // Deepest first: a child namespace's words are not its parent's.
  const byDepth = input.mains.toSorted(
    (left, right) => depth(right.entry.namespace) - depth(left.entry.namespace),
  );
  const files: { file: string; namespace: string; content: Promise<PlannedFile> }[] = [];
  const extra: string[] = [];
  let placed = 0;
  for (const { entry: main, words: own } of byDepth) {
    const found = main.namespace === "" ? input.remaining : takeAt(input.remaining, main.namespace);
    const taken =
      found === undefined || isMain ? found : withoutExtra(found, own, main.namespace, extra);
    const count = leafKeys(taken).length;
    const remove = removals.get(main.namespace) ?? [];
    if (count === 0 && remove.length === 0) continue;
    placed += count;
    const file =
      input.listed.find((entry) => entry.locale === locale && entry.namespace === main.namespace)
        ?.file ?? languagePath(config, main, locale);
    if (file === undefined) {
      throw new Error(
        `No language file of the namespace "${main.namespace}" in "${locale}", and the config's catalogs pattern names no single path for one: create ${main.file}'s counterpart first.`,
      );
    }
    const removedObjects = objects.get(main.namespace) ?? [];
    const role = { main: isMain, namespace: main.namespace, remove, removedObjects };
    const imported = isObj(taken) ? taken : {};
    const content = languageFileWith(sources, file, imported, role);
    files.push({ file, namespace: main.namespace, content });
  }
  return { files, placed, extra, unplacedRemovals, removedNamespaces };
}
