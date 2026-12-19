import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { namespaceKind } from "../../catalog/namespace-module.js";
import { lineOf } from "./ast.js";
import { importedFiles, shownList } from "./catalog-index.js";
import {
  type DataUse,
  dataUses,
  importsName,
  mainsOf,
  type Named,
  type Reexport,
  reexportsOf,
} from "./data-uses.js";
import type { OutsideImport } from "./outside.js";
import { inOrder, type RunState } from "./plan.js";
import { type NamespaceModule, targetOf } from "./project.js";

const MODULE_EXT_RE = /\.[^./\\]+$/u;
const EXPORT_RE = /\bexport\b/u;
const FROM_RE = /\bfrom\s*["']([^"'\n]+)["']/gu;

/** What to write instead. */
function adviceFor({ name = "ns", type }: DataUse): string {
  return type
    ? `type its words with WordsOf<typeof ${name}>`
    : `read its words with defaultWords(${name}), or every language's with bundledWords(${name}) (its main-language file then has defineMessages(words, { bundled: true }))`;
}

/** A file the step reads: its path, its source, and the files its specifiers name. */
interface Reading {
  readonly file: string;
  readonly code: string;
  readonly target: (specifier: string) => string | undefined;
}

/** The namespaces whose main-language file held plain words until this run, by that file. */
function convertedMains(
  modules: readonly NamespaceModule[],
  { plan }: RunState,
): Map<string, NamespaceModule> {
  return new Map(
    modules.flatMap((module) => {
      const main = module.files.get(module.owner.defaultLocale) ?? module.target;
      const was = namespaceKind(plan.before.get(main) ?? "", main);
      const is = namespaceKind(plan.final(module.target) ?? "", module.target);
      return was === undefined && is !== undefined ? [[module.target, module] as const] : [];
    }),
  );
}

/** What the specifiers of a file name, of the files the run converted and their barrels. */
type NamedBy = (reading: Reading) => (specifier: string) => Named | undefined;

/**
 * The files that re-export main-language files, each with its statements that do. `barrels` gets the
 * names each gives them: a barrel of barrels is known once those are, so until a pass finds no more.
 */
function barrelsAmong(
  readings: readonly Reading[],
  barrels: Map<string, Map<string, Named>>,
  namedBy: NamedBy,
): Map<Reading, Reexport[]> {
  // Few files import a main-language file: only those are parsed.
  const candidates = readings
    .filter(({ code }) => EXPORT_RE.test(code))
    .map((reading) => ({
      reading,
      specifiers: [...reading.code.matchAll(FROM_RE)].map(([, specifier = ""]) => specifier),
    }));
  const found = new Map<Reading, Reexport[]>();
  for (let count = 0, known = -1; known !== count;) {
    known = count;
    count = 0;
    for (const { reading, specifiers } of candidates) {
      const named = namedBy(reading);
      if (!specifiers.some((specifier) => named(specifier) !== undefined)) continue;
      const reexports = reexportsOf(reading.file, reading.code, named);
      if (reexports.length === 0) continue;
      const exports = barrels.get(reading.file) ?? new Map<string, Named>();
      for (const { names } of reexports) for (const entry of names) exports.set(...entry);
      barrels.set(reading.file, exports);
      found.set(reading, reexports);
      count += exports.size;
    }
  }
  return found;
}

/**
 * Report what still reads a main-language file as plain words: the run made its default export a
 * namespace, so `expect(read()).toEqual(en)` or `en.title` no longer has the words, and nothing fails
 * until it runs. A barrel is listed, and followed. Only a file this run converted is asked about:
 * after that, an import of it is a namespace someone wrote.
 */
function reportPlainWords(
  readings: readonly Reading[],
  converted: ReadonlyMap<string, NamespaceModule>,
  { findings, hooks, listed }: RunState,
): void {
  const barrels = new Map<string, Map<string, Named>>();
  const namedBy: NamedBy =
    ({ target }) =>
    (specifier) => {
      const file = target(specifier) ?? "";
      if (converted.has(file)) return { kind: "main", target: file };
      const exports = barrels.get(file);
      return exports === undefined ? undefined : { kind: "barrel", exports };
    };
  const nameOf = (target: string): string => `"${converted.get(target)?.namespace ?? ""}"`;
  const reexporting = barrelsAmong(readings, barrels, namedBy);
  for (const reading of readings) {
    const { file, code } = reading;
    if (listed.has(file)) continue;
    const isListed = (target: string): boolean => listed.has(`${file}\0${target}`);
    for (const { at, names } of reexporting.get(reading) ?? []) {
      const mains = [...mainsOf(names)]
        .filter((target) => !isListed(target))
        .map((target) => nameOf(target));
      if (mains.length === 0) continue;
      const [what, them] =
        mains.length === 1
          ? [`file of ${mains.join("")}, and it is`, "it"]
          : [`files of ${mains.toSorted().join(", ")}, and each is`, "them"];
      findings.push({
        file,
        line: lineOf(code, at),
        message: `re-exports the main-language ${what} a namespace now: check every file that imports ${them} from here, which may read plain words`,
      });
    }
    for (const use of dataUses(file, code, hooks, namedBy(reading))) {
      if (isListed(use.target)) continue;
      const what = use.name === undefined ? "imports" : `uses ${use.name},`;
      findings.push({
        file,
        line: lineOf(code, use.at),
        message: `${what} the main-language file of ${nameOf(use.target)} as plain words, and it is a namespace now: ${adviceFor(use)}`,
      });
    }
  }
}

