import path from "node:path";
import {
  exportedLocaleSpecifier,
  localeImportsTarget,
  localeSpecifier,
} from "../../project/locale-imports.js";
import { relativeSpecifier, type ExtensionStyle } from "./names.js";
import { closesNamespace } from "./open-paths.js";
import type { NamespaceModule, Project } from "./project.js";
import type { SpecifierResolver } from "./resolve.js";
import type { Finding } from "./source-file.js";

const JSON_EXT_RE = /\.json$/u;

/** Where a project's namespaces are imported from: its package and the `#locales/*` target. */
export interface LocaleHome {
  readonly project: Project;
  /** The directory of the `package.json` that holds the entry. */
  readonly packageDir: string | undefined;
  /** The entry's target (`./src/locales/*\/en.ts`), or why the project cannot have one. */
  readonly target: string | undefined;
  readonly problem: string | undefined;
}

/**
 * The `#locales/*` target of a project as the migration leaves it: a JSON catalogs pattern is a
 * TypeScript one by then.
 *
 * @param project - The project.
 * @param resolver - Finds its package.
 * @returns Where its namespaces are imported from.
 */
export function localeHome(project: Project, resolver: SpecifierResolver): LocaleHome {
  const packageDir = resolver.packageDirOf(project.root);
  if (packageDir === undefined) {
    return {
      project,
      packageDir,
      target: undefined,
      problem: "no package.json holds the project, so it has no package imports",
    };
  }
  const patterns = project.config.catalogPatterns?.map((entry) => ({
    ...entry,
    pattern: entry.pattern.replace(JSON_EXT_RE, ".ts"),
  }));
  const found = localeImportsTarget(
    { catalogPatterns: patterns, defaultLocale: project.defaultLocale },
    project.root,
    packageDir,
  );
  return { project, packageDir, target: found.target, problem: found.problem };
}

/** The file `#locales/<namespace>` names under a home's target. */
export const fileFor = (home: LocaleHome, namespace: string): string | undefined =>
  home.packageDir === undefined || home.target === undefined
    ? undefined
    : path.resolve(home.packageDir, home.target.replace("*", namespace.replaceAll(".", "/")));

/** What the locator needs of the run. */
export interface LocatorInput {
  readonly homes: ReadonlyMap<Project, LocaleHome>;
  readonly resolver: SpecifierResolver;
  readonly findings: Finding[];
  /** Receives the packages whose namespaces another package imports. */
  readonly exported: Set<Project>;
}

/** How a file imports a namespace module. */
export type Locator = (
  from: string,
  module: NamespaceModule,
  style: ExtensionStyle,
  importer?: Project,
) => string;

/**
 * How a file imports a namespace: `#locales/<namespace>` inside the package that owns it,
 * `<package>/locales/<namespace>` from another package that depends on it. Where neither works
 * (no single catalogs pattern, a package that is no dependency) the import stays a relative path
 * and the reason is reported once.
 *
 * @param input - The run's homes and findings.
 * @returns The locator.
 */
export function createLocator(input: LocatorInput): Locator {
  const reported = new Set<string>();
  const report = (file: string, message: string): void => {
    const key = `${file}\0${message}`;
    if (reported.has(key)) return;
    reported.add(key);
    input.findings.push({ file, message });
  };
  return (from, module, style, importer) => {
    const owner = module.owner;
    const home = input.homes.get(owner);
    const viaImports =
      home?.target !== undefined && fileFor(home, module.namespace) === module.target;
    const fromPackage = input.resolver.packageDirOf(path.dirname(from));
    const relative = (): string => relativeSpecifier(from, module.target, style);
    if (home !== undefined && fromPackage === home.packageDir) {
      if (viaImports) return localeSpecifier(module.namespace);
      report(owner.configFile ?? owner.root, whyNotImports(home, module.namespace));
      return relative();
    }
    const name = owner.manifest?.name;
    // The package the importing file is in decides, not the project whose include listed it.
    const depends = dependsOn(input.resolver, fromPackage, name);
    const closed = closedPath(input, home, module);
    if (viaImports && depends && name !== undefined && closed === undefined) {
      input.exported.add(owner);
      return exportedLocaleSpecifier(name, module.namespace);
    }
    report(
      fromPackage ?? importer?.root ?? from,
      `imports namespaces of ${owner.root} by relative path: ${whyRelative(name, depends, closed)}`,
    );
    return relative();
  };
}

/** Whether the package at `dir` lists `name` among its dependencies (of any kind). */
function dependsOn(
  resolver: SpecifierResolver,
  dir: string | undefined,
  name: string | undefined,
): boolean {
  if (dir === undefined || name === undefined) return false;
  return resolver.packageAt(dir)?.dependencies.has(name) === true;
}

/** The subpath of a namespace its package closes to others (`"./locales/secret": null`). */
function closedPath(
  { resolver }: LocatorInput,
  home: LocaleHome | undefined,
  { namespace, target }: NamespaceModule,
): string | undefined {
  const dir = home?.packageDir;
  const info = dir === undefined ? undefined : resolver.packageAt(dir);
  if (dir === undefined || info?.name === undefined) return undefined;
  const subpath = exportedLocaleSpecifier(".", namespace);
  const file = `./${path.relative(dir, target).replaceAll("\\", "/")}`;
  const named = resolver.resolve(target, exportedLocaleSpecifier(info.name, namespace));
  const isOpen = named.kind === "file";
  return closesNamespace(info.exports, subpath, file, isOpen) ? subpath : undefined;
}

/** Why a package imports its own namespace by relative path. */
function whyNotImports(home: LocaleHome, namespace: string): string {
  if (home.problem !== undefined)
    return `${home.problem}: its namespaces are imported by relative path`;
  return `namespace "${namespace}" is not where "#locales/*" maps it: it is imported by relative path`;
}

/** Why a package imports another's namespaces by relative path. */
function whyRelative(
  name: string | undefined,
  depends: boolean,
  closed: string | undefined,
): string {
  if (name === undefined) return "that package has no name";
  if (depends && closed !== undefined) return `its "exports" closes "${closed}" with null`;
  return depends
    ? "its namespaces have no package imports entry"
    : `the project does not depend on ${name}`;
}
