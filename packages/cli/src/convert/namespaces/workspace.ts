import path from "node:path";
import { findWorkspaceRoot } from "../../project/project-path.js";
import { createDiskSourceProvider, realDirOf } from "../../project/source-provider.js";
import { findWorkspacePackages } from "../../project/workspace-packages.js";
import {
  loadProject,
  mountedFiles,
  type MountedFile,
  type MountEntry,
  type NamespaceModule,
  ownNamespaces,
  type Project,
  targetOf,
} from "./project.js";
import type { Finding } from "./source-file.js";

/** The projects a run converts, and the namespaces each one's code may name. */
export interface Workspace {
  readonly root: string;
  /** Every workspace package's directory. */
  readonly packages: readonly string[];
  readonly projects: readonly Project[];
  /** Project → every namespace its code may name (its own, and those its mounts placed). */
  readonly names: ReadonlyMap<Project, Map<string, NamespaceModule>>;
  /** Project → positions of the `catalogs` entries to drop (another package's catalogs). */
  readonly dropEntries: ReadonlyMap<Project, Set<number>>;
}

/** What the run was asked to convert. */
export interface WorkspaceRequest {
  readonly cwd: string;
  readonly configPath?: string | undefined;
  readonly workspace?: boolean | undefined;
}

const isInside = (root: string, file: string): boolean => {
  const relative = path.relative(root, file);
  return !relative.startsWith("..") && !path.isAbsolute(relative);
};

/** The deepest of `roots` that holds `file`. */
const ownerRoot = (roots: readonly string[], file: string): string | undefined =>
  roots
    .filter((root) => isInside(root, file))
    .toSorted((left, right) => right.length - left.length)[0];

/** A mount entry with what it lists. */
interface Mounted {
  readonly project: Project;
  readonly entry: MountEntry;
  readonly files: readonly MountedFile[];
}

/** What loading the projects gathers. */
interface Loaded {
  readonly root: string;
  readonly packages: readonly string[];
  readonly projects: Map<string, Project>;
  readonly mounted: Mounted[];
  readonly findings: Finding[];
}

/** List a project's mounts; the packages they read from that are not loaded yet. */
async function followMounts(project: Project, loaded: Loaded): Promise<Project[]> {
  const found = await Promise.all(
    project.mounts.map(async (entry) => ({
      entry,
      files: await mountedFiles(project, entry, loaded.root),
    })),
  );
  const owners = new Set<string>();
  for (const { entry, files } of found) {
    if (files === undefined) {
      loaded.findings.push({
        file: project.configFile ?? project.root,
        message: `catalogs entry "${entry.pattern}" points outside the workspace: its mount was dropped, nothing else`,
      });
      continue;
    }
    loaded.mounted.push({ project, entry, files });
    for (const file of files) {
      const owner = ownerRoot(loaded.packages, file.file);
      if (owner !== undefined && !loaded.projects.has(owner)) owners.add(owner);
    }
  }
  const projects = await Promise.all([...owners].map((owner) => loadProject(owner)));
  for (const next of projects) loaded.projects.set(next.root, next);
  return projects;
}

/** Load the requested projects and, through their mounts, the packages they read catalogs of. */
async function loadProjects(request: WorkspaceRequest, findings: Finding[]): Promise<Loaded> {
  const cwd = realDirOf(path.resolve(request.cwd));
  const root = await findWorkspaceRoot(cwd);
  const packages = (await findWorkspacePackages(createDiskSourceProvider(root))).map((dir) =>
    realDirOf(path.join(root, dir)),
  );
  const start = request.workspace === true ? [...new Set([...packages, cwd])] : [cwd];
  const started = await Promise.all(
    start.map((dir) => loadProject(dir, dir === cwd ? request.configPath : undefined)),
  );
  const projects = new Map(
    started.map((project, index) => [start[index] ?? project.root, project]),
  );
  if (request.workspace === true && projects.get(cwd)?.configFile === undefined)
    projects.delete(cwd);
  const loaded: Loaded = { root, packages, projects, mounted: [], findings };
  // Breadth first: a mounted package may mount another one.
  let frontier = [...projects.values()];
  while (frontier.length > 0) {
    // oxlint-disable-next-line no-await-in-loop -- each level needs the packages the last one found
    const levels = await Promise.all(frontier.map((project) => followMounts(project, loaded)));
    frontier = levels.flat();
  }
  return loaded;
}

/** A module for files a mount lists that no project's config owns. */
function orphanModule(
  project: Project,
  name: string,
  files: readonly MountedFile[],
): NamespaceModule | undefined {
  const byLocale = new Map(files.map((file) => [file.locale, file.file]));
  const main = byLocale.get(project.defaultLocale);
  return main === undefined
    ? undefined
    : { owner: project, namespace: name, files: byLocale, target: targetOf(main) };
}

/**
 * Give a mount's files their mounted names, in the mounting project and in the package that owns
 * them (its own code may use those names too).
 *
 * @returns Whether another package's config owns every file (the mount entry can go).
 */
function nameMounted(
  { project, files }: Mounted,
  names: Map<Project, Map<string, NamespaceModule>>,
  byFile: ReadonlyMap<string, NamespaceModule>,
): boolean {
  let owned = files.length > 0;
  for (const [name, group] of Map.groupBy(files, (file) => file.name)) {
    const known = group.map((file) => byFile.get(file.file)).find((module) => module !== undefined);
    const module = known ?? orphanModule(project, name, group);
    if (known === undefined || known.owner === project) owned = false;
    if (module === undefined) continue;
    const projectNames = names.get(project);
    if (projectNames !== undefined && !projectNames.has(name)) projectNames.set(name, module);
    const ownerNames = names.get(module.owner);
    if (ownerNames !== undefined && !ownerNames.has(name)) ownerNames.set(name, module);
  }
  return owned;
}

/**
 * The projects to convert and the namespaces each may name: its own (by its config), and the
 * names its `mount` entries gave another package's catalogs (that package's code used them too).
 *
 * @param request - What to convert.
 * @param findings - Receives what was left as it is.
 * @returns The workspace.
 */
export async function loadWorkspace(
  request: WorkspaceRequest,
  findings: Finding[],
): Promise<Workspace> {
  const { root, packages, projects: loaded, mounted } = await loadProjects(request, findings);
  const projects = [...loaded.values()];
  const owned = await Promise.all(projects.map((project) => ownNamespaces(project)));
  const names = new Map(
    projects.map((project, index) => [project, owned[index] ?? new Map<string, NamespaceModule>()]),
  );
  const byFile = new Map<string, NamespaceModule>();
  for (const own of names.values()) {
    for (const module of own.values())
      for (const file of module.files.values()) byFile.set(file, module);
  }
  const dropEntries = new Map<Project, Set<number>>(
    projects.map((project) => [project, new Set()]),
  );
  for (const mount of mounted) {
    const { project, entry, files } = mount;
    if (nameMounted(mount, names, byFile)) dropEntries.get(project)?.add(entry.index);
    else if (files.length > 0) {
      findings.push({
        file: project.configFile ?? project.root,
        message: `the catalogs "${entry.pattern}" are mounted but no typedintl config of their package lists them: add one there; the entry keeps its pattern`,
      });
    }
  }
  return { root, packages, projects, names, dropEntries };
}
