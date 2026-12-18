import path from "node:path";
import { isObj } from "@typedintl/shared";
import type { ObjectExpression } from "oxc-parser";
import {
  entryTarget,
  LOCALE_EXPORTS_KEY,
  LOCALE_IMPORTS_KEY,
  localeImportsProblem,
} from "../../project/locale-imports.js";
import { SPECIFIER_RE } from "./imports.js";
import { JsonEdit } from "./json-edit.js";
import type { RunState } from "./plan.js";
import type { Project } from "./project.js";
import type { LocaleHome } from "./specifiers.js";

const DOT_SLASH_RE = /^\.\//u;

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

/** `main` as an `exports` target (`./dist/index.js`). */
const asTarget = (file: string): string => (DOT_SLASH_RE.test(file) ? file : `./${file}`);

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
 * Set `"./locales/*"` in `exports`, for a package whose namespaces another package imports. A
 * package without `exports` gets one, which closes every other path into it: reported.
 */
function writeExports(
  { json, root, file, state }: Manifest,
  target: string,
  deep: ReadonlyMap<string, string>,
): void {
  const exports = json.member(root, "exports");
  if (exports === undefined) {
    const main = json.member(root, "module") ?? json.member(root, "main");
    const entry = main === undefined ? undefined : json.valueOf(main.value);
    // `exports` closes every other path into the package: the ones the workspace imports stay open.
    const value = {
      ...(typeof entry === "string" ? { ".": asTarget(entry) } : {}),
      [LOCALE_EXPORTS_KEY]: target,
      ...Object.fromEntries(deep),
    };
    json.set(root, "exports", value);
    const named = [".", LOCALE_EXPORTS_KEY].filter((key) => key in value).map((key) => `"${key}"`);
    const others =
      deep.size === 0 ? "" : ` and the ${deep.size} other path(s) the workspace imports`;
    state.findings.push({
      file,
      message: `had no "exports": it has ${named.join(" and ")}${others} now, which is all another package can import of it`,
    });
    return;
  }
  const value = json.valueOf(exports.value);
  const subpaths = isObj(value) && Object.keys(value).some((key) => key.startsWith("."));
  if (exports.value.type !== "ObjectExpression" || !subpaths) {
    // `"exports": "./index.js"` or conditions only: the same entry as ".".
    json.replace(exports.value, { ".": value, [LOCALE_EXPORTS_KEY]: target });
    return;
  }
  const current = isObj(value) ? value[LOCALE_EXPORTS_KEY] : undefined;
  if (entryTarget(current) === target) return;
  json.set(exports.value, LOCALE_EXPORTS_KEY, target);
  if (current !== undefined) {
    state.findings.push({
      file,
      message: `"exports" "${LOCALE_EXPORTS_KEY}" mapped to ${JSON.stringify(current)}: it maps to "${target}" now, so other packages import its namespaces by name (<package>/locales/<namespace>)`,
    });
  }
}

/**
 * The paths into a package without `exports` that the workspace's files import by its name
 * (`@acme/kit/src/field`, `@acme/kit/locales/forms/th`), each with the file it is: what `exports`
 * must keep open. Its namespaces (`<package>/locales/forms`) are `"./locales/*"`'s.
 */
function deepImports(
  packageDir: string,
  target: string,
  files: readonly string[],
  state: RunState,
): Map<string, string> {
  // What `"./locales/*"` maps a subpath to (`locales/forms` → `locales/forms/en.ts`).
  const viaLocales = (subpath: string): string | undefined =>
    subpath.startsWith("locales/")
      ? path.join(packageDir, target.replace("*", subpath.slice("locales/".length)))
      : undefined;
  const name = state.resolver.packageAt(packageDir)?.name;
  const deep = new Map<string, string>();
  if (name === undefined) return deep;
  const prefix = `${name}/`;
  for (const from of files) {
    const code = state.plan.final(from);
    if (code === undefined || !code.includes(prefix)) continue;
    for (const match of code.matchAll(SPECIFIER_RE)) {
      const specifier = match[1] ?? "";
      if (!specifier.startsWith(prefix)) continue;
      const found = state.resolver.resolve(from, specifier);
      const subpath = specifier.slice(prefix.length);
      // A namespace, which `"./locales/*"` serves; a language file by its path needs its own.
      if (found.kind !== "file" || viaLocales(subpath) === found.file) continue;
      const relative = path.relative(packageDir, found.file).replaceAll("\\", "/");
      deep.set(`./${subpath}`, `./${relative}`);
    }
  }
  return new Map([...deep].toSorted(([left], [right]) => left.localeCompare(right)));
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
      writeExports(manifest, target, deepImports(home.packageDir, target, files, state));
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
