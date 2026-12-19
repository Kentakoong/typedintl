import { writeManifests } from "./manifest.js";
import { includedFiles, modeOf, ownedSources, type Mode } from "./mode.js";
import { outsideImports } from "./outside.js";
import { apply, createState, inOrder, type FileChange, type Finding } from "./plan.js";
import { type NamespaceModule, type Project, targetOf } from "./project.js";
import { convertModule } from "./run-catalogs.js";
import { deleteLeftovers, editConfigs } from "./run-configs.js";
import { reportLeft } from "./run-left.js";
import { rewriteSources } from "./run-sources.js";
import { loadWorkspace, type Workspace } from "./workspace.js";

export type { FileChange, Finding } from "./plan.js";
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
      for (const file of module.files.values()) files.add(file).add(targetOf(file));
      files.add(module.target);
    }
  }
  return files;
}

/**
 * Move an app (and the workspace packages whose catalogs it mounts) to namespaces imported by
 * name: each package's `package.json` gets `"imports": { "#locales/*": … }` from its config (and
 * `"exports": { "./locales/*": … }` when another package imports its namespaces), every namespace
 * string and every import of a default-locale file becomes the import of `#locales/<namespace>`
 * (`<package>/locales/<namespace>` from another package), the main language's files default-export
 * `defineMessages({ … })` and the others plain `{ … } satisfies TranslationOf<typeof ns>` (JSON catalogs
 * become such modules), `defineI18n` loses `messages` and `load`, and the config keys, barrels and
 * bundler grouping 0.4 removed go. What it cannot tell is reported, not guessed. A second run
 * changes nothing; after a change of the default locale it swaps the two forms.
 *
 * @param options - Where, and whether to write.
 * @returns The changes (written unless `dryRun`) and the findings.
 */
export async function migrateToNamespaces(
  options: NamespaceMigrateOptions,
): Promise<NamespaceMigrateResult> {
  const loadFindings: Finding[] = [];
  const workspace = await loadWorkspace(options, loadFindings);
  const state = createState(workspace);
  const { plan, findings } = state;
  findings.push(...loadFindings);
  const skip = catalogFiles(workspace);
  const projects = new Map<Project, { mode: Mode; sources: string[] }>();
  const owned = await ownedSources(workspace.projects, workspace.packages, skip);
  await inOrder(workspace.projects, async (project) => {
    const sources = owned.get(project) ?? [];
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
  const listed = await Promise.all(workspace.projects.map((project) => includedFiles(project)));
  const known = new Set(converting.flatMap(([, entry]) => entry.sources));
  for (const { files } of modules.values()) for (const file of files.values()) known.add(file);
  state.outside = await outsideImports(state.resolver, known, listed.flat());
  await inOrder(modules.values(), (module) => convertModule(module, state, state.locate));
  await inOrder(converting, async ([project, { mode, sources }]) => {
    await rewriteSources({ project, mode, sources, workspace }, state);
    await editConfigs(project, mode, workspace, state);
  });
  const owners = new Set([...modules.values()].map((module) => module.owner));
  const sources = [...projects.values()].flatMap((entry) => entry.sources);
  const files = [...new Set([...sources, ...skip, ...plan.after.keys()])];
  await writeManifests(
    converting.map(([project]) => project),
    (project) => owners.has(project),
    state,
    files,
  );
  const targets = new Set(modules.keys());
  await inOrder(converting, ([project]) => deleteLeftovers(project, files, state, targets));
  const rewritten = converting.flatMap(([, entry]) => entry.sources);
  await reportLeft([...modules.values()], rewritten, state);
  // The same thing said of the same line once.
  const seen = new Set<string>();
  const unique = findings.filter((finding) => {
    const key = `${finding.file}\0${finding.line ?? ""}\0${finding.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  findings.splice(0, findings.length, ...unique);
  const changes = plan.changes();
  if (options.dryRun !== true) await apply(changes);
  return { changes, findings };
}
