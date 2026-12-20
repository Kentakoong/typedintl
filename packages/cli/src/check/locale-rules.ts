import path from "node:path";
import { parseSync, type Program } from "oxc-parser";
import {
  programCatalog,
  type ListedCatalogFile,
  type LoadedCatalogs,
  type UnresolvedCatalogValue,
  type NotWords,
  type UnsafeCatalogKey,
} from "../catalog/catalog.js";
import {
  type FormProblem,
  parseGateProblem,
  languageFileProblems,
  languageFileShape,
  languageFileWordProblems,
} from "../catalog/namespace-module.js";
import { buildLineStarts, offsetToLineCol } from "../catalog/value-tree.js";
import { getRuleOptions, type CliConfig } from "../project/config.js";
import {
  entryTarget,
  exportedLocaleSpecifier,
  LOCALE_EXPORTS_KEY,
  LOCALE_IMPORTS_KEY,
  localeImportsProblem,
  localeImportsTarget,
  localeSpecifier,
} from "../project/locale-imports.js";
import type { SourceProvider } from "../types.js";
import type {
  Manifest,
  NamespaceFinding,
  NamespaceResolver,
  ResolvedCatalog,
} from "./namespaces.js";
import type { FileScanResult } from "./scanner.js";

/**
 * The rules that keep a namespace project in the shared form: its `package.json` maps
 * `#locales/*` (and, when other packages import its namespaces, exports `./locales/*`), code
 * imports namespaces by those names, and each language file has its role's form.
 */

const CODE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/u;
const MENTIONS_DEFINE_RE = /defineMessages/u;

/** Line and column of `offset` in `text`. */
function lineColumn(text: string, offset: number): { line: number; column: number } {
  return offsetToLineCol(buildLineStarts(text), offset);
}

/** Where the first of `keys` (as JSON strings) is written in a `package.json`; else line 1. */
function keyPosition(
  text: string | undefined,
  keys: readonly string[],
): { line: number; column: number } {
  if (text !== undefined) {
    for (const key of keys) {
      const at = text.indexOf(JSON.stringify(key));
      if (at !== -1) return lineColumn(text, at);
    }
  }
  return { line: 1, column: 1 };
}

const manifestFile = (dir: string): string =>
  dir === "." ? "package.json" : path.posix.normalize(`${dir}/package.json`);

/** `locale-imports-entry` for the checked project: its `#locales/*` entry follows its config. */
export async function ownLocaleImports(
  resolver: NamespaceResolver,
  config: CliConfig,
): Promise<NamespaceFinding | undefined> {
  const expected = localeImportsTarget(config, ".", ".");
  if (expected.target === undefined) {
    return {
      rule: "locale-imports-entry",
      severity: "error",
      diagnostic: {
        message: `The project has namespace modules, which code imports through package.json "imports" ("#locales/<namespace>"), but ${expected.problem}.`,
      },
    };
  }
  const line = `"imports": { "${LOCALE_IMPORTS_KEY}": "${expected.target}" }`;
  const manifest = await resolver.manifestAt(".");
  if (manifest.text === undefined) {
    return {
      rule: "locale-imports-entry",
      severity: "error",
      diagnostic: {
        file: "package.json",
        line: 1,
        column: 1,
        message: `The project has namespace modules but no package.json: add one with ${line}, so code imports a namespace as "#locales/<namespace>".`,
      },
    };
  }
  const problem = localeImportsProblem(manifest.raw, expected.target, config);
  if (problem === undefined) return undefined;
  return {
    rule: "locale-imports-entry",
    severity: "error",
    diagnostic: {
      file: "package.json",
      ...keyPosition(manifest.text, [LOCALE_IMPORTS_KEY, "imports"]),
      message: `${problem}. package.json needs ${line}, so code imports a namespace as "#locales/<namespace>".`,
    },
  };
}

/** The value a package's `exports` gives `./locales/*`, if it has a subpath map. */
function localeExport(manifest: Manifest): unknown {
  const field = manifest.exports;
  if (typeof field !== "object" || field === null || Array.isArray(field)) return undefined;
  return Reflect.get(field, LOCALE_EXPORTS_KEY);
}

