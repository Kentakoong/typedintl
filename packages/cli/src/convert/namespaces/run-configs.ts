import path from "node:path";
import { createDiskSourceProvider } from "../../project/source-provider.js";
import { BUNDLER_CONFIGS, editBundlerConfig } from "./bundler.js";
import { editJsonConfig, editModuleConfig } from "./config-file.js";
import { resolveRelative } from "./imports.js";
import type { Mode } from "./mode.js";
import { inOrder, type Plan, type RunState } from "./plan.js";
import type { Project } from "./project.js";
import type { Workspace } from "./workspace.js";

const SPECIFIER_RE = /(?:from|import)\s*\(?\s*["']([^"']+)["']/gu;
const GLOB_META_RE = /[*?{[]/u;
const GENERIC_DIRS = new Set(["", ".", "..", "src", "app", "lib"]);

/** Text that names a project's catalog files in a bundler test: the last folder before a glob. */
function catalogTokens(project: Project): string[] {
  const { catalogs } = project.config;
  const globs = [
    ...(Array.isArray(catalogs) ? catalogs : Object.values(catalogs).flat()),
    ...project.mounts.map((entry) => entry.pattern),
  ];
  const tokens = new Set<string>();
  for (const glob of globs) {
    const meta = glob.search(GLOB_META_RE);
    const fixed = meta === -1 ? path.posix.dirname(glob) : glob.slice(0, meta);
    const folder = fixed.split("/").findLast((segment) => segment.length > 0) ?? "";
    if (!GENERIC_DIRS.has(folder)) tokens.add(folder);
  }
  return [...tokens];
}

/** Edit the config: removed keys go, `mount` entries of imported packages go, patterns join. */
async function editConfig(project: Project, workspace: Workspace, state: RunState): Promise<void> {
  const file = project.configFile;
  const changes = {
    dropEntries: workspace.dropEntries.get(project) ?? new Set<number>(),
    addPatterns: state.patterns.get(project) ?? [],
  };
  const needed =
    project.removedKeys.length > 0 ||
    changes.addPatterns.length > 0 ||
    changes.dropEntries.size > 0;
  if (file === undefined || !needed) return;
  const code = await state.plan.read(file);
  const edited = file.endsWith(".json")
    ? editJsonConfig(code, changes)
    : editModuleConfig(file, code, changes);
  if (edited.content !== code) state.plan.set(file, edited.content);
  if (edited.problem !== undefined) state.findings.push({ file, message: edited.problem });
}

/**
 * Edit a project's typedintl config, and for an app its bundler config (word grouping goes).
 *
 * @param project - The project.
 * @param mode - How it moves.
 * @param workspace - The run's projects.
 * @param state - The run.
 */
export async function editConfigs(
  project: Project,
  mode: Mode,
  workspace: Workspace,
  state: RunState,
): Promise<void> {
  await editConfig(project, workspace, state);
  if (mode !== "app") return;
  const tokens = catalogTokens(project);
  await inOrder(BUNDLER_CONFIGS, async (name) => {
    const file = path.join(project.root, name);
    const code = await state.plan.read(file).catch(() => undefined);
    if (code === undefined) return;
    const edited = editBundlerConfig(file, code, tokens);
    if (edited.content !== code) state.plan.set(file, edited.content);
    for (const problem of edited.problems) state.findings.push({ file, message: problem });
  });
}

/** Files the final sources import (relative specifiers, resolved). */
function importedFiles(plan: Plan, files: readonly string[]): Set<string> {
  const imported = new Set<string>();
  for (const file of files) {
    const code = plan.final(file);
    if (code === undefined) continue;
    for (const match of code.matchAll(SPECIFIER_RE)) {
      const resolved = resolveRelative(file, match[1] ?? "");
      if (resolved !== undefined) imported.add(resolved);
    }
  }
  return imported;
}

/**
 * Delete the barrels (`locales/en/index.ts`) and the catalog-types declaration nothing reads
 * once the sources are rewritten.
 *
 * @param project - The project.
 * @param files - Every file of the run's projects (sources and catalogs).
 * @param state - The run.
 */
export async function deleteLeftovers(
  project: Project,
  files: readonly string[],
  state: RunState,
): Promise<void> {
  const { plan } = state;
  const sources = createDiskSourceProvider(project.root);
  const globs = (project.config.catalogPatterns ?? []).flatMap((pattern) => pattern.barrels ?? []);
  const barrels = globs.length === 0 ? [] : await sources.listFiles(globs, ["**/node_modules/**"]);
  const imported = importedFiles(plan, files);
  const unread = barrels
    .map((barrel) => path.join(project.root, barrel))
    .filter((file) => !imported.has(file));
  await inOrder(unread, async (file) => {
    await plan.read(file);
    plan.set(file, null);
  });
  if (project.catalogTypes === undefined) return;
  const declaration = path.resolve(project.root, project.catalogTypes);
  if ((await plan.read(declaration).catch(() => undefined)) === undefined) return;
  const stillRead = files.some(
    (file) =>
      file !== declaration && plan.final(file)?.includes("virtual:typedintl/catalogs") === true,
  );
  if (!stillRead) plan.set(declaration, null);
}
