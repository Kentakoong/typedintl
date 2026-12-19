import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isObj } from "@typedintl/shared";
import type { Node } from "oxc-parser";
import { keyName } from "./ast.js";
import { JsonEdit } from "./json-edit.js";

// `.d.ts` last: a declaration-only module (generated API types) is a file the import names too.
export const RESOLVE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".d.ts",
];
/** A bundler query (`./app.css?url`): not part of the file's path. */
const QUERY_RE = /\?.*$/u;
const JS_EXT_RE = /\.([cm]?)jsx?$/u;
const SCOPED_RE = /^@[^/]+\/[^/]+/u;
const BARE_RE = /^[a-z0-9][\w.-]*(?:\/|$)/iu;
const PROTOCOL_RE = /^[a-z][\w+.-]*:/iu;

/** What a module specifier names. */
export type Resolved =
  | { readonly kind: "file"; readonly file: string }
  /** A package outside the workspace, a built-in, a virtual module: no file of the run. */
  | { readonly kind: "external" }
  /** An alias the codemod cannot follow (a bundler alias, a missing path). */
  | { readonly kind: "unresolved" };

const isFile = (file: string): boolean =>
  statSync(file, { throwIfNoEntry: false })?.isFile() === true;

/** Whether a file is there: as the run plans it (`undefined`: as on disk). */
export type PlannedFile = (file: string) => boolean | undefined;

/** The file `base` (absolute, maybe without extension) names, as a bundler resolves it. */
function resolveBase(base: string, planned: PlannedFile): string | undefined {
  const candidates = [
    base,
    ...RESOLVE_EXTENSIONS.map((extension) => `${base}${extension}`),
    ...RESOLVE_EXTENSIONS.map((extension) => path.join(base, `index${extension}`)),
  ];
  if (JS_EXT_RE.test(base)) {
    candidates.push(base.replace(JS_EXT_RE, ".$1ts"), base.replace(JS_EXT_RE, ".$1tsx"));
  }
  return candidates.find((candidate) => planned(candidate) ?? isFile(candidate));
}

/** A JSON (or JSONC: comments, trailing commas) value parsed as a JavaScript literal. */
function literalValue(node: Node | null | undefined): unknown {
  if (node == null) return undefined;
  if (node.type === "Literal") return node.value;
  if (node.type === "ArrayExpression") return node.elements.map((item) => literalValue(item));
  if (node.type !== "ObjectExpression") return undefined;
  const value: Record<string, unknown> = {};
  for (const property of node.properties) {
    if (property.type !== "Property" || property.computed) continue;
    const name = keyName(property.key);
    if (name !== undefined) value[name] = literalValue(property.value);
  }
  return value;
}

/** A JSON or JSONC file's value (`undefined` when missing or not an object). */
function readJsonc(file: string): Record<string, unknown> | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  const value = literalValue(JsonEdit.of(text).root);
  return isObj(value) ? value : undefined;
}

/** `key` (with at most one `*`) matched against `spec`: what `*` stands for, or `undefined`. */
export function matchPattern(key: string, spec: string): string | undefined {
  const star = key.indexOf("*");
  if (star === -1) return key === spec ? "" : undefined;
  const lead = key.slice(0, star);
  const tail = key.slice(star + 1);
  if (!spec.startsWith(lead) || !spec.endsWith(tail)) return undefined;
  if (spec.length < lead.length + tail.length) return undefined;
  return spec.slice(lead.length, spec.length - tail.length);
}

/**
 * The best key of a pattern map for `spec`: exact first, then the `*` key with the longest lead, and
 * of two with the same lead the longer one (`./locales/*.ts` over `./locales/*`), as Node picks.
 */
export function bestKey(
  keys: readonly string[],
  spec: string,
): { key: string; star: string } | undefined {
  if (keys.includes(spec)) return { key: spec, star: "" };
  let best: { key: string; star: string } | undefined;
  for (const key of keys) {
    const star = matchPattern(key, spec);
    if (star === undefined || !key.includes("*")) continue;
    const longer = best === undefined ? 1 : key.indexOf("*") - best.key.indexOf("*");
    if (longer < 0 || (longer === 0 && key.length <= (best?.key.length ?? 0))) continue;
    best = { key, star };
  }
  return best;
}