/** An import of another package's namespace: where it is written. */
export interface ForeignImport {
  readonly file: string;
  readonly source: string;
  /** 1-based line of the specifier. */
  readonly line: number;
  /** 1-based column of the specifier. */
  readonly column: number;
  readonly found: ResolvedCatalog;
}

/** Whether `have` holds `locale` or a parent of it (`pt` for `pt-BR`), as the runtime falls back. */
function coversLocale(have: ReadonlySet<string>, locale: string): boolean {
  for (let at = locale.length; at > 0; at = locale.lastIndexOf("-", at - 1)) {
    if (have.has(locale.slice(0, at))) return true;
  }
  return false;
}

/**
 * `dependency-locale-missing`: a workspace package whose namespace the project imports has no
 * catalog for one of the project's locales (nor for a parent of it). Reported once per namespace,
 * at its first import, with the locales it lacks.
 *
 * @param resolver - The namespace resolver of the run.
 * @param imports - The project's imports of other packages' namespaces.
 * @param locales - The project's locales.
 * @returns One finding per namespace that misses a locale.
 */
export async function dependencyLocaleCoverage(
  resolver: NamespaceResolver,
  imports: readonly ForeignImport[],
  locales: ReadonlySet<string>,
): Promise<NamespaceFinding[]> {
  const findings: NamespaceFinding[] = [];
  const seen = new Set<string>();
  for (const { file, source, line, column, found } of imports) {
    const id = `${found.owner.project?.dir ?? ""}\0${found.namespace}`;
    if (seen.has(id)) continue;
    seen.add(id);
    // oxlint-disable-next-line eslint/no-await-in-loop -- listed once, then cached
    const indexed = await resolver.projectOf(found.owner);
    if (indexed === undefined) continue;
    const have = new Set([
      found.owner.defaultLocale,
      ...indexed.entries
        .filter((entry) => entry.namespace === found.namespace)
        .map((entry) => entry.locale),
    ]);
    const lacking = [...locales].filter((locale) => !coversLocale(have, locale)).toSorted();
    if (lacking.length === 0) continue;
    const name = indexed.manifest.name ?? indexed.project.dir;
    findings.push({
      rule: "dependency-locale-missing",
      severity: "info",
      diagnostic: {
        file,
        line,
        column,
        message: `${name} has no "${found.namespace}" catalog for ${lacking.map((locale) => `"${locale}"`).join(", ")} (imported as "${source}"), so ${lacking.length === 1 ? "that locale reads" : "those locales read"} the fallback language there. Add the catalog${lacking.length === 1 ? "" : "s"} to ${name}.`,
      },
    });
  }
  return findings;
}
/**
 * `locale-imports-entry` for the workspace packages whose namespaces the project imports: each
 * exports `./locales/*` with its `#locales/*` target.
 */
export async function foreignLocaleExports(
  resolver: NamespaceResolver,
  imports: readonly ForeignImport[],
): Promise<NamespaceFinding[]> {
  const findings: NamespaceFinding[] = [];
  const seen = new Set<unknown>();
  for (const { file, source, found } of imports) {
    if (seen.has(found.owner)) continue;
    seen.add(found.owner);
    // oxlint-disable-next-line eslint/no-await-in-loop -- listed once, then cached
    const indexed = await resolver.projectOf(found.owner);
    if (indexed === undefined) continue;
    const expected = localeImportsTarget(indexed.project.config, ".", ".");
    // A config with no target is reported by the package's own check.
    if (expected.target === undefined) continue;
    const value = localeExport(indexed.manifest);
    const actual = entryTarget(value);
    if (actual === expected.target) continue;
    const name = indexed.manifest.name ?? indexed.project.dir;
    const line = `"exports": { "${LOCALE_EXPORTS_KEY}": "${expected.target}" }`;
    const what =
      value === undefined
        ? `${name} has no "exports" entry "${LOCALE_EXPORTS_KEY}", which other packages import its namespaces through ("${source}" in ${file})`
        : `"${LOCALE_EXPORTS_KEY}" in the "exports" of ${name} maps to ${JSON.stringify(actual ?? value)}, not its "${LOCALE_IMPORTS_KEY}" target "${expected.target}"`;
    findings.push({
      rule: "locale-imports-entry",
      severity: "error",
      diagnostic: {
        file: manifestFile(indexed.relativeDir),
        ...keyPosition(indexed.manifest.text, [LOCALE_EXPORTS_KEY, "exports"]),
        message: `${what}. Its package.json needs ${line}.`,
      },
    });
  }
  return findings;
}

