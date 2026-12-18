import path from "node:path";
import { compileCatalogPattern, matchCatalogEntry } from "../../catalog/patterns.js";
import { compileGlobs, matchesAnyGlob } from "../../project/source-provider.js";
import { convertDefaultModule, convertLocaleModule, jsonModule } from "./catalogs.js";
import { inOrder, type RunState } from "./plan.js";
import type { NamespaceModule, Project } from "./project.js";

const JSON_EXT_RE = /\.json$/u;

const relativeTo = (root: string, file: string): string =>
  path.relative(root, file).replaceAll("\\", "/");

/** Whether the project's config lists `relative` (a path from its root). */
function isListed(project: Project, relative: string): boolean {
  const { catalogs, catalogPatterns, locales } = project.config;
  if (catalogPatterns !== undefined) {
    return matchCatalogEntry(relative, catalogPatterns, locales) !== undefined;
  }
  const globs = Array.isArray(catalogs) ? catalogs : Object.values(catalogs).flat();
  return matchesAnyGlob(relative, compileGlobs(globs));
}

/** The `{ pattern }` a JSON default-locale catalog turned `.ts` needs, when the config lists none. */
function patternFor(project: Project, json: string, target: string): string | undefined {
  const relative = relativeTo(project.root, target);
  const jsonRelative = relativeTo(project.root, json);
  const pattern = project.config.catalogPatterns?.find(
    (entry) => matchCatalogEntry(jsonRelative, [entry], project.config.locales) !== undefined,
  );
  if (pattern === undefined || !JSON_EXT_RE.test(pattern.pattern)) return undefined;
  const next = pattern.pattern.replace(JSON_EXT_RE, ".ts");
  const listed = matchCatalogEntry(relative, [compileCatalogPattern(next)], project.config.locales);
  return listed === undefined ? undefined : next;
}

/** A default-locale JSON catalog becomes a `.ts` module with the same words. */
async function moveJson(module: NamespaceModule, main: string, state: RunState): Promise<void> {
  const { plan } = state;
  plan.set(module.target, jsonModule(await plan.read(main)));
  plan.set(main, null);
  state.movedJson.set(main, module.target);
  const project = module.owner;
  if (isListed(project, relativeTo(project.root, module.target))) return;
  const pattern = patternFor(project, main, module.target);
  if (pattern === undefined) {
    state.findings.push({
      file: main,
      message: `became ${path.basename(module.target)}: add it to the config's catalogs`,
    });
    return;
  }
  const list = state.patterns.get(project) ?? [];
  if (!list.includes(pattern)) list.push(pattern);
  state.patterns.set(project, list);
}

/**
 * Convert a namespace's catalog modules: the default locale's to `defineMessages` (a JSON one
 * becomes `.ts`), then the other locales' to `satisfies LocaleShape<typeof en>`.
 *
 * @param module - The namespace.
 * @param state - The run.
 */
export async function convertModule(module: NamespaceModule, state: RunState): Promise<void> {
  const { plan } = state;
  const main = module.files.get(module.owner.defaultLocale);
  if (main === undefined || module.namespace === "") return;
  if (main === module.target) {
    const result = convertDefaultModule(main, await plan.read(main), module.namespace);
    if (result.kind === "problem") state.findings.push({ file: main, message: result.message });
    if (result.kind === "changed") {
      plan.set(main, result.content);
      if (result.exportName !== undefined) state.exportNames.set(main, result.exportName);
    }
  } else {
    await moveJson(module, main, state);
  }
  const others = [...module.files].filter(
    ([locale, file]) => locale !== module.owner.defaultLocale && !JSON_EXT_RE.test(file),
  );
  await inOrder(others, async ([, file]) => {
    const result = convertLocaleModule(file, await plan.read(file), module);
    if (result.kind === "problem") state.findings.push({ file, message: result.message });
    if (result.kind === "changed") plan.set(file, result.content);
  });
}
