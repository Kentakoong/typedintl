import path from "node:path";
import type { ObjectExpression } from "oxc-parser";
import {
  entryTarget,
  LOCALE_EXPORTS_KEY,
  LOCALE_IMPORTS_KEY,
  localeImportsProblem,
} from "../../project/locale-imports.js";
import { createDiskSourceProvider } from "../../project/source-provider.js";
import { importedSpecifiers } from "./imports.js";
import { JsonEdit } from "./json-edit.js";
import { EVERY_PATH, isSubpathMap, localeExports, rootEntry } from "./open-paths.js";
import type { RunState } from "./plan.js";
import type { Project } from "./project.js";
import type { LocaleHome } from "./specifiers.js";

/** A path segment naming the `from` locale (a folder, or a file name) as `to`. */
function segmentWithLocale(segment: string, from: string, to: string): string {
  if (segment === from) return to;
  return segment.startsWith(`${from}.`) ? `${to}${segment.slice(from.length)}` : segment;
}

/** `target` with its `from` locale (a folder, or a file name) as `to`. */
const withLocale = (target: string, from: string, to: string): string =>
  target
    .split("/")
    .map((segment) => segmentWithLocale(segment, from, to))
    .join("/");

/** The `package.json` being written: its edit, root object, path and the run. */
interface Manifest {
  readonly json: JsonEdit;
  readonly root: ObjectExpression;
  readonly file: string;
  readonly state: RunState;
}

/** Set `"#locales/*"` in `imports`; report a value it replaces that was not another locale's. */
function writeImports(
  { json, root, file, state }: Manifest,
  home: LocaleHome & { readonly target: string },
): void {
  const imports = json.member(root, "imports");
  if (imports === undefined) {
    json.set(root, "imports", { [LOCALE_IMPORTS_KEY]: home.target });
    return;
  }
  if (imports.value.type !== "ObjectExpression") {
    state.findings.push({
      file,
      message: `its "imports" is not an object: add "${LOCALE_IMPORTS_KEY}": "${home.target}" by hand`,
    });
    return;
  }
  const manifest: unknown = { imports: json.valueOf(imports.value) };
  if (localeImportsProblem(manifest, home.target, home.project.config) === undefined) return;
  const current = json.member(imports.value, LOCALE_IMPORTS_KEY);
  const was = entryTarget(current === undefined ? undefined : json.valueOf(current.value));
  json.set(imports.value, LOCALE_IMPORTS_KEY, home.target);
  // Another locale's files: the default locale changed, and the entry follows it.
  const { defaultLocale, locales = [] } = home.project.config;
  const swapped = locales.some(
    (locale) => was !== undefined && withLocale(home.target, defaultLocale, locale) === was,
  );
  if (current !== undefined && !swapped) {
    state.findings.push({
      file,
      message: `"${LOCALE_IMPORTS_KEY}" mapped to ${JSON.stringify(json.valueOf(current.value))}: it maps to "${home.target}" now`,
    });
  }
}

/**
 * Set `"./locales/*"` in `exports`, for a package whose namespaces another package imports. Every
 * path that resolved still does: a package that had `exports` is only added to, with an entry for
 * what `"./locales/*"` would hide, and one without stays open (`"./*"`), which is reported. So is a
 * namespace whose path it closes with `null`, which stays closed.
 */
function writeExports(
  { json, root, file, state }: Manifest,
  home: LocaleHome & { readonly target: string },
  files: ReadonlySet<string>,
  imported: () => ReadonlyMap<string, string>,
): void {
  const { target } = home;
  const { defaultLocale, locales = [] } = home.project.config;
  const languages = [...new Set([defaultLocale, ...locales])];
  const exports = json.member(root, "exports");
  if (exports === undefined) {
    const entry = rootEntry((name) => {
      const member = json.member(root, name);
      return member === undefined ? undefined : json.valueOf(member.value);
    }, files);
    json.set(root, "exports", {
      ...(entry === undefined ? {} : { ".": entry }),
      ...localeExports(EVERY_PATH, target, files, languages).entries,
      ...Object.fromEntries(imported()),
      ...EVERY_PATH,
    });
    state.findings.push({
      file,
      message: `had no "exports": it has one now, for its namespaces ("${LOCALE_EXPORTS_KEY}"), and "./*" keeps every other path into it open`,
    });
    return;
  }
  const value = json.valueOf(exports.value);
  if (exports.value.type !== "ObjectExpression" || !isSubpathMap(value)) {
    // `"exports": "./index.js"` or conditions only: the same entry as ".".
    json.replace(exports.value, { ".": value, [LOCALE_EXPORTS_KEY]: target });
    return;
  }
  const current = value[LOCALE_EXPORTS_KEY];
  if (entryTarget(current) === target) return;
  const { entries, closed } = localeExports(value, target, files, languages);
  for (const [key, entry] of Object.entries(entries)) json.set(exports.value, key, entry);
  for (const subpath of closed) {
    state.findings.push({
      file,
      message: `its "exports" closes "${subpath}" with null, and it stays closed: no other package can import that namespace until the entry goes`,
    });
  }
  if (current !== undefined && LOCALE_EXPORTS_KEY in entries) {
    state.findings.push({
      file,
      message: `"exports" "${LOCALE_EXPORTS_KEY}" mapped to ${JSON.stringify(current)}: it maps to "${target}" now, so other packages import its namespaces by name (<package>/locales/<namespace>)`,
    });
  }
}

