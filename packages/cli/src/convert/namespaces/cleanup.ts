import { MagicString } from "magic-string";
import type { ImportDeclaration, Program } from "oxc-parser";
import { lineOf, parse } from "./ast.js";
import { importsOf, referencedNames, removeImports } from "./imports.js";
import { extensionStyle, type ExtensionStyle } from "./names.js";
import type { NamespaceModule } from "./project.js";
import type { SpecifierResolver } from "./resolve.js";
import { isModuleFile, type Finding } from "./source-file.js";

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
  "SplitNamespacesOptions",
]);

/** What the second pass over a rewritten source file needs. */
export interface CleanupContext {
  /** Default-locale catalog file → the named export that became its default export. */
  readonly exportNames: ReadonlyMap<string, string>;
  /** JSON catalog → the `.ts` module it became. */
  readonly movedJson: ReadonlyMap<string, string>;
  readonly findings: Finding[];
  /** Every namespace of the run (an import may name another package's). */
  readonly modules: readonly NamespaceModule[];
  readonly resolver: SpecifierResolver;
  /** The specifier a file of the project imports a namespace by. */
  readonly specifier: (from: string, module: NamespaceModule, style: ExtensionStyle) => string;
}

/** A file in the second pass. */
interface Pass {
  readonly edit: MagicString;
  readonly file: string;
  readonly program: Program;
  readonly context: CleanupContext;
}

/** The file a declaration imports, as the project's tools resolve it. */
function targetOf({ file, context }: Pass, declaration: ImportDeclaration): string | undefined {
  const found = context.resolver.resolve(file, declaration.source.value);
  return found.kind === "file" ? found.file : undefined;
}

/** The name a specifier imports (`X` of `{ X as Y }`). */
function importedName(specifier: ImportDeclaration["specifiers"][number]): string | undefined {
  if (specifier.type !== "ImportSpecifier") return undefined;
  const { imported } = specifier;
  return imported.type === "Identifier" ? imported.name : imported.value;
}

/** `import { checkout } from "./en/checkout"` → `import checkout from …` once it is the default. */
function namedToDefault(pass: Pass, declaration: ImportDeclaration): void {
  const { edit, file, context } = pass;
  const resolved = targetOf(pass, declaration);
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

/**
 * A barrel's re-export of a language file's named export that became its default export:
 * `export { common } from "./common"` → `export { default as common } from "./common"`.
 */
function reexports(
  {
    edit,
    file,
    context,
  }: Pick<Pass, "edit" | "file"> & {
    readonly context: Pick<CleanupContext, "resolver" | "exportNames" | "findings">;
  },
  program: Program,
): void {
  for (const statement of program.body) {
    if (statement.type !== "ExportNamedDeclaration" && statement.type !== "ExportAllDeclaration") {
      continue;
    }
    if (statement.source == null) continue;
    const found = context.resolver.resolve(file, statement.source.value);
    const exportName = found.kind === "file" ? context.exportNames.get(found.file) : undefined;
    if (exportName === undefined) continue;
    if (statement.type === "ExportAllDeclaration") {
      context.findings.push({
        file,
        line: lineOf(edit.original, statement.start),
        message: `re-exports everything of ${statement.source.value}, whose ${exportName} is its default export now: re-export it by name`,
      });
      continue;
    }
    for (const specifier of statement.specifiers) {
      const local =
        specifier.local.type === "Identifier" ? specifier.local.name : specifier.local.value;
      if (local !== exportName) continue;
      const exported =
        specifier.exported.type === "Identifier"
          ? specifier.exported.name
          : specifier.exported.value;
      edit.overwrite(specifier.start, specifier.end, `default as ${exported}`);
    }
  }
}

/** Remove the import attributes of a declaration (`with { type: "json" }`). */
function dropAttributes(edit: MagicString, declaration: ImportDeclaration): void {
  const first = declaration.attributes[0];
  const last = declaration.attributes.at(-1);
  if (first === undefined || last === undefined) return;
  const withAt = edit.original.lastIndexOf("with", first.start);
  const close = edit.original.indexOf("}", last.end);
  edit.remove(declaration.source.end, Math.max(withAt, close + 1));
}

/**
 * An import of a namespace's default-locale module (relative, through an alias or a package
 * path, `./locales/checkout/en`, `@/locales/en/checkout`, `@acme/ui/locales/button/en`) pointed
 * at the namespace's name: `#locales/checkout`, `@acme/ui/locales/button`. An import of another
 * locale's JSON file that became a module is reported (that module is a namespace, not words).
 */
function namespaceImport(pass: Pass, declaration: ImportDeclaration): void {
  const { edit, file, program, context } = pass;
  const resolved = targetOf(pass, declaration);
  if (resolved === undefined) return;
  const module = context.modules.find((entry) => isModuleFile(entry, resolved));
  if (module === undefined) {
    if (context.movedJson.has(resolved)) {
      context.findings.push({
        file,
        line: lineOf(edit.original, declaration.start),
        message: `imports ${declaration.source.value}, a JSON catalog that became a language file: it is left in place for this import`,
      });
    }
    return;
  }
  const style = extensionStyle(importsOf(program).map((entry) => entry.source.value));
  const specifier = context.specifier(file, module, style);
  if (specifier === declaration.source.value) return;
  edit.overwrite(declaration.source.start, declaration.source.end, JSON.stringify(specifier));
  dropAttributes(edit, declaration);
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
  // The options type of `splitNamespaces(map, options)`: the one of `namespaces(options)`.
  for (const specifier of declaration.specifiers) {
    if (importedName(specifier) !== "SplitNamespacesOptions") continue;
    const type =
      specifier.type === "ImportSpecifier" && specifier.importKind === "type" ? "type " : "";
    edit.overwrite(
      specifier.start,
      specifier.end,
      `${type}NamespaceRuntimeOptions as ${specifier.local.name}`,
    );
  }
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
 * The second pass over a source file: imports its rewrites left unread go, a catalog's named
 * export is imported as the default it became, an import of a namespace's default-locale module
 * names the namespace (`#locales/checkout`), and `@typedintl/core/split` imports move to
 * `@typedintl/core/namespace`.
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
    namespaceImport(pass, declaration);
    renameSplit(pass, declaration);
  }
  reexports(pass, parsed.program);
  return edit.toString();
}

/**
 * A barrel that stays (something still imports it): its re-exports of named exports that became
 * default exports follow them.
 *
 * @param file - The barrel (absolute).
 * @param code - Its source.
 * @param context - The run's export names, resolver and findings.
 * @returns The new source.
 */
export function rewriteBarrel(
  file: string,
  code: string,
  context: Pick<CleanupContext, "resolver" | "exportNames" | "findings">,
): string {
  const { program, ok } = parse(file, code);
  if (!ok) return code;
  const edit = new MagicString(code);
  reexports({ edit, file, context }, program);
  return edit.toString();
}