/** Every path an `exports`/`imports` value may point at, conditions in their written order. */
export function leaves(value: unknown, star: string): string[] {
  if (typeof value === "string") return [value.replaceAll("*", star)];
  if (Array.isArray(value)) return value.flatMap((item) => leaves(item, star));
  if (isObj(value)) return Object.values(value).flatMap((item) => leaves(item, star));
  return [];
}

/** What a resolver reads of a package. */
export interface PackageInfo {
  readonly dir: string;
  readonly name: string | undefined;
  readonly exports: unknown;
  readonly imports: unknown;
  /** Its `dependencies`, `devDependencies` and `peerDependencies`. */
  readonly dependencies: ReadonlySet<string>;
}

/** `paths` of a tsconfig, with the directory its targets are relative to. */
interface Paths {
  readonly base: string;
  readonly paths: Readonly<Record<string, readonly string[]>>;
}

/**
 * Resolves module specifiers to files the way the project's tools do: relative paths, the
 * package's `imports` (`#locales/checkout`), the tsconfig's `paths` (`@/locales/en/checkout`),
 * and workspace packages by name through their `exports` (or a path in them).
 */
export class SpecifierResolver {
  private readonly manifests = new Map<string, PackageInfo | undefined>();
  private readonly tsconfigs = new Map<string, Paths | undefined>();
  private readonly byName = new Map<string, string>();
  /** Files the run creates or deletes. */
  planned: PlannedFile = () => undefined;

  /**
   * @param root - The workspace root (nothing above it is read).
   * @param packages - Workspace package directories.
   */
  constructor(
    readonly root: string,
    packages: readonly string[],
  ) {
    for (const dir of packages) {
      const info = this.packageAt(dir);
      if (info?.name !== undefined) this.byName.set(info.name, dir);
    }
  }