/** A package's files, as `exports` targets, as the run leaves them (a build's output included). */
async function filesOf(packageDir: string, state: RunState): Promise<Set<string>> {
  const listed = await createDiskSourceProvider(packageDir).listFiles(
    ["**/*"],
    ["**/node_modules/**"],
  );
  const files = new Set(listed.map((file) => `./${file}`));
  for (const [file, content] of state.plan.after) {
    const relative = path.relative(packageDir, file).replaceAll("\\", "/");
    if (relative.startsWith("../") || path.isAbsolute(relative)) continue;
    if (content === null) files.delete(`./${relative}`);
    else files.add(`./${relative}`);
  }
  return files;
}

/**
 * The paths into a package without `exports` that a file of the workspace imports by its name
 * without naming a file (`@acme/kit/src/field`, `@acme/kit/src/button` for a folder), each with the
 * file it is. `"./*"` opens the files; Node and some bundlers look no further for the others.
 *
 * @param packageDir - The package.
 * @param state - The run.
 * @param sources - The run's files; the imports of the workspace's other files are known.
 */
function importedPaths(
  packageDir: string,
  state: RunState,
  sources: readonly string[],
): Map<string, string> {
  const { resolver, plan } = state;
  const name = resolver.packageAt(packageDir)?.name;
  if (name === undefined) return new Map();
  const prefix = `${name}/`;
  const found = new Map<string, string>();
  const add = (specifier: string, target: string | undefined): void => {
    if (target === undefined || !specifier.startsWith(prefix)) return;
    const subpath = `./${specifier.slice(prefix.length)}`;
    const file = `./${path.relative(packageDir, target).replaceAll("\\", "/")}`;
    if (subpath !== file) found.set(subpath, file);
  };
  for (const { specifier, target } of state.outside) add(specifier, target);
  for (const from of sources) {
    const code = plan.final(from);
    if (code?.includes(prefix) !== true) continue;
    for (const { specifier } of importedSpecifiers(from, code)) {
      const resolved = resolver.resolve(from, specifier);
      add(specifier, resolved.kind === "file" ? resolved.file : undefined);
    }
  }
  return new Map([...found].toSorted(([left], [right]) => left.localeCompare(right)));
}

/**
 * Write the `package.json` entries code imports namespaces through: `imports` `"#locales/*"` in
 * every project with namespaces, and `exports` `"./locales/*"` in a package whose namespaces
 * another package imports. Only those members change; the rest of the file stays as written.
 *
 * @param projects - The projects the run converts.
 * @param owning - Whether a project has namespaces of its own.
 * @param state - The run.
 */
export async function writeManifests(
  projects: readonly Project[],
  owning: (project: Project) => boolean,
  state: RunState,
  files: readonly string[] = [],
): Promise<void> {
  for (const project of projects) {
    const home = state.homes.get(project);
    if (home === undefined || !owning(project)) continue;
    if (home.target === undefined || home.packageDir === undefined) {
      state.findings.push({
        file: project.configFile ?? project.root,
        message: `${home.problem ?? "no package"}: the "${LOCALE_IMPORTS_KEY}" entry was not written`,
      });
      continue;
    }
    const target = home.target;
    const file = path.join(home.packageDir, "package.json");
    // oxlint-disable-next-line no-await-in-loop -- each project reads what the previous ones planned
    const text = await state.plan.read(file);
    const json = JsonEdit.of(text);
    const root = json.root;
    if (root === undefined) {
      state.findings.push({
        file,
        message: "it is not a JSON object: its imports were not written",
      });
      continue;
    }
    const manifest = { json, root, file, state };
    writeImports(manifest, { ...home, target });
    if (state.exported.has(project)) {
      const packageDir = home.packageDir;
      // oxlint-disable-next-line no-await-in-loop -- as above
      const own = await filesOf(packageDir, state);
      writeExports(manifest, { ...home, target }, own, () =>
        importedPaths(packageDir, state, files),
      );
    }
    if (json.changed) state.plan.set(file, json.toString());
    const after = JsonEdit.of(json.toString());
    const rootAfter = after.root;
    if (rootAfter === undefined) continue;
    const read = (name: string): unknown => {
      const member = after.member(rootAfter, name);
      return member === undefined ? undefined : after.valueOf(member.value);
    };
    state.resolver.update(home.packageDir, { imports: read("imports"), exports: read("exports") });
  }
}
