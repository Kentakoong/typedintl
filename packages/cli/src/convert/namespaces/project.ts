import { readFile } from "node:fs/promises";
import path from "node:path";
import { isObj } from "@typedintl/shared";
import { compileCatalogPattern, matchCatalogEntry } from "../../catalog/patterns.js";
import { listCatalogModules } from "../../plugins/catalog-modules.js";
import {
  type CliConfig,
  configFromModuleExport,
  findConfigFile,
  parseCliConfig,
} from "../../project/config.js";
import { importProjectModule, resolveProjectFile } from "../../project/project-path.js";
import { createDiskSourceProvider } from "../../project/source-provider.js";

/** Config keys 0.4 removed; the codemod drops them. */
export const REMOVED_CONFIG_KEYS = ["catalogTypes", "lazy"] as const;
const MODULE_CONFIG_RE = /\.(?:[cm]?ts|[cm]?js)$/u;

/** A `catalogs` entry with a `mount` (a shared package's catalogs placed in the app's tree). */
export interface MountEntry {
  /** Position in the config's `catalogs`. */
  readonly index: number;
  readonly pattern: string;
  /** Dotted prefix of its namespaces. */
  readonly mount: string;
}

/** What the codemod reads of a project's `package.json`. */
export interface Manifest {
  readonly name: string | undefined;
  readonly exports: unknown;
  readonly dependencies: ReadonlySet<string>;
}

/** A project: a directory with a typedintl config. */
export interface Project {
  /** Absolute path. */
  readonly root: string;
  /** Absolute path of its config file, if it has one. */
  readonly configFile: string | undefined;
  /** The config without the keys 0.4 removed and without `mount` entries. */
  readonly config: CliConfig;
  readonly defaultLocale: string;
  readonly mounts: readonly MountEntry[];
  /** Removed keys the config has (`catalogTypes`, `lazy`, `mount`, `namespaces`). */
  readonly removedKeys: readonly string[];
  /** The raw `catalogTypes` path, relative to the root. */
  readonly catalogTypes: string | undefined;
  readonly manifest: Manifest | undefined;
}

/** The config's default export, as the CLI loads it, without validation. */
async function rawConfig(root: string, file: string): Promise<unknown> {
  if (!MODULE_CONFIG_RE.test(file)) {
    const text = await readFile(path.join(root, file), "utf8");
    return JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text);
  }
  const sources = createDiskSourceProvider(root);
  const module = await importProjectModule(await resolveProjectFile(sources, file, "Config"), file);
  return isObj(module) && "default" in module ? module["default"] : module;
}

/** Mount entries of `catalogs`, and the entries left for the project's own listing. */
function splitMounts(catalogs: unknown): {
  readonly mounts: MountEntry[];
  readonly own: unknown;
  readonly removed: string[];
} {
  if (!Array.isArray(catalogs) || !catalogs.every((entry) => isObj(entry))) {
    return { mounts: [], own: catalogs, removed: [] };
  }
  const mounts: MountEntry[] = [];
  const own: { pattern: unknown }[] = [];
  const removed = new Set<string>();
  for (const [index, entry] of catalogs.entries()) {
    if (!isObj(entry)) continue;
    if ("namespaces" in entry) removed.add("namespaces");
    const { mount, pattern } = entry;
    if (typeof mount === "string" && mount.length > 0 && typeof pattern === "string") {
      removed.add("mount");
      mounts.push({ index, pattern, mount });
    } else {
      if ("mount" in entry) removed.add("mount");
      own.push({ pattern });
    }
  }
  return { mounts, own, removed: [...removed] };
}

/** A project's config, read as 0.3 wrote it and validated as 0.4 reads it. */
async function readConfig(root: string, file: string) {
  const raw = await rawConfig(root, file);
  if (!isObj(raw)) throw new Error(`Invalid config ${file}: it exports no object`);
  const removedKeys: string[] = REMOVED_CONFIG_KEYS.filter((key) => key in raw);
  const { mounts, own, removed } = splitMounts(raw["catalogs"]);
  removedKeys.push(...removed);
  const input: Record<string, unknown> = { ...raw, catalogs: own };
  for (const key of REMOVED_CONFIG_KEYS) delete input[key];
  const config = MODULE_CONFIG_RE.test(file)
    ? configFromModuleExport(file, input)
    : parseCliConfig(input);
  const catalogTypes = typeof raw["catalogTypes"] === "string" ? raw["catalogTypes"] : undefined;
  return { config, mounts, removedKeys, catalogTypes };
}