/** What code may import a resolved namespace module by, and what it should. */
interface NamespaceNames {
  readonly accepted: readonly string[];
  /** The specifier to suggest; `undefined` for a package with no name. */
  readonly suggested: string | undefined;
}

async function namesOf(
  resolver: NamespaceResolver,
  found: ResolvedCatalog,
): Promise<NamespaceNames> {
  const own = localeSpecifier(found.namespace);
  if (found.owner.project === undefined) {
    const { name } = await resolver.manifestAt(".");
    const exported = name === undefined ? [] : [exportedLocaleSpecifier(name, found.namespace)];
    return { accepted: [own, ...exported], suggested: own };
  }
  const indexed = await resolver.projectOf(found.owner);
  const name = indexed?.manifest.name;
  const exported = name === undefined ? undefined : exportedLocaleSpecifier(name, found.namespace);
  return { accepted: exported === undefined ? [own] : [own, exported], suggested: exported };
}

/** Whether the namespace of `found` is a namespace module (its default locale's file is a handle). */
async function isNamespace(resolver: NamespaceResolver, found: ResolvedCatalog): Promise<boolean> {
  if (found.locale === found.owner.defaultLocale) return resolver.isHandle(found);
  const main = await resolver.mainOf(found);
  return main !== undefined && resolver.isHandle(main);
}

/**
 * `language-file-import`: a source file imports a language file by its path instead of the
 * namespace's name (`#locales/checkout`, `@acme/ui/locales/button`).
 */
export async function languageFileImports(
  resolver: NamespaceResolver,
  scans: readonly FileScanResult[],
  resolvedOf: (file: string, source: string) => ResolvedCatalog | undefined,
): Promise<NamespaceFinding[]> {
  const findings: NamespaceFinding[] = [];
  for (const scan of scans) {
    for (const site of scan.imports) {
      const found = resolvedOf(scan.file, site.source);
      if (found === undefined || found.namespace.length === 0) continue;
      // oxlint-disable-next-line eslint/no-await-in-loop -- cached per module and package
      const [names, namespace] = await Promise.all([
        namesOf(resolver, found),
        isNamespace(resolver, found),
      ]);
      if (!namespace || names.accepted.includes(site.source)) continue;
      // A namespace its package closes to others: no name reaches it (`migrate` keeps the path).
      // oxlint-disable-next-line eslint/no-await-in-loop -- cached per package
      if (found.owner.project !== undefined && (await resolver.closedToOthers(found))) continue;
      const which =
        found.locale === found.owner.defaultLocale
          ? `the main language's file (${found.locale})`
          : `the "${found.locale}" file`;
      const instead =
        names.suggested === undefined
          ? `give its package a "name" and import "<name>/locales/${found.namespace.replaceAll(".", "/")}"`
          : `import "${names.suggested}" instead`;
      findings.push({
        rule: "language-file-import",
        severity: "error",
        diagnostic: {
          file: scan.file,
          line: site.line,
          column: site.column,
          message: `"${site.source}" imports ${which} of namespace "${found.namespace}" ${site.source.startsWith("#") ? "by another name than the namespace's" : "by its path"}: ${instead}, a name that holds no language (the active language's words are loaded for it).`,
        },
      });
    }
  }
  return findings;
}

/** A language file, parsed (`undefined` when it does not parse: `invalid-catalog` reports it). */
interface LanguageFile {
  readonly module: ListedCatalogFile;
  readonly program: Program;
  readonly code: string;
}

async function readLanguageFile(
  sources: SourceProvider,
  module: ListedCatalogFile,
): Promise<LanguageFile | undefined> {
  let code: string;
  try {
    code = await sources.readFile(module.file);
  } catch {
    return undefined;
  }
  // Reading the catalogs reports a file the gate refuses.
  if (parseGateProblem(code, module.file) !== undefined) return undefined;
  const parsed = parseSync(module.file, code, {
    lang: module.file.endsWith("x") ? "tsx" : "ts",
  });
  return parsed.errors.length > 0 ? undefined : { module, program: parsed.program, code };
}

