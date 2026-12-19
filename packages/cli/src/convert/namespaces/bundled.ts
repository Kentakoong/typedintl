import { parentLocales } from "@typedintl/shared";
import { MagicString } from "magic-string";
import type { Node, ObjectExpression } from "oxc-parser";
import { defineCallOf, isBundledOption } from "../../catalog/namespace-module.js";
import { calleeName, keyName, parse, unwrap, walk } from "./ast.js";
import { importsOf, referencedNames } from "./imports.js";
import type { Plan } from "./plan.js";
import type { NamespaceModule } from "./project.js";
import type { SourceFile } from "./source-file.js";

const NAMESPACE = "@typedintl/core/namespace";
/** Calls that take catalogs: their record of words is a setup, not words to show. */
const TAKES_CATALOGS = new Set(["defineI18n", "createIntl", "createTestIntl"]);
/** A test's record of words does not decide how the product loads them. */
const TEST_FILE_RE = /(?:\.(?:test|spec|stories)\.[cm]?[jt]sx?$|[\\/]__tests__[\\/])/u;

/** A language file of a namespace. */
export interface LocaleFile {
  readonly module: NamespaceModule;
  readonly locale: string;
}

/** Every language file of `modules`, by path (a JSON file by its own). */
export function localeFiles(modules: Iterable<NamespaceModule>): Map<string, LocaleFile> {
  const files = new Map<string, LocaleFile>();
  for (const module of modules) {
    if (module.namespace === "") continue;
    for (const [locale, file] of module.files) files.set(file, { module, locale });
    files.set(module.target, { module, locale: module.owner.defaultLocale });
  }
  return files;
}

/**
 * The namespace's main-language module with `{ bundled: true }`; `undefined` when it is not a call of
 * `defineMessages`, or has other options.
 */
export function withBundledOption(file: string, code: string): string | undefined {
  const { program, ok } = parse(file, code);
  const call = ok ? defineCallOf(program) : undefined;
  if (call === undefined) return undefined;
  if (call.options !== undefined) return isBundledOption(call.options) ? code : undefined;
  return new MagicString(code).appendLeft(call.argument.end, ", { bundled: true }").toString();
}

/** A name of the file bound to a language file (`plain`: to its words). */
interface Bound extends LocaleFile {
  readonly plain: boolean;
  readonly at: Node;
}

/** What the file's value imports of language files bind, by path (`#locales/checkout` is none). */
function boundWords(
  source: SourceFile,
  files: ReadonlyMap<string, LocaleFile>,
): Map<string, Bound> {
  const bound = new Map<string, Bound>();
  for (const declaration of importsOf(source.program)) {
    const target = source.importTarget(declaration);
    const found = target === undefined ? undefined : files.get(target);
    if (target === undefined || found === undefined || declaration.importKind === "type") continue;
    if (source.specifierOf(found.module) === declaration.source.value) continue;
    const names = new Set([source.context.exportNames.get(target), "default"]);
    for (const specifier of declaration.specifiers) {
      if (specifier.type === "ImportSpecifier" && specifier.importKind === "type") continue;
      const plain =
        specifier.type === "ImportDefaultSpecifier" ||
        (specifier.type === "ImportSpecifier" &&
          specifier.imported.type === "Identifier" &&
          names.has(specifier.imported.name));
      bound.set(specifier.local.name, { ...found, plain, at: declaration });
    }
  }
  return bound;
}

const isMain = ({ module, locale }: LocaleFile): boolean => locale === module.owner.defaultLocale;

/** The namespace whose words, in every locale, `node` holds: `{ en, th }`. */
function recordedModule(
  node: ObjectExpression,
  bound: ReadonlyMap<string, Bound>,
): NamespaceModule | undefined {
  const byLocale = new Map<string, Bound>();
  for (const property of node.properties) {
    if (property.type !== "Property" || property.computed) return undefined;
    const key = keyName(property.key);
    const value = unwrap(property.value);
    const words = value.type === "Identifier" ? bound.get(value.name) : undefined;
    if (key === undefined || words?.plain !== true) return undefined;
    byLocale.set(key, words);
  }
  const module = [...byLocale.values()][0]?.module;
  if (module === undefined) return undefined;
  const { files, owner } = module;
  const locales = owner.config.locales ?? [...files.keys()];
  if (byLocale.size !== locales.length) return undefined;
  const isRecord = locales.every((locale) => {
    const words = byLocale.get(locale);
    // A locale without a file holds its parent's words, or the main language's: as the runtime does.
    const own = [locale, ...parentLocales(locale, (parent) => files.has(parent))].find((name) =>
      files.has(name),
    );
    return words?.module === module && words.locale === (own ?? owner.defaultLocale);
  });
  return isRecord ? module : undefined;
}

type Range = readonly [number, number];

const within = (node: Node, name: string): boolean => {
  let found = false;
  walk(node, (inner) => {
    if (inner.type === "Identifier" && inner.name === name) found = true;
    return !found;
  });
  return found;
};