  /**
   * What `spec`, imported by `from`, names.
   *
   * @param from - The importing file (absolute).
   * @param spec - The specifier.
   * @returns A file, an external module, or an alias it cannot follow.
   */
  resolve(from: string, written: string): Resolved {
    const spec = written.replace(QUERY_RE, "");
    if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") {
      const file = resolveBase(path.resolve(path.dirname(from), spec), this.planned);
      return file === undefined ? { kind: "unresolved" } : { kind: "file", file };
    }
    if (spec.startsWith("#")) return this.packageImport(from, spec);
    const aliased = this.tsconfigPath(from, spec);
    if (aliased !== undefined) return aliased;
    if (PROTOCOL_RE.test(spec)) return { kind: "external" };
    const name = SCOPED_RE.exec(spec)?.[0] ?? (BARE_RE.test(spec) ? spec.split("/")[0] : undefined);
    if (name === undefined) return { kind: "unresolved" };
    const dir = this.byName.get(name);
    if (dir === undefined) return { kind: "external" };
    const subpath = spec.length === name.length ? "." : `.${spec.slice(name.length)}`;
    return this.packageExport(dir, subpath);
  }

  /** The `package.json` of `dir`, read once. */
  packageAt(dir: string): PackageInfo | undefined {
    if (this.manifests.has(dir)) return this.manifests.get(dir);
    const json = readJsonc(path.join(dir, "package.json"));
    const info =
      json === undefined
        ? undefined
        : {
            dir,
            name: typeof json["name"] === "string" ? json["name"] : undefined,
            exports: json["exports"],
            imports: json["imports"],
            dependencies: new Set(
              ["dependencies", "devDependencies", "peerDependencies"].flatMap((field) => {
                const value = json[field];
                return isObj(value) ? Object.keys(value) : [];
              }),
            ),
          };
    this.manifests.set(dir, info);
    return info;
  }

  /** Read `dir`'s package as the run leaves it (its new `imports` and `exports`). */
  update(dir: string, info: Partial<Pick<PackageInfo, "exports" | "imports">>): void {
    const known = this.packageAt(dir);
    if (known !== undefined) this.manifests.set(dir, { ...known, ...info });
  }

  /** The nearest directory at or above `dir` with a `package.json`, up to the workspace root. */
  packageDirOf(dir: string): string | undefined {
    for (let current = dir; ; current = path.dirname(current)) {
      if (this.packageAt(current) !== undefined) return current;
      if (current === this.root || path.dirname(current) === current) return undefined;
    }
  }

  private packageImport(from: string, spec: string): Resolved {
    const dir = this.packageDirOf(path.dirname(from));
    const imports = dir === undefined ? undefined : this.packageAt(dir)?.imports;
    if (dir === undefined || !isObj(imports)) return { kind: "unresolved" };
    const found = bestKey(Object.keys(imports), spec);
    if (found === undefined) return { kind: "unresolved" };
    for (const target of leaves(imports[found.key], found.star)) {
      if (!target.startsWith("./")) continue;
      const file = resolveBase(path.join(dir, target), this.planned);
      if (file !== undefined) return { kind: "file", file };
    }
    return { kind: "unresolved" };
  }

  private packageExport(dir: string, subpath: string): Resolved {
    const exports = this.packageAt(dir)?.exports;
    if (exports === undefined) {
      const file = resolveBase(path.join(dir, subpath), this.planned);
      return file === undefined ? { kind: "unresolved" } : { kind: "file", file };
    }
    const map =
      isObj(exports) && Object.keys(exports).some((key) => key.startsWith("."))
        ? exports
        : { ".": exports };
    const found = bestKey(Object.keys(map), subpath);
    if (found === undefined) return { kind: "unresolved" };
    for (const target of leaves(map[found.key], found.star)) {
      const file = resolveBase(path.join(dir, target), this.planned);
      if (file !== undefined) return { kind: "file", file };
    }
    return { kind: "unresolved" };
  }

  private tsconfigPath(from: string, spec: string): Resolved | undefined {
    const config = this.pathsOf(path.dirname(from));
    if (config === undefined) return undefined;
    const found = bestKey(Object.keys(config.paths), spec);
    if (found === undefined) return undefined;
    for (const target of config.paths[found.key] ?? []) {
      const file = resolveBase(
        path.resolve(config.base, target.replaceAll("*", found.star)),
        this.planned,
      );
      if (file !== undefined) return { kind: "file", file };
    }
    return { kind: "unresolved" };
  }

  /** The `paths` of the nearest `tsconfig.json` at or above `dir`. */
  private pathsOf(dir: string): Paths | undefined {
    if (this.tsconfigs.has(dir)) return this.tsconfigs.get(dir);
    let found: Paths | undefined;
    const file = path.join(dir, "tsconfig.json");
    if (isFile(file)) found = readPaths(file, 0);
    else if (dir !== this.root && path.dirname(dir) !== dir)
      found = this.pathsOf(path.dirname(dir));
    this.tsconfigs.set(dir, found);
    return found;
  }
}

/** A tsconfig's `paths`, following a relative `extends` (a few levels). */
function readPaths(file: string, depth: number): Paths | undefined {
  const json = readJsonc(file);
  if (json === undefined) return undefined;
  const options = isObj(json["compilerOptions"]) ? json["compilerOptions"] : {};
  const dir = path.dirname(file);
  const paths = options["paths"];
  if (isObj(paths)) {
    const base =
      typeof options["baseUrl"] === "string" ? path.resolve(dir, options["baseUrl"]) : dir;
    const clean: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(paths)) {
      if (Array.isArray(value)) clean[key] = value.filter((item) => typeof item === "string");
    }
    return { base, paths: clean };
  }
  const parent = json["extends"];
  if (typeof parent !== "string" || !parent.startsWith(".") || depth > 4) return undefined;
  const next = path.resolve(dir, parent.endsWith(".json") ? parent : `${parent}.json`);
  return readPaths(next, depth + 1);
}