async function readManifest(root: string): Promise<Manifest | undefined> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
  if (!isObj(parsed)) return undefined;
  const dependencies = new Set<string>();
  for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
    const value = parsed[field];
    if (isObj(value)) for (const name of Object.keys(value)) dependencies.add(name);
  }
  const name = typeof parsed["name"] === "string" ? parsed["name"] : undefined;
  return { name, exports: parsed["exports"], dependencies };
}

/**
 * Load a project: its config (`configPath`, else the one `typedintl check` finds) read as 0.3
 * wrote it, and its `package.json`.
 *
 * @param root - Absolute project root.
 * @param configPath - Config file relative to the root.
 * @returns The project.
 * @throws When the config cannot be loaded or is invalid.
 */
export async function loadProject(root: string, configPath?: string): Promise<Project> {
  const file = configPath ?? (await findConfigFile(createDiskSourceProvider(root)));
  const read =
    file === undefined
      ? { config: parseCliConfig({}), mounts: [], removedKeys: [], catalogTypes: undefined }
      : await readConfig(root, file);
  return {
    root,
    configFile: file === undefined ? undefined : path.resolve(root, file),
    ...read,
    defaultLocale: read.config.defaultLocale,
    manifest: await readManifest(root),
  };
}

/** A namespace: its catalog module per locale, converted under its owner's config. */
export interface NamespaceModule {
  readonly owner: Project;
  /** Dotted namespace, as its owner's config names it. */
  readonly namespace: string;
  /** Locale → absolute file, as on disk before the migration. */
  readonly files: ReadonlyMap<string, string>;
  /** The default-locale module after the migration (a JSON file becomes `.ts`). */
  readonly target: string;
}

const JSON_EXT_RE = /\.json$/u;

/** The default-locale module a namespace's JSON default becomes. */
export const targetOf = (file: string): string => file.replace(JSON_EXT_RE, ".ts");

/**
 * A project's own namespaces (its `mount` entries left out), by dotted name. A namespace without a
 * default-locale file is left out (nothing types it).
 *
 * @param project - The project.
 * @returns Name → module.
 */
export async function ownNamespaces(project: Project): Promise<Map<string, NamespaceModule>> {
  const modules = await listCatalogModules({ config: project.config, root: project.root });
  const byName = new Map<string, Map<string, string>>();
  for (const module of modules) {
    let files = byName.get(module.namespace);
    if (files === undefined) {
      files = new Map();
      byName.set(module.namespace, files);
    }
    if (!files.has(module.locale)) files.set(module.locale, module.file);
  }
  const result = new Map<string, NamespaceModule>();
  for (const [namespace, files] of byName) {
    const main = files.get(project.defaultLocale);
    if (main === undefined) continue;
    result.set(namespace, { owner: project, namespace, files, target: targetOf(main) });
  }
  return result;
}

/** A file a `mount` entry lists: its absolute path, locale, and dotted name under the mount. */
export interface MountedFile {
  readonly file: string;
  readonly locale: string;
  readonly name: string;
}

/**
 * The files a project's `mount` entry lists, named under its mount. The pattern may point outside
 * the project (another workspace package): it is listed from the workspace root.
 *
 * @param project - The project whose config has the entry.
 * @param entry - The entry.
 * @param workspaceRoot - Absolute workspace root.
 * @returns The files, or `undefined` when the pattern points outside the workspace.
 */
export async function mountedFiles(
  project: Project,
  entry: MountEntry,
  workspaceRoot: string,
): Promise<MountedFile[] | undefined> {
  const absolute = path.resolve(project.root, entry.pattern);
  const relative = path.relative(workspaceRoot, absolute).replaceAll("\\", "/");
  if (relative.startsWith("../") || path.isAbsolute(relative)) return undefined;
  const pattern = compileCatalogPattern(relative);
  const sources = createDiskSourceProvider(workspaceRoot);
  const files = await sources.listFiles([pattern.glob], ["**/node_modules/**"]);
  const found: MountedFile[] = [];
  for (const file of files) {
    const match = matchCatalogEntry(file, [pattern], project.config.locales);
    if (match === undefined) continue;
    const name = match.namespace === "" ? entry.mount : `${entry.mount}.${match.namespace}`;
    found.push({ file: path.join(workspaceRoot, file), locale: match.locale, name });
  }
  return found;
}