/**
 * The code a record's call replaces, outwards from it: the parentheses, `as const`, a cast that reads
 * the imports, and any `satisfies`; and the declaration's type. Those two say what the literal held
 * (`Record<"en" | "th", { title: string }>`), which the language files' own checks say now, and an
 * app that augments no `Register` has no locales for the call to hold them with.
 */
function replacedBy(
  node: ObjectExpression,
  parents: readonly Node[],
  names: readonly string[],
): { record: Range; annotation: Range | undefined } {
  let outer: Node = node;
  for (const parent of parents.toReversed()) {
    if (parent.type === "ParenthesizedExpression") {
      outer = parent;
      continue;
    }
    if (parent.type === "TSAsExpression" || parent.type === "TSSatisfiesExpression") {
      const type = parent.typeAnnotation;
      if (
        parent.type === "TSSatisfiesExpression" ||
        within(type, "const") ||
        names.some((name) => within(type, name))
      ) {
        outer = parent;
        continue;
      }
    }
    const annotation =
      parent.type === "VariableDeclarator" && parent.id.type === "Identifier"
        ? parent.id.typeAnnotation
        : undefined;
    return {
      record: [outer.start, outer.end],
      annotation: annotation == null ? undefined : [annotation.start, annotation.end],
    };
  }
  return { record: [outer.start, outer.end], annotation: undefined };
}

/** A record of a namespace's words found in a file. */
interface FoundRecord {
  readonly module: NamespaceModule;
  readonly record: Range;
  readonly annotation: Range | undefined;
}

function recordsIn(source: SourceFile, bound: ReadonlyMap<string, Bound>): FoundRecord[] {
  const records: FoundRecord[] = [];
  const names = [...bound.keys()];
  walk(source.program, (node, parents) => {
    if (node.type !== "ObjectExpression") return undefined;
    const module = recordedModule(node, bound);
    if (module === undefined) return undefined;
    const isSetup = parents.some(
      (parent) =>
        parent.type === "CallExpression" && TAKES_CATALOGS.has(calleeName(parent.callee) ?? ""),
    );
    if (!isSetup) records.push({ module, ...replacedBy(node, parents, names) });
    return false;
  });
  return records;
}

const ADVICE =
  "read the active language's words through the namespace, or every language's with bundledWords(ns), whose main-language file has defineMessages(words, { bundled: true })";

/**
 * A file that imports a namespace's words in several languages by path: its records of them
 * (`{ en, th }`) become `bundledWords(ns)`, and the namespace is bundled. Another use of those
 * imports has no one form to take: the file is reported and left as it is, whole, since the main
 * language's import rewritten alone would mix a namespace with words. A file that imports only
 * languages other than the main one keeps those imports (their files hold plain words) and is
 * reported, unless it is a test.
 *
 * @param source - The file.
 * @param files - Every language file of the run (see {@link localeFiles}).
 * @param plan - The run's plan.
 * @returns `false` when the file is left as it is.
 */
export async function bundleRecords(
  source: SourceFile,
  files: ReadonlyMap<string, LocaleFile>,
  plan: Plan,
): Promise<boolean> {
  const bound = boundWords(source, files);
  const read = new Set(
    [...bound.values()].filter((words) => !isMain(words)).map(({ module }) => module),
  );
  if (read.size === 0) return true;
  const isTest = TEST_FILE_RE.test(source.file);
  const records = isTest ? [] : recordsIn(source, bound);
  const left = referencedNames(
    source.program,
    records.flatMap(({ record, annotation }) =>
      annotation === undefined ? [record] : [record, annotation],
    ),
  );
  const main = new Map<NamespaceModule, string | undefined>();
  for (const { module } of records) {
    // oxlint-disable-next-line no-await-in-loop -- few per file
    main.set(module, withBundledOption(module.target, await plan.read(module.target)));
  }
  const rest = [...bound].filter(
    ([name, words]) =>
      read.has(words.module) && (main.get(words.module) === undefined || left.has(name)),
  );
  const [unconverted] = rest;
  if (unconverted !== undefined) {
    // Read in the main language too: that import would become the namespace.
    const mixes = rest.some(([, { module }]) =>
      [...bound.values()].some((words) => words.module === module && isMain(words)),
    );
    if (mixes || !isTest) {
      source.report(
        unconverted[1].at,
        `imports language files by path${mixes ? " and was left as it is" : ""}: ${ADVICE}`,
      );
    }
    if (mixes) {
      for (const [, { module }] of rest)
        source.context.listed.add(`${source.file}\0${module.target}`);
      return false;
    }
  }
  for (const [module, code] of main) if (code !== undefined) plan.set(module.target, code);
  for (const { module, record, annotation } of records) {
    source.edit.overwrite(record[0], record[1], `bundledWords(${source.bind(module, "value")})`);
    if (annotation !== undefined) source.edit.remove(annotation[0], annotation[1]);
    source.need(NAMESPACE, "bundledWords", false);
  }
  return true;
}
