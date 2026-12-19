import path from "node:path";
import type { CallExpression, Node, Program } from "oxc-parser";
import { createDiskSourceProvider } from "../../project/source-provider.js";
import { calleeName, keyName, parse, walk } from "./ast.js";
import { gitIgnored } from "./git.js";
import { importedSpecifiers } from "./imports.js";
import { inOrder, type Plan } from "./plan.js";
import type { NamespaceModule, Project } from "./project.js";

/**
 * Each project's sources ({@link sourcesOf}), every file once: as the file of the project it is in
 * (the deepest root), even when another project's `include` reaches it.
 *
 * @param projects - The run's projects.
 * @param packages - The workspace's package directories.
 * @param skip - Absolute files to leave out (catalogs).
 * @returns Each project's absolute paths.
 */
export async function ownedSources(
  projects: readonly Project[],
  packages: readonly string[],
  skip: ReadonlySet<string>,
): Promise<Map<Project, string[]>> {
  const roots = projects.map((project) => project.root);
  const ownerOf = (file: string): string | undefined =>
    roots
      .filter((root) => file.startsWith(`${root}${path.sep}`))
      .toSorted((left, right) => right.length - left.length)[0];
  const listed = new Set<string>();
  const owned = new Map<Project, string[]>();
  await inOrder(projects, async (project) => {
    const nested = packages.filter(
      (dir) => dir !== project.root && dir.startsWith(`${project.root}${path.sep}`),
    );
    const sources = (await sourcesOf(project, skip, nested)).filter((file) => {
      if ((ownerOf(file) ?? project.root) !== project.root || listed.has(file)) return false;
      listed.add(file);
      return true;
    });
    owned.set(project, sources);
  });
  return owned;
}

/** How a project moves: its setup and code (`app`), its code only (`library`), or not at all. */
export type Mode = "app" | "library" | "whole";

export type SetupKind = "split" | "whole" | "ready";

