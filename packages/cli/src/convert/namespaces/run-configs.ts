import path from "node:path";
import { createDiskSourceProvider } from "../../project/source-provider.js";
import { BUNDLER_CONFIGS, editBundlerConfig } from "./bundler.js";
import {
  catalogIndexes,
  importedFiles,
  mayBeImported,
  reportWholeIndexes,
  shownList,
} from "./catalog-index.js";
import { rewriteBarrel } from "./cleanup.js";
import { editJsonConfig, editModuleConfig } from "./config-file.js";
import { importsSplit, type Mode } from "./mode.js";
import { inOrder, type RunState } from "./plan.js";
import type { NamespaceModule, Project } from "./project.js";
import type { Workspace } from "./workspace.js";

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

const JSON_EXT_RE = /\.json$/u;

const DOT_RE = /\./gu;

/**
 * `ignoreUnused` patterns that name another package's keys by a mounted name (`kit.forms.email`),
 * as `typedintl check` names those keys now: by package (`packages/kit:forms.email`).
 */
function ignoredIds(project: Project, workspace: Workspace): Map<string, string> {
  const renames = new Map<string, string>();
  const foreign = [...(workspace.names.get(project) ?? new Map<string, NamespaceModule>())].filter(
    ([, module]) => module.owner !== project,
  );
  if (foreign.length === 0) return renames;
  const labelOf = (owner: Project): string =>
    path.relative(workspace.root, owner.root).replaceAll("\\", "/").replaceAll(DOT_RE, "~");
  for (const pattern of project.config.ignoreUnused) {
    const named = foreign
      .filter(([name]) => pattern === name || pattern.startsWith(`${name}.`))
      .toSorted(([left], [right]) => right.length - left.length)[0];
    if (named !== undefined) {
      const [name, module] = named;
      const rest = `${module.namespace}${pattern.slice(name.length)}`.replace(/^\./u, "");
      renames.set(pattern, `${labelOf(module.owner)}:${rest}`);
      continue;
    }
    // `kit.*`: every name below `kit.` is its package's namespace without `kit.`.
    const dot = pattern.indexOf(".");
    const prefix = dot === -1 ? undefined : pattern.slice(0, dot + 1);
    const below = prefix === undefined ? [] : foreign.filter(([name]) => name.startsWith(prefix));
    const owners = new Set(below.map(([, module]) => module.owner));
    const [owner] = owners;
    if (
      prefix !== undefined &&
      owner !== undefined &&
      owners.size === 1 &&
      below.every(([name, module]) => module.namespace === name.slice(prefix.length))
    ) {
      renames.set(pattern, `${labelOf(owner)}:${pattern.slice(prefix.length)}`);
    }
  }
  return renames;
}

/** Edit the config: removed keys go, `mount` entries of imported packages go, JSON patterns become `.ts`. */
async function editConfig(project: Project, workspace: Workspace, state: RunState): Promise<void> {
  const file = project.configFile;
  const renames = new Map<string, string>();
  for (const { pattern } of project.config.catalogPatterns ?? []) {
    if (JSON_EXT_RE.test(pattern)) renames.set(pattern, pattern.replace(JSON_EXT_RE, ".ts"));
  }
  const moved = [...state.movedJson.values()].filter(
    (target) => !path.relative(project.root, target).startsWith(".."),
  );
  if (project.config.catalogPatterns === undefined && moved.length > 0) {
    state.findings.push({
      file: file ?? project.root,
      message: `its JSON catalogs became .ts modules (${moved.map((target) => path.relative(project.root, target).replaceAll("\\", "/")).join(", ")}): list them in its catalogs`,
    });
  }
  const changes = {
    dropEntries: workspace.dropEntries.get(project) ?? new Set<number>(),
    renamePatterns: renames,
    renameIgnored: ignoredIds(project, workspace),
  };
  const edits = [changes.dropEntries, renames, changes.renameIgnored];
  const needed = project.removedKeys.length > 0 || edits.some((edit) => edit.size > 0);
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

/**
 * Delete what nothing reads once the sources are rewritten: barrels (`locales/en/index.ts`), JSON
 * catalogs that became `.ts` modules, the catalog-types declaration. Imports are resolved as the
 * project's tools resolve them (paths, aliases, package imports and exports); where an import is an
 * alias the codemod cannot follow, it may name one of them, so they stay and the import is reported.
 *
 * @param project - The project.
 * @param files - Every file of the run's projects (sources and catalogs).
 * @param state - The run.
 */
export async function deleteLeftovers(
  project: Project,
  files: readonly string[],
  state: RunState,
  targets: ReadonlySet<string> = new Set(),
): Promise<void> {
  const { plan } = state;
  const sources = createDiskSourceProvider(project.root);
  const globs = (project.config.catalogPatterns ?? []).flatMap((pattern) => pattern.barrels ?? []);
  const barrels = globs.length === 0 ? [] : await sources.listFiles(globs, ["**/node_modules/**"]);
  const { imported, unresolved, importers } = importedFiles(state, files);
  const indexes = catalogIndexes(project.root, files, state, targets);
  const json = [...state.movedJson.keys()].filter(
    (file) => !path.relative(project.root, file).startsWith(".."),
  );
  const barrelFiles = barrels.map((barrel) => path.join(project.root, barrel));
  const unread = [...barrelFiles, ...json, ...indexes.keys()].filter(
    (file) => !imported.has(file) && !mayBeImported(file, project.root, state),
  );
  reportWholeIndexes({ root: project.root, indexes, unread, importers }, state);
  const own = unresolved.filter(
    (entry) => !path.relative(project.root, entry.file).startsWith(".."),
  );
  if (unread.length > 0 && own.length > 0) {
    for (const entry of own) {
      state.findings.push({
        file: entry.file,
        line: entry.line,
        message: `imports "${entry.specifier}", which the codemod cannot resolve: it may import ${shownList(project.root, unread)}, so they were left in place`,
      });
    }
  } else {
    await inOrder(unread, async (file) => {
      await plan.read(file);
      plan.set(file, null);
    });
    // What was said of a file that goes is moot.
    const gone = new Set(unread);
    const kept = state.findings.filter((finding) => !gone.has(finding.file));
    state.findings.splice(0, state.findings.length, ...kept);
  }
  // A barrel that stays re-exports what its language files export now.
  await inOrder(barrelFiles, async (file) => {
    if (plan.has(file) === false) return;
    const code = await plan.read(file);
    const next = rewriteBarrel(file, code, state);
    if (next !== code) plan.set(file, next);
  });
  if (project.catalogTypes === undefined) return;
  const declaration = path.resolve(project.root, project.catalogTypes);
  if ((await plan.read(declaration).catch(() => undefined)) === undefined) return;
  const stillRead = files.some(
    (file) => file !== declaration && importsSplit(file, plan.final(file) ?? "", "virtual"),
  );
  if (!stillRead) plan.set(declaration, null);
}
