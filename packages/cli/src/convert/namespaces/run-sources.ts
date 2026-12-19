import { hookAliases } from "./arguments.js";
import { parse } from "./ast.js";
import { bundleRecords, localeFiles } from "./bundled.js";
import { rewriteCalls } from "./calls.js";
import { cleanup } from "./cleanup.js";
import { setupKinds, type Mode } from "./mode.js";
import { inOrder, type RunState } from "./plan.js";
import type { NamespaceModule, Project } from "./project.js";
import { SourceFile, type SourceContext } from "./source-file.js";
import type { Workspace } from "./workspace.js";

const DEFAULT_HOOKS = ["useTranslations", "getTranslations"];
const EXPORTS_RE = /\bexport\b/u;

/** What rewriting a project's sources needs. */
export interface SourcesStep {
  readonly project: Project;
  readonly mode: Mode;
  readonly sources: readonly string[];
  readonly workspace: Workspace;
}

/**
 * The project's translation hooks: the defaults, the config's `translationHooks`, and the names a
 * module of the project exports them under (`export const { useTranslations: useT } = i18n`).
 */
async function projectHooks(step: SourcesStep, state: RunState): Promise<Set<string>> {
  const hooks = new Set([...DEFAULT_HOOKS, ...step.project.config.translationHooks]);
  await inOrder(step.sources, async (file) => {
    const code = await state.plan.read(file);
    if (!EXPORTS_RE.test(code)) return;
    const { program, ok } = parse(file, code);
    if (!ok) return;
    for (const statement of program.body) {
      if (statement.type !== "ExportNamedDeclaration" || statement.declaration == null) continue;
      const alias = hookAliases({ ...program, body: [statement.declaration] }, hooks);
      for (const name of alias) hooks.add(name);
    }
  });
  return hooks;
}

/** The own namespaces of each workspace project `project` depends on. */
function dependencyNames(
  project: Project,
  workspace: Workspace,
): ReadonlyMap<string, NamespaceModule>[] {
  const dependencies = project.manifest?.dependencies ?? new Set<string>();
  return workspace.projects.flatMap((other) => {
    const name = other.manifest?.name;
    if (other === project || name === undefined || !dependencies.has(name)) return [];
    const own = [...(workspace.names.get(other) ?? new Map<string, NamespaceModule>())].filter(
      ([, module]) => module.owner === other,
    );
    return [new Map(own)];
  });
}

/** The project's files that call typedintl's `defineI18n`. */
async function setupFilesOf(step: SourcesStep, state: RunState): Promise<Set<string>> {
  const files = new Set<string>();
  await inOrder(step.sources, async (file) => {
    if (setupKinds(file, await state.plan.read(file)).length > 0) files.add(file);
  });
  return files;
}

/**
 * Rewrite a project's source files: every namespace string to the import of its module (and,
 * for an app, its setup), every import of a namespace's default-locale file to its name
 * (`#locales/checkout`), then the imports those rewrites leave unread.
 *
 * @param step - The project and its files.
 * @param state - The run.
 */
export async function rewriteSources(step: SourcesStep, state: RunState): Promise<void> {
  const { project, workspace } = step;
  const { plan } = state;
  const context: SourceContext = {
    project,
    names: workspace.names.get(project) ?? new Map(),
    hooks: await projectHooks(step, state),
    setup: step.mode === "app",
    specifier: (from, module, style) => state.locate(from, module, style, project),
    resolver: state.resolver,
    exportNames: state.exportNames,
    findings: state.findings,
    listed: state.listed,
    setupFiles: await setupFilesOf(step, state),
    dependencyNames: dependencyNames(project, workspace),
  };
  for (const hook of context.hooks) state.hooks.add(hook);
  const modules = new Set<NamespaceModule>();
  for (const names of workspace.names.values())
    for (const module of names.values()) modules.add(module);
  const cleanupContext = { ...context, movedJson: state.movedJson, modules: [...modules] };
  const files = localeFiles(modules);
  await inOrder(step.sources, async (file) => {
    const before = await plan.read(file);
    const { program, ok } = parse(file, before);
    if (!ok) {
      state.findings.push({ file, message: "it does not parse: left as it is" });
      return;
    }
    const source = new SourceFile(file, before, program, context);
    if (!(await bundleRecords(source, files, plan))) return;
    rewriteCalls(source);
    const after = source.changed ? source.finish() : before;
    const cleaned = cleanup(file, before, after, cleanupContext);
    if (cleaned !== before) plan.set(file, cleaned);
  });
}