const DEFINE_I18N_RE = /\bdefineI18n\s*\(/u;
const VIRTUAL_CATALOGS_RE = /^virtual:typedintl\/catalogs(?:\/|$)/u;
const SPLIT_ENTRY = "@typedintl/core/split";

/**
 * Whether a module imports the virtual catalog module of 0.3's split setup (`"virtual"`), or that or
 * the split entry (`"any"`).
 */
export function importsSplit(file: string, code: string, which: "virtual" | "any"): boolean {
  if (!code.includes("virtual:typedintl/catalogs") && !code.includes(SPLIT_ENTRY)) return false;
  return importedSpecifiers(file, code).some(
    ({ specifier }) =>
      VIRTUAL_CATALOGS_RE.test(specifier) || (which === "any" && specifier === SPLIT_ENTRY),
  );
}

/** Whether `node` is `namespaces(…)`, the 0.4 `load` of an app whose namespaces are modules. */
export const isNamespacesCall = (node: Node): boolean =>
  node.type === "CallExpression" && calleeName(node.callee) === "namespaces";

/** Script files a project holds beside its `include` (its tests, scripts, stories). */
const SCRIPT_GLOB = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
/** Folders of dependencies and build output, never sources. */
const NOT_SOURCES = [
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/.output/**",
  "**/.next/**",
  "**/.turbo/**",
  "**/coverage/**",
  "**/*.d.ts",
];

/** The files a project's `include` lists (absolute). */
export async function includedFiles(project: Project): Promise<string[]> {
  const { include, exclude } = project.config;
  const files = await createDiskSourceProvider(project.root).listFiles(include, exclude);
  return files.map((file) => path.join(project.root, file));
}

/**
 * A project's source files: its `include`, and the script files below its root its config leaves
 * out (tests the check skips still name namespaces), without the files in `skip` (catalogs), those
 * git ignores (generated code, build output) and those of packages nested in it.
 *
 * @param project - The project.
 * @param skip - Absolute files to leave out.
 * @param nested - Package directories below the project's root (their files are their own).
 * @returns Absolute paths.
 */
export async function sourcesOf(
  project: Project,
  skip: ReadonlySet<string>,
  nested: readonly string[] = [],
): Promise<string[]> {
  const sources = createDiskSourceProvider(project.root);
  const included = await includedFiles(project);
  const others = await sources.listFiles([SCRIPT_GLOB], NOT_SOURCES);
  const inNested = (file: string): boolean =>
    nested.some((dir) => file.startsWith(`${dir}${path.sep}`));
  const files = new Set(included);
  for (const file of others) {
    const absolute = path.join(project.root, file);
    if (!inNested(absolute) && path.basename(file) !== "typedintl.config.ts") files.add(absolute);
  }
  const ignored = await gitIgnored(project.root);
  return [...files].filter((file) => !skip.has(file) && !ignored(file));
}

/** Whether `name` is bound in `program` to an import from typedintl (`@typedintl/…`). */
function fromTypedintl(program: Program, name: string): boolean {
  return program.body.some(
    (statement) =>
      statement.type === "ImportDeclaration" &&
      statement.source.value.startsWith("@typedintl/") &&
      statement.specifiers.some((specifier) => specifier.local.name === name),
  );
}

/**
 * What a `defineI18n({ … })` call is: a 0.3 split setup (`messages` or `load` a call, such as
 * `lazyMessages<…>()` or `splitNamespaces(…)`), a whole catalog (an object of words or loaders),
 * or 0.4 (`load: namespaces()`, or neither). `undefined`: not typedintl's `defineI18n`.
 *
 * @param program - The module.
 * @param call - The call.
 * @returns Its kind.
 */
export function setupKind(program: Program, call: CallExpression): SetupKind | undefined {
  if (call.callee.type !== "Identifier" || !fromTypedintl(program, call.callee.name)) {
    return undefined;
  }
  const options = call.arguments[0];
  if (options?.type !== "ObjectExpression") return undefined;
  const values: string[] = [];
  for (const property of options.properties) {
    if (property.type !== "Property") continue;
    const name = keyName(property.key);
    // `load: namespaces()` is 0.4's namespace runtime: converted already.
    if (name === "load" && isNamespacesCall(property.value)) continue;
    if (name === "messages" || name === "load") values.push(property.value.type);
  }
  if (values.length === 0) return "ready";
  return values.includes("CallExpression") ? "split" : "whole";
}

/** What each typedintl `defineI18n({ … })` of a module is. */
export function setupKinds(file: string, code: string): SetupKind[] {
  if (!DEFINE_I18N_RE.test(code)) return [];
  const { program } = parse(file, code);
  const kinds: SetupKind[] = [];
  walk(program, (node) => {
    if (node.type !== "CallExpression" || calleeName(node.callee) !== "defineI18n")
      return undefined;
    const kind = setupKind(program, node);
    if (kind !== undefined) kinds.push(kind);
    return undefined;
  });
  return kinds;
}

/**
 * How a project moves, from its setup files and its config: an app split by namespace (or
 * converted already) moves; an app with a whole catalog and whole-locale loaders stays; a
 * package without a setup (a shared library) has its code converted.
 *
 * @param project - The project.
 * @param sources - Its source files.
 * @param plan - The run's plan (reads files).
 * @param names - Its namespaces.
 * @returns The mode.
 */
export async function modeOf(
  project: Project,
  sources: readonly string[],
  plan: Plan,
  names: ReadonlyMap<string, NamespaceModule>,
): Promise<Mode> {
  if ([...names.keys()].every((name) => name === "")) return "whole";
  let split = project.removedKeys.length > 0;
  const kinds: SetupKind[] = [];
  await inOrder(sources, async (file) => {
    const code = await plan.read(file);
    if (importsSplit(file, code, "any")) split = true;
    kinds.push(...setupKinds(file, code));
  });
  if (kinds.length === 0) return "library";
  // A whole catalog written for a test beside the app's setup does not make the app whole.
  if (split || kinds.some((kind) => kind !== "whole")) return "app";
  return "whole";
}
