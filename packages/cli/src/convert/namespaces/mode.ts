import path from "node:path";
import type { Node } from "oxc-parser";
import { createDiskSourceProvider } from "../../project/source-provider.js";
import { calleeName, keyName, parse, walk } from "./ast.js";
import { inOrder, type Plan } from "./plan.js";
import type { NamespaceModule, Project } from "./project.js";

/** How a project moves: its setup and code (`app`), its code only (`library`), or not at all. */
export type Mode = "app" | "library" | "whole";

type SetupKind = "split" | "whole" | "ready";

const DEFINE_I18N_RE = /\bdefineI18n\s*\(/u;
const SPLIT_RE = /virtual:typedintl\/catalogs|@typedintl\/core\/split/u;

/** Whether `node` is `namespaces(…)`, the 0.4 `load` of an app whose namespaces are modules. */
export const isNamespacesCall = (node: Node): boolean =>
  node.type === "CallExpression" && calleeName(node.callee) === "namespaces";

/**
 * A project's source files: its `include`, without the files in `skip` (catalogs).
 *
 * @param project - The project.
 * @param skip - Absolute files to leave out.
 * @returns Absolute paths.
 */
export async function sourcesOf(project: Project, skip: ReadonlySet<string>): Promise<string[]> {
  const sources = createDiskSourceProvider(project.root);
  const files = await sources.listFiles(project.config.include, project.config.exclude);
  return files.map((file) => path.join(project.root, file)).filter((file) => !skip.has(file));
}

/** What each `defineI18n({ … })` of a module is: a 0.3 split setup, a whole catalog, or 0.4. */
function setupKinds(file: string, code: string): SetupKind[] {
  const { program } = parse(file, code);
  const kinds: SetupKind[] = [];
  walk(program, (node) => {
    if (node.type !== "CallExpression" || calleeName(node.callee) !== "defineI18n")
      return undefined;
    const options = node.arguments[0];
    if (options?.type !== "ObjectExpression") return undefined;
    const values: string[] = [];
    for (const property of options.properties) {
      if (property.type !== "Property") continue;
      const name = keyName(property.key);
      // `load: namespaces()` is 0.4's namespace runtime: converted already.
      if (name === "load" && isNamespacesCall(property.value)) continue;
      if (name === "messages" || name === "load") values.push(property.value.type);
    }
    // `lazyMessages<…>()`, `glob(…)`, `splitNamespaces(…)`: split. An object of loaders: whole.
    if (values.length === 0) kinds.push("ready");
    else kinds.push(values.includes("CallExpression") ? "split" : "whole");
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
    if (SPLIT_RE.test(code)) split = true;
    if (DEFINE_I18N_RE.test(code)) kinds.push(...setupKinds(file, code));
  });
  if (kinds.length === 0) return "library";
  if (split || kinds.includes("split") || kinds.every((kind) => kind === "ready")) return "app";
  return "whole";
}