/** The files' paths without the folder they all share (`de.ts`, or `de/checkout.ts`). */
function shortNames(files: readonly string[]): Map<string, string> {
  const dirs = files.map((file) => path.posix.dirname(file).split("/"));
  let shared = 0;
  const [first = []] = dirs;
  while (shared < first.length && dirs.every((dir) => dir[shared] === first[shared])) shared++;
  return new Map(files.map((file) => [file, file.split("/").slice(shared).join("/")]));
}

const listed = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

/** The problems a swap of the default locale explains, by role (see {@link swapFinding}). */
const SWAP_EXPLAINS: Record<"main" | "other", ReadonlySet<FormProblem["kind"]>> = {
  main: new Set(["define-missing", "check-circular"]),
  other: new Set(["define-extra", "check-missing"]),
};

/** A form finding at `at` (an offset) in `file`. */
function formFinding(file: LanguageFile, at: number, message: string): NamespaceFinding {
  return {
    rule: "language-file-form",
    severity: "error",
    diagnostic: { file: file.module.file, ...lineColumn(file.code, at), message },
  };
}

/**
 * The default locale changed: its file is still checked against the namespace, and the old main
 * one (or more) still calls `defineMessages` unchecked. One finding names the files to swap;
 * `undefined` when that is not the case.
 */
function swapFinding(
  namespace: string,
  files: readonly LanguageFile[],
  main: LanguageFile,
  defaultLocale: string,
): { finding: NamespaceFinding; swapped: ReadonlySet<LanguageFile> } | undefined {
  const mainShape = languageFileShape(main.program);
  if (mainShape.checkedAgainst === undefined) return undefined;
  const unchecked = files.filter((file) => {
    if (file === main) return false;
    const shape = languageFileShape(file.program);
    return shape.defines && shape.checkedAgainst === undefined;
  });
  if (unchecked.length === 0) return undefined;
  const names = shortNames(files.map((file) => file.module.file));
  const nameOf = (file: LanguageFile): string => names.get(file.module.file) ?? file.module.file;
  const verb = unchecked.length === 1 ? "becomes" : "become";
  const message = `Namespace "${namespace}": the default locale is ${defaultLocale}: ${nameOf(main)} becomes defineMessages({ ... }) with no "satisfies TranslationOf", ${listed(unchecked.map((file) => nameOf(file)))} ${verb} plain words with one ("typedintl migrate --to namespaces" swaps them).`;
  return {
    finding: formFinding(main, mainShape.at, message),
    swapped: new Set([main, ...unchecked]),
  };
}

/** What a language file holds besides its words (see `languageFileWordProblems`). */
function wordProblems(
  file: LanguageFile,
  options: Parameters<typeof languageFileWordProblems>[2],
): FormProblem[] {
  const unresolved: UnresolvedCatalogValue[] = [];
  const unsafeKeys: UnsafeCatalogKey[] = [];
  const notWords: NotWords[] = [];
  programCatalog(file.program, file.code, {
    unresolved,
    unsafeKeys,
    notWords,
    everyConstant: true,
  });
  return languageFileWordProblems(file.program, file.code, options, {
    unresolved,
    unsafeKeys,
    notWords,
  });
}

/** `language-file-form` for one namespace's language files. */
function namespaceForms(
  namespace: string,
  files: readonly LanguageFile[],
  defaultLocale: string,
  options: Parameters<typeof languageFileWordProblems>[2],
): NamespaceFinding[] {
  const specifier = localeSpecifier(namespace);
  const main = files.find((file) => file.module.locale === defaultLocale);
  const swap = main === undefined ? undefined : swapFinding(namespace, files, main, defaultLocale);
  const findings: NamespaceFinding[] = swap === undefined ? [] : [swap.finding];
  const skipped = (file: LanguageFile, problem: FormProblem): boolean =>
    swap?.swapped.has(file) === true &&
    SWAP_EXPLAINS[file === main ? "main" : "other"].has(problem.kind);
  for (const file of files) {
    const isMain = file === main;
    const problems = [
      ...languageFileProblems(file.program, { main: isMain, specifier }),
      ...wordProblems(file, options),
    ];
    for (const problem of problems) {
      if (skipped(file, problem)) continue;
      const role = isMain ? ` (the main language, ${defaultLocale})` : "";
      findings.push(
        formFinding(file, problem.at, `${file.module.file}${role} ${problem.message}.`),
      );
    }
  }
  return findings;
}

