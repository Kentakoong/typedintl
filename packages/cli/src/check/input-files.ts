import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { isObj } from "@typedintl/shared";
import { parseSync, Visitor } from "oxc-parser";
import { configFileOf } from "./key-types.js";

/** The files a check reads besides the ones its config names (for `--print-inputs`). */

const TRAILING_COMMA_RE = /,(?=\s*[\]}])/gu;
/** A JSON string, or a comment: strings are matched first, so `//` and `/*` inside one stay. */
const STRING_OR_COMMENT_RE = /"(?:[^"\\]|\\.)*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu;

const MODULE_RE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
/** The extensions a module specifier may stand for, as TypeScript and Node read them. */
const SUFFIXES = [".ts", ".mts", ".cts", ".tsx", ".js", ".mjs", ".cjs", ".jsx", ".json"];
const JS_TO_TS: Readonly<Record<string, readonly string[]>> = {
  ".js": [".ts", ".tsx"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
  ".jsx": [".tsx"],
};

/** A JSON file with comments and trailing commas (a tsconfig), or `undefined` when unreadable. */
function readJsonc(file: string): unknown {
  try {
    const text = readFileSync(file, "utf8")
      .replaceAll(STRING_OR_COMMENT_RE, (match) => (match.startsWith('"') ? match : ""))
      .replaceAll(TRAILING_COMMA_RE, "");
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The file a tsconfig `extends` names, from the config at `from`; `undefined` when none exists. */
function resolveExtends(from: string, spec: string): string | undefined {
  const dir = path.dirname(from);
  const candidates = spec.startsWith(".") || path.isAbsolute(spec) ? [path.resolve(dir, spec)] : [];
  for (const base of candidates) {
    for (const file of [base, `${base}.json`, path.join(base, "tsconfig.json")]) {
      if (existsSync(file) && file.endsWith(".json")) return file;
    }
  }
  if (candidates.length > 0) return undefined;
  const require = createRequire(from);
  for (const request of [spec, `${spec}.json`, `${spec}/tsconfig.json`]) {
    try {
      return require.resolve(request);
    } catch {
      // Try the next form.
    }
  }
  return undefined;
}

/**
 * The tsconfig files a project reads: the one it names (else the nearest above it), what each
 * `extends`, and what each `references`, to the end of the chain.
 *
 * @param root - The project's directory.
 * @param tsconfig - The config's `tsconfig`, if set (a file or a directory).
 * @returns Absolute paths of the files that exist.
 */
export function tsconfigChain(root: string, tsconfig: string | undefined): string[] {
  const first = configFileOf(root, tsconfig);
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file) || !existsSync(file)) return;
    seen.add(file);
    const json = readJsonc(file);
    if (!isObj(json)) return;
    const parents = json["extends"];
    for (const spec of Array.isArray(parents) ? parents : [parents]) {
      const found = typeof spec === "string" ? resolveExtends(file, spec) : undefined;
      if (found !== undefined) visit(found);
    }
    const references = json["references"];
    if (!Array.isArray(references)) return;
    for (const reference of references) {
      const target = isObj(reference) ? reference["path"] : undefined;
      if (typeof target !== "string") continue;
      const full = path.resolve(path.dirname(file), target);
      visit(full.endsWith(".json") ? full : path.join(full, "tsconfig.json"));
    }
  };
  if (first !== undefined) visit(first);
  return [...seen];
}

/** The relative specifiers a module imports, re-exports, or `import()`s by a string. */
function relativeImports(file: string): string[] {
  let code: string;
  try {
    code = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const found: string[] = [];
  const take = (source: unknown): void => {
    const value = isObj(source) ? source["value"] : undefined;
    if (typeof value === "string" && value.startsWith(".")) found.push(value);
  };
  try {
    const { program } = parseSync(file, code);
    new Visitor({
      ImportDeclaration(node) {
        take(node.source);
      },
      ExportAllDeclaration(node) {
        take(node.source);
      },
      ExportNamedDeclaration(node) {
        take(node.source);
      },
      ImportExpression(node) {
        take(node.source);
      },
    }).visit(program);
  } catch {
    return [];
  }
  return found;
}

/** The file a relative import of the module at `from` stands for, if it exists. */
function resolveImport(from: string, spec: string): string | undefined {
  const base = path.resolve(path.dirname(from), spec);
  const ext = path.extname(base);
  const swapped = (JS_TO_TS[ext] ?? []).map((suffix) => base.slice(0, -ext.length) + suffix);
  const candidates = [
    base,
    ...swapped,
    ...SUFFIXES.map((suffix) => base + suffix),
    ...SUFFIXES.map((suffix) => path.join(base, `index${suffix}`)),
  ];
  return candidates.find((file) => existsSync(file) && path.extname(file) !== "");
}

/**
 * A module and the files it imports by a relative path, to the end of the chain (a registry that
 * `extends` another, a custom-rules module's helpers).
 *
 * @param file - The module, absolute.
 * @returns Absolute paths of the files that exist, `file` first when it does.
 */
export function moduleChain(file: string): string[] {
  const seen = new Set<string>();
  const visit = (current: string): void => {
    if (seen.has(current) || !existsSync(current)) return;
    seen.add(current);
    if (!MODULE_RE.test(current)) return;
    for (const spec of relativeImports(current)) {
      const next = resolveImport(current, spec);
      if (next !== undefined) visit(next);
    }
  };
  visit(file);
  return [...seen];
}