/** Report an outside file's imports that name another file now, or an export that moved. */
function reportMoved(entries: readonly OutsideImport[], code: string, state: RunState): void {
  const { resolver, findings, exportNames } = state;
  for (const { file, line, specifier, target = "" } of entries) {
    const found = resolver.resolve(file, specifier);
    if (found.kind !== "file" || found.file !== target) {
      const was = path.relative(resolver.root, target).replaceAll("\\", "/");
      findings.push({
        file,
        line,
        message: `imports "${specifier}", which no longer names ${was}`,
      });
    }
    const exportName = exportNames.get(target);
    if (exportName === undefined || !importsName(file, code, specifier, exportName)) continue;
    findings.push({
      file,
      line,
      message: `imports "${exportName}" from "${specifier}", which is its default export now`,
    });
  }
}

/**
 * Report the JSON catalogs left next to the module that has their words now: two copies, and an edit
 * to one is not one to the other. On a later run too, for as long as they are there.
 */
function reportLeftJson(
  modules: Iterable<NamespaceModule>,
  sources: readonly string[],
  state: RunState,
): void {
  const { plan, findings, resolver } = state;
  const { importers } = importedFiles(state, sources);
  const said = new Set(findings.map(({ file }) => file));
  for (const { files } of modules) {
    for (const written of files.values()) {
      const file = written.replace(MODULE_EXT_RE, ".json");
      const target = targetOf(file);
      if (said.has(file) || !existsSync(file) || plan.has(file) === false) continue;
      if (!(plan.has(target) ?? existsSync(target))) continue;
      const by = new Set((importers.get(file) ?? []).map((site) => site.file));
      const isImported = state.outside.some((entry) => entry.target === file);
      let why = "nothing the codemod reads imports it: delete it";
      if (by.size > 0) {
        const verb = by.size === 1 ? "imports" : "import";
        why = `${shownList(resolver.root, [...by])} still ${verb} it`;
      } else if (isImported) why = "a file git ignores still imports it";
      findings.push({
        file,
        message: `left next to ${path.basename(target)}, which has its words now, so an edit to one misses the other: ${why}`,
      });
    }
  }
}

/**
 * Report what the run left for a person in every file of the workspace, whether or not its package
 * has a typedintl config: main-language files read as plain words, imports of a path or a name that
 * moved, and JSON catalogs left in two copies.
 *
 * @param modules - The namespaces the run converted.
 * @param sources - The files the run rewrote.
 * @param state - The run.
 */
export async function reportLeft(
  modules: readonly NamespaceModule[],
  sources: readonly string[],
  state: RunState,
): Promise<void> {
  const { plan, resolver, outside } = state;
  reportLeftJson(modules, sources, state);
  const converted = convertedMains(modules, state);
  const readings: Reading[] = [];
  for (const file of plan.before.keys()) {
    const code = plan.final(file);
    if (code === undefined || converted.has(file) || file.endsWith(".json")) continue;
    const targets = new Map<string, string | undefined>();
    const target = (specifier: string): string | undefined => {
      if (targets.has(specifier)) return targets.get(specifier);
      const found = resolver.resolve(file, specifier);
      const named = found.kind === "file" ? found.file : undefined;
      targets.set(specifier, named);
      return named;
    };
    readings.push({ file, code, target });
  }
  const others = outside.filter(
    ({ file, target, ignored }) => !ignored && target !== undefined && plan.has(file) !== false,
  );
  await inOrder(
    Map.groupBy(others, ({ file }) => file),
    async ([file, entries]) => {
      const code = await readFile(file, "utf8").catch(() => "");
      reportMoved(entries, code, state);
      if (plan.before.has(file)) return;
      const targets = new Map(entries.map(({ specifier, target }) => [specifier, target]));
      readings.push({ file, code, target: (specifier) => targets.get(specifier) });
    },
  );
  reportPlainWords(readings, converted, state);
}