/** The project's code catalog modules, by namespace. */
function byNamespace(modules: readonly ListedCatalogFile[]): Map<string, ListedCatalogFile[]> {
  const groups = new Map<string, ListedCatalogFile[]>();
  for (const module of modules) {
    if (!CODE_EXT_RE.test(module.file)) continue;
    const group = groups.get(module.namespace) ?? [];
    group.push(module);
    groups.set(module.namespace, group);
  }
  return groups;
}

/**
 * `language-file-form` for a project with namespace modules: each language file has its role's
 * form, and a changed default locale is reported once per namespace, naming the files to swap.
 */
export async function languageFileForms(
  sources: SourceProvider,
  config: CliConfig,
  loaded: LoadedCatalogs,
): Promise<NamespaceFinding[]> {
  const groups = [...byNamespace(loaded.modules)].filter(([namespace]) => namespace.length > 0);
  const read = await Promise.all(
    groups.map(async ([namespace, modules]) => {
      const files = await Promise.all(modules.map((module) => readLanguageFile(sources, module)));
      return { namespace, files: files.filter((file) => file !== undefined) };
    }),
  );
  const options = getRuleOptions(config, "language-file-form");
  return read.flatMap(({ namespace, files }) =>
    namespaceForms(namespace, files, config.defaultLocale, options),
  );
}

/**
 * `orphan-language-file`: a language file checked against its namespace (`satisfies TranslationOf`)
 * whose namespace has no file in the main language, removed or renamed: the namespace is gone, so
 * nothing loads or checks its words (tsc reports its import of the namespace). Plain words without
 * the check are `extra-key`'s concern.
 */
export async function orphanLanguageFiles(
  sources: SourceProvider,
  config: CliConfig,
  loaded: LoadedCatalogs,
): Promise<NamespaceFinding[]> {
  const orphans = [...byNamespace(loaded.modules)].flatMap(([namespace, modules]) =>
    namespace.length === 0 || modules.some((module) => module.locale === config.defaultLocale)
      ? []
      : modules,
  );
  const files = await Promise.all(orphans.map((module) => readLanguageFile(sources, module)));
  return files.flatMap((file) => {
    if (file === undefined) return [];
    const shape = languageFileShape(file.program);
    if (shape.checkedAgainst === undefined) return [];
    const { file: name, locale, namespace } = file.module;
    return [
      {
        rule: "orphan-language-file",
        severity: "error",
        diagnostic: {
          file: name,
          ...lineColumn(file.code, shape.at),
          message: `${name} is the "${locale}" file of namespace "${namespace}", which has no file in the main language (${config.defaultLocale}): nothing loads or checks its words. Restore the main language's file, or delete this one.`,
        },
      } satisfies NamespaceFinding,
    ];
  });
}

/**
 * `language-file-form` for a project without namespace modules: a default-locale catalog module
 * that mentions `defineMessages` but is not read as a namespace (imported from elsewhere, not the
 * default export) would load as plain words everywhere.
 */
export async function undetectedNamespaces(
  sources: SourceProvider,
  config: CliConfig,
  loaded: LoadedCatalogs,
): Promise<NamespaceFinding[]> {
  const candidates = loaded.modules.filter(
    (module) =>
      module.locale === config.defaultLocale &&
      CODE_EXT_RE.test(module.file) &&
      !loaded.handles.has(module.file),
  );
  const files = await Promise.all(
    candidates.map(async (module) => {
      const file = await readLanguageFile(sources, module);
      return file !== undefined && MENTIONS_DEFINE_RE.test(file.code) ? file : undefined;
    }),
  );
  return files
    .filter((file) => file !== undefined)
    .map((file) =>
      formFinding(
        file,
        languageFileShape(file.program).at,
        `${file.module.file} mentions defineMessages but is not read as a namespace: a namespace module default-exports defineMessages({ ... }) imported from "@typedintl/core" (called in the export, or in a top-level const the export names). As written, check, the bundler plugins and the runtime read it as plain words.`,
      ),
    );
}
