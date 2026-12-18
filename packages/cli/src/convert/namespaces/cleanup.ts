import { MagicString } from "magic-string";
import type { ImportDeclaration, Program } from "oxc-parser";
import { lineOf, parse } from "./ast.js";
import { importsOf, referencedNames, removeImports, resolveRelative } from "./imports.js";
import { extensionStyle, relativeSpecifier } from "./names.js";
import type { Finding } from "./source-file.js";

const SPLIT = "@typedintl/core/split";
const SPLIT_CHUNKS = "@typedintl/core/split/chunks";
const VIRTUAL_CATALOGS_RE = /^virtual:typedintl\/catalogs(?:\/|$)/u;
/** What `@typedintl/core/namespace` exports of what `@typedintl/core/split` did. */
const NAMESPACE_EXPORTS = new Set([
  "createNamespaceSet",
  "NamespaceSet",
  "hydrateNamespaces",
  "HydrateNamespacesOptions",
  "NamespaceLoadFailure",
  "NamespacePreloader",
  "StreamedNamespaces",
  "DehydratedNamespaces",
  "NamespaceChunks",
  "NamespacePreloadLink",
  "namespacePreloadLinks",
]);

/** What the second pass over a rewritten source file needs. */
export interface CleanupContext {
  /** Default-locale catalog file → the named export that became its default export. */
  readonly exportNames: ReadonlyMap<string, string>;
  /** Default-locale JSON catalog → the `.ts` module it became. */
  readonly movedJson: ReadonlyMap<string, string>;
  readonly findings: Finding[];
}

/** A file in the second pass. */
interface Pass {
  readonly edit: MagicString;
  readonly file: string;
  readonly program: Program;
  readonly context: CleanupContext;
}

/** The name a specifier imports (`X` of `{ X as Y }`). */
function importedName(specifier: ImportDeclaration["specifiers"][number]): string | undefined {
  if (specifier.type !== "ImportSpecifier") return undefined;
  const { imported } = specifier;
  return imported.type === "Identifier" ? imported.name : imported.value;
}

/** `import { checkout } from "./en/checkout"` → `import checkout from …` once it is the default. */
function namedToDefault({ edit, file, context }: Pass, declaration: ImportDeclaration): void {
  const resolved = resolveRelative(file, declaration.source.value);
  const exportName = resolved === undefined ? undefined : context.exportNames.get(resolved);
  if (exportName === undefined) return;
  const { specifiers } = declaration;
  const match = specifiers.find((specifier) => importedName(specifier) === exportName);
  if (match === undefined) return;
  const first = specifiers[0];
  const last = specifiers.at(-1);
  if (specifiers.length !== 1 || first === undefined || last === undefined) {
    context.findings.push({
      file,
      message: `imports "${exportName}" with other names from ${declaration.source.value}; "${exportName}" is its default export now`,
    });
    return;
  }
  const open = edit.original.lastIndexOf("{", first.start);
  const close = edit.original.indexOf("}", last.end);
  edit.overwrite(open, close + 1, match.local.name);
}

/** An import of a JSON catalog that became a `.ts` module, pointed at the module. */
function movedImport({ edit, file, program, context }: Pass, declaration: ImportDeclaration): void {
  const resolved = resolveRelative(file, declaration.source.value);
  const target = resolved === undefined ? undefined : context.movedJson.get(resolved);
  if (target === undefined) return;
  const style = extensionStyle(importsOf(program).map((entry) => entry.source.value));
  const specifier = relativeSpecifier(file, target, style);
  edit.overwrite(declaration.source.start, declaration.source.end, JSON.stringify(specifier));
  const attributes = declaration.attributes;
  const firstAttribute = attributes[0];
  const lastAttribute = attributes.at(-1);
  if (firstAttribute !== undefined && lastAttribute !== undefined) {
    const withAt = edit.original.lastIndexOf("with", firstAttribute.start);
    const close = edit.original.indexOf("}", lastAttribute.end);
    edit.remove(declaration.source.end, Math.max(withAt, close + 1));
  }
}

/** `@typedintl/core/split` → `@typedintl/core/namespace` when what it imports moved there. */
function renameSplit({ edit, file, context }: Pass, declaration: ImportDeclaration): void {
  const code = edit.original;
  const { findings } = context;
  const source = declaration.source.value;
  if (source === SPLIT_CHUNKS) {
    edit.overwrite(
      declaration.source.start,
      declaration.source.end,
      '"@typedintl/core/namespace/chunks"',
    );
    return;
  }
  if (VIRTUAL_CATALOGS_RE.test(source)) {
    findings.push({
      file,
      line: lineOf(code, declaration.start),
      message: `${source} is gone in 0.4 and this file still reads it`,
    });
    return;
  }
  if (source !== SPLIT) return;
  const gone = declaration.specifiers
    .map((specifier) => importedName(specifier) ?? "*")
    .filter((name) => !NAMESPACE_EXPORTS.has(name));
  if (gone.length > 0) {
    findings.push({
      file,
      line: lineOf(code, declaration.start),
      message: `${SPLIT} is gone in 0.4 and this file still reads ${gone.join(", ")} from it`,
    });
    return;
  }
  edit.overwrite(declaration.source.start, declaration.source.end, '"@typedintl/core/namespace"');
}

/**
 * The second pass over a rewritten source file: imports its rewrites left unread go, a catalog's
 * named export is imported as the default it became, a moved JSON catalog is imported as its `.ts`
 * module, and `@typedintl/core/split` imports move to `@typedintl/core/namespace`.
 *
 * @param file - The file (absolute).
 * @param before - Its source before the first pass.
 * @param after - Its source after it.
 * @param context - What the pass needs.
 * @returns The new source.
 */
export function cleanup(
  file: string,
  before: string,
  after: string,
  context: CleanupContext,
): string {
  const old = parse(file, before);
  const parsed = parse(file, after);
  if (!parsed.ok) return after;
  const read = referencedNames(parsed.program);
  const readBefore = referencedNames(old.program);
  const unused = new Set(
    importsOf(parsed.program)
      .flatMap((declaration) => declaration.specifiers.map((specifier) => specifier.local.name))
      .filter((name) => readBefore.has(name) && !read.has(name)),
  );
  const edit = new MagicString(after);
  removeImports(edit, after, parsed.program, unused);
  const pass: Pass = { edit, file, program: parsed.program, context };
  for (const declaration of importsOf(parsed.program)) {
    const { specifiers } = declaration;
    if (
      specifiers.length > 0 &&
      specifiers.every((specifier) => unused.has(specifier.local.name))
    ) {
      continue;
    }
    namedToDefault(pass, declaration);
    movedImport(pass, declaration);
    renameSplit(pass, declaration);
  }
  return edit.toString();
}
