import path from "node:path";
import { isObj } from "@typedintl/shared";
import { relativeSpecifier, type ExtensionStyle } from "./names.js";
import type { NamespaceModule, Project } from "./project.js";

const CONDITIONS = ["types", "import", "default", "node", "require"] as const;
const SOURCE_EXT_RE = /\.(?:[cm]?[jt]sx?|json)$/u;

/** The file an `exports` target names: a string, or the first condition that names one. */
function targetOf(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (!isObj(value)) return undefined;
  for (const condition of CONDITIONS) {
    const found = targetOf(value[condition]);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** `./x` subpath of `exports` that resolves to `file` (`./locales/forms/en.ts`), if one does. */
function matchTarget(key: string, target: string, file: string): string | undefined {
  if (!target.includes("*")) return target === file ? key : undefined;
  const [before = "", after = ""] = target.split("*");
  for (const candidate of [file, file.replace(SOURCE_EXT_RE, "")]) {
    if (!candidate.startsWith(before) || !candidate.endsWith(after)) continue;
    const middle = candidate.slice(before.length, candidate.length - after.length);
    if (middle.length > 0) return key.replace("*", middle);
  }
  return undefined;
}

/**
 * The subpath of a package's `exports` that resolves to `file`.
 *
 * @param exports - The `exports` field.
 * @param file - The file, relative to the package root (`./locales/forms/en.ts`).
 * @returns The subpath (`./locales/forms/en`), or `undefined`.
 */
export function exportSubpath(exports: unknown, file: string): string | undefined {
  if (typeof exports === "string") return exports === file ? "." : undefined;
  if (!isObj(exports)) return undefined;
  const entries = Object.entries(exports).filter(([key]) => key.startsWith("."));
  if (entries.length === 0) {
    const target = targetOf(exports);
    return target === file ? "." : undefined;
  }
  for (const [key, value] of entries) {
    const target = targetOf(value);
    if (target === undefined) continue;
    const subpath = matchTarget(key, target, file);
    if (subpath !== undefined) return subpath;
  }
  return undefined;
}

const isInside = (root: string, file: string): boolean => {
  const relative = path.relative(root, file);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
};

/**
 * How a project's files import a namespace: a relative path inside the namespace's own package,
 * else the package's name and an `exports` subpath when the project depends on it, else a
 * relative path (with a note).
 *
 * @param project - The importing project.
 * @param onRelative - Called once per package imported by a relative path from outside it.
 * @returns The specifier function.
 */
export function specifierFor(
  project: Project,
  onRelative: (owner: Project) => void,
): (from: string, module: NamespaceModule, style: ExtensionStyle) => string {
  return (from, module, style) => {
    const owner = module.owner;
    if (owner.root === project.root || isInside(owner.root, from)) {
      return relativeSpecifier(from, module.target, style);
    }
    const name = owner.manifest?.name;
    if (name !== undefined && project.manifest?.dependencies.has(name) === true) {
      const file = `./${path.relative(owner.root, module.target).replaceAll("\\", "/")}`;
      const subpath = exportSubpath(owner.manifest?.exports, file);
      if (subpath !== undefined) return subpath === "." ? name : `${name}${subpath.slice(1)}`;
    }
    onRelative(owner);
    return relativeSpecifier(from, module.target, style);
  };
}
