import { modeOf, sourcesOf, type Mode } from "./mode.js";
import { apply, createState, inOrder, type FileChange } from "./plan.js";
import type { NamespaceModule, Project } from "./project.js";
import { convertModule } from "./run-catalogs.js";
import { deleteLeftovers, editConfigs } from "./run-configs.js";
import { rewriteSources } from "./run-sources.js";
import type { Finding } from "./source-file.js";
import { loadWorkspace, type Workspace } from "./workspace.js";

export type { Finding } from "./source-file.js";
export type { FileChange } from "./plan.js";
export { lineDiff } from "./diff.js";

/** Options for {@link migrateToNamespaces}. */
export interface NamespaceMigrateOptions {
  /** Project root (absolute or relative to the process). */
  readonly cwd: string;
  /** Config file relative to `cwd`. */
  readonly configPath?: string | undefined;
  /** Convert every workspace package that has a typedintl config. */
  readonly workspace?: boolean | undefined;
  /** Compute the changes without writing them. */
  readonly dryRun?: boolean | undefined;
}

/** Result of {@link migrateToNamespaces}. */
export interface NamespaceMigrateResult {
  readonly changes: readonly FileChange[];
  /** What was left for a person, with where and why. */
  readonly findings: readonly Finding[];
}

const WHOLE_CATALOG =
  "keeps a whole catalog (defineI18n with messages and whole-locale loaders): left as it is";

/** Every catalog file of the run (sources skip them). */
function catalogFiles(workspace: Workspace): Set<string> {
  const files = new Set<string>();
  for (const names of workspace.names.values()) {
    for (const module of names.values()) {
      for (const file of module.files.values()) files.add(file);
      files.add(module.target);
    }
  }
  return files;
}

/**
 * Move an app (and the workspace packages whose catalogs it mounts) from string namespaces to
 * namespace values: each default-locale catalog module default-exports `defineMessages({ … })`,
 * other locales `satisfies LocaleShape<typeof en>`, every namespace string becomes the import of
 * its module (a subtree its second argument), `defineI18n` loses `messages` and `load`, and the
 * config, barrels and bundler grouping 0.4 removed go. What it cannot tell is reported, not guessed.
 *
 * @param options - Where, and whether to write.
 * @returns The changes (written unless `dryRun`) and the findings.
 */
export async function migrateToNamespaces(
  options: NamespaceMigrateOptions,
): Promise<NamespaceMigrateResult> {
  const state = createState();
  const { plan, findings } = state;
  const workspace = await loadWorkspace(options, findings);
  const skip = catalogFiles(workspace);
  const projects = new Map<Project, { mode: Mode; sources: string[] }>();
  await inOrder(workspace.projects, async (project) => {
    const sources = await sourcesOf(project, skip);
    const mode = await modeOf(project, sources, plan, workspace.names.get(project) ?? new Map());
    projects.set(project, { mode, sources });
    if (mode === "whole") findings.push({ file: project.root, message: WHOLE_CATALOG });
  });
  const converting = [...projects].filter(([, { mode }]) => mode !== "whole");
  // A package's modules once, even when several apps mount them (the first project's view).
  const modules = new Map<string, NamespaceModule>();
  for (const [project] of converting) {
    for (const module of workspace.names.get(project)?.values() ?? []) {
      if (!modules.has(module.target) && projects.get(module.owner)?.mode !== "whole") {
        modules.set(module.target, module);
      }
    }
  }
  await inOrder(modules.values(), (module) => convertModule(module, state));
  await inOrder(converting, async ([project, { mode, sources }]) => {
    await rewriteSources({ project, mode, sources, workspace }, state);
    await editConfigs(project, mode, workspace, state);
  });
  const sources = [...projects.values()].flatMap((entry) => entry.sources);
  const files = [...new Set([...sources, ...skip, ...plan.after.keys()])];
  await inOrder(converting, ([project]) => deleteLeftovers(project, files, state));
  const changes = plan.changes();
  if (options.dryRun !== true) await apply(changes);
  return { changes, findings };
}
