import { parse } from "./ast.js";
import { rewriteCalls } from "./calls.js";
import { cleanup } from "./cleanup.js";
import type { Mode } from "./mode.js";
import { inOrder, type RunState } from "./plan.js";
import type { Project } from "./project.js";
import { SourceFile } from "./source-file.js";
import { specifierFor } from "./specifiers.js";
import type { Workspace } from "./workspace.js";

const DEFAULT_HOOKS = ["useTranslations", "getTranslations"];

/** What rewriting a project's sources needs. */
export interface SourcesStep {
  readonly project: Project;
  readonly mode: Mode;
  readonly sources: readonly string[];
  readonly workspace: Workspace;
}

/**
 * Rewrite a project's source files: every namespace string to the import of its module (and,
 * for an app, its setup), then the imports those rewrites leave unread.
 *
 * @param step - The project and its files.
 * @param state - The run.
 */
export async function rewriteSources(step: SourcesStep, state: RunState): Promise<void> {
  const { project, workspace } = step;
  const { plan } = state;
  const relativeOwners = new Set<Project>();
  const specifier = specifierFor(project, (owner) => {
    if (relativeOwners.has(owner)) return;
    relativeOwners.add(owner);
    state.findings.push({
      file: project.root,
      message: `imports catalogs of ${owner.root} by relative path: that package is no dependency with an "exports" entry for them`,
    });
  });
  const context = {
    project,
    names: workspace.names.get(project) ?? new Map(),
    hooks: new Set([...DEFAULT_HOOKS, ...project.config.translationHooks]),
    setup: step.mode === "app",
    specifier,
    exportNames: state.exportNames,
    findings: state.findings,
  };
  await inOrder(step.sources, async (file) => {
    const before = await plan.read(file);
    const { program, ok } = parse(file, before);
    if (!ok) {
      state.findings.push({ file, message: "it does not parse: left as it is" });
      return;
    }
    const source = new SourceFile(file, before, program, context);
    rewriteCalls(source);
    const after = source.changed ? source.finish() : before;
    const cleaned = cleanup(file, before, after, state);
    if (cleaned !== before) plan.set(file, cleaned);
  });
}
