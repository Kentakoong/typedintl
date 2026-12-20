import { existsSync } from "node:fs";
import path from "node:path";
import { isObj } from "@typedintl/shared";
import { errorContractSettings, loadCliConfigFiles, type CliConfig } from "../project/config.js";
import { diskWorkspace, findWorkspacePackages } from "../project/workspace-packages.js";
import type { SourceProvider } from "../types.js";
import { projectInputs } from "./cli-extras.js";
import { moduleChain, tsconfigChain } from "./input-files.js";

/** Dependency names a `package.json` lists. */
async function dependencyNames(sources: SourceProvider): Promise<ReadonlySet<string>> {
  const names = new Set<string>();
  try {
    const manifest: unknown = JSON.parse(await sources.readFile("package.json"));
    if (!isObj(manifest)) return names;
    for (const field of [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ]) {
      const group = manifest[field];
      if (isObj(group)) for (const name of Object.keys(group)) names.add(name);
    }
  } catch {
    // No package.json: no dependencies.
  }
  return names;
}

/** The `name` of a `package.json`, if it has one. */
async function packageName(sources: SourceProvider): Promise<string | undefined> {
  try {
    const manifest: unknown = JSON.parse(await sources.readFile("package.json"));
    return isObj(manifest) && typeof manifest["name"] === "string" ? manifest["name"] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The files a project's check reads that its config does not list: what its registries import (an
 * `extends` parent), what the `customRules` module imports, and the tsconfig files key types read
 * with the ones they `extends` and `references`. Relative to the project; none for a project that
 * is not on disk.
 */
function dependencyFiles(sources: SourceProvider, config: CliConfig): string[] {
  const { root } = sources;
  if (root === undefined) return [];
  const modules = [
    ...errorContractSettings(config.errors).map((entry) => entry.registry),
    ...(config.customRules === undefined ? [] : [config.customRules]),
  ].flatMap((file) => moduleChain(path.resolve(root, file)));
  const configs = config.keyTypes ? tsconfigChain(root, config.tsconfig) : [];
  return [...modules, ...configs].map((file) => path.relative(root, file).replaceAll("\\", "/"));
}

/** Options of {@link collectInputs}. */
export interface InputsOptions {
  /** Every workspace package, relative to the workspace root. */
  readonly workspace: boolean;
  /** `--config`. */
  readonly config?: string | undefined;
  /** The provider of a package directory (relative to the workspace root). */
  readonly providerFor: (dir: string) => SourceProvider;
}

/** What a check reads: globs relative to the project (or the workspace root), and where that is. */
export interface CheckInputs {
  readonly globs: readonly string[];
  /** The project's directory relative to the workspace root (`"."` for the root, or none). */
  readonly dir: string;
}

/**
 * The globs a check reads, for a task runner's cache key (`typedintl check --print-inputs`): the
 * config files (and the configs they extend), `package.json`, the workspace root's `package.json`
 * and `pnpm-workspace.yaml`, the catalogs, the sources the check scans, then the excluded globs as
 * `!` entries. Paths are relative to the project root, or, with `workspace`, to the workspace
 * root. For one project, the same globs of each workspace package it lists as a dependency follow
 * (written `../../packages/ui/...`): their catalogs are what it checks against, and their sources
 * what decides whether a key is unused.
 *
 * @param sources - The project, or the workspace root.
 * @param options - Workspace mode, `--config`, and how to reach a package.
 * @returns The globs, positive first, and the project's place in its workspace.
 */
export async function collectInputs(
  sources: SourceProvider,
  options: InputsOptions,
): Promise<CheckInputs> {
  const include: string[] = [];
  const exclude: string[] = [];
  let dir = ".";
  const add = (found: { include: string[]; exclude: string[] }): void => {
    include.push(...found.include);
    exclude.push(...found.exclude);
  };
  if (options.workspace) {
    include.push(
      ...(await sources.listFiles(["pnpm-workspace.yaml", "pnpm-workspace.yml", "package.json"])),
    );
    for (const packageDir of await findWorkspacePackages(sources)) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one package's config at a time
      const loaded = await loadCliConfigFiles(options.providerFor(packageDir));
      const provider = options.providerFor(packageDir);
      add(
        projectInputs(
          loaded.config,
          loaded.files,
          packageDir,
          dependencyFiles(provider, loaded.config),
        ),
      );
    }
  } else {
    const loaded = await loadCliConfigFiles(sources, options.config);
    add(projectInputs(loaded.config, loaded.files, "", dependencyFiles(sources, loaded.config)));
    const view = await diskWorkspace(sources)?.();
    if (view !== undefined) {
      dir = view.dir;
      include.push(...workspaceRootFiles(sources, view.dir));
    }
    if (view !== undefined && view.projects.length > 0) {
      const wanted = await dependencyNames(sources);
      for (const project of view.projects) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- reads one manifest each
        const name = await packageName(project.sources);
        if (name === undefined || !wanted.has(name)) continue;
        // oxlint-disable-next-line eslint/no-await-in-loop -- loads one config each
        const theirs = await loadCliConfigFiles(project.sources);
        add(
          projectInputs(
            theirs.config,
            theirs.files,
            path.posix.relative(view.dir, project.dir),
            dependencyFiles(project.sources, theirs.config),
          ),
        );
      }
    }
  }
  return { globs: [...new Set([...include, ...exclude])], dir };
}

/** The workspace root's manifests that exist, relative to the project at `dir` inside it. */
function workspaceRootFiles(sources: SourceProvider, dir: string): string[] {
  const { root } = sources;
  if (root === undefined) return [];
  const up = dir === "." ? "" : path.posix.relative(dir, ".");
  const at = (file: string): string => (up === "" ? file : `${up}/${file}`);
  const files = ["pnpm-workspace.yaml", "pnpm-workspace.yml"]
    .filter((file) => existsSync(path.join(root, at(file))))
    .map((file) => at(file));
  // The project's own package.json is listed with its config; the root's is another file.
  return up === "" ? files : [...files, at("package.json")];
}

/**
 * The inputs as the entries of a `turbo.json` task's `inputs`: a file outside the project is
 * anchored at the workspace root (`$TURBO_ROOT$/`), so the array drops straight into the file.
 *
 * @param inputs - What {@link collectInputs} returned.
 * @returns The entries.
 */
export function inputsFor(inputs: CheckInputs): string[] {
  return inputs.globs.map((entry) => {
    const negated = entry.startsWith("!");
    const glob = negated ? entry.slice(1) : entry;
    const outside = glob === ".." || glob.startsWith("../");
    // Relative to the workspace root, where a glob leaves the project.
    const fromRoot = outside ? path.posix.normalize(path.posix.join(inputs.dir, glob)) : glob;
    const anchored = outside ? `$TURBO_ROOT$/${fromRoot}` : glob;
    return negated ? `!${anchored}` : anchored;
  });
}
