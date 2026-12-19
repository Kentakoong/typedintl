import { MagicString } from "magic-string";
import type { ImportDeclaration, Node, Program } from "oxc-parser";
import { topLevelConsts } from "../../catalog/namespace-module.js";
import { ArgumentReader, hookAliases } from "./arguments.js";
import { lineOf, walk } from "./ast.js";
import {
  addImports,
  importedNames,
  importsOf,
  referencedNames,
  type ImportRequest,
  type NamedRequest,
} from "./imports.js";
import { setupKind } from "./mode.js";
import { bindingName, extensionStyle, type ExtensionStyle } from "./names.js";
import type { NamespaceModule, Project } from "./project.js";
import type { SpecifierResolver } from "./resolve.js";

/** Something the codemod left for a person: where, and why. */
export interface Finding {
  /** Absolute file. */
  readonly file: string;
  readonly line?: number | undefined;
  readonly message: string;
}

/** What a namespace string names. */
export type Resolution =
  | { readonly kind: "module"; readonly module: NamespaceModule; readonly remainder: string }
  | { readonly kind: "parent"; readonly children: readonly NamespaceModule[] }
  | { readonly kind: "none" };

/** What the call-site rewrites of one project share. */
export interface SourceContext {
  readonly project: Project;
  /** Every namespace the project's code may name, by dotted name. */
  readonly names: ReadonlyMap<string, NamespaceModule>;
  /** Hooks whose first argument is a namespace (`useTranslations`, `getTranslations`, …). */
  readonly hooks: ReadonlySet<string>;
  /** Whether the project moves to the namespace runtime (its setup is rewritten too). */
  readonly setup: boolean;
  /** The import specifier of a module from a file of the project. */
  readonly specifier: (from: string, module: NamespaceModule, style: ExtensionStyle) => string;
  /** Resolves the file's import specifiers (aliases and package imports included). */
  readonly resolver: SpecifierResolver;
  /** Default-locale catalog file → the named export that became its default export. */
  readonly exportNames: ReadonlyMap<string, string>;
  readonly findings: Finding[];
  /** `<file>\0<main-language file>`: uses of a namespace's words reported already. */
  readonly listed: Set<string>;
  /** The project's files that call typedintl's `defineI18n`. */
  readonly setupFiles: ReadonlySet<string>;
  /**
   * The namespaces of the workspace packages the project depends on, by their own names: a name
   * the project's config no longer mounts (a run stopped halfway) is found by its end there.
   */
  readonly dependencyNames?: readonly ReadonlyMap<string, NamespaceModule>[] | undefined;
}

/**
 * A mounted name (`kit.forms`) found by its end (`forms`) among the namespaces of the packages a
 * project depends on, when exactly one of them holds it.
 */
function resolveByEnd(
  packages: readonly ReadonlyMap<string, NamespaceModule>[],
  name: string,
): Resolution {
  const segments = name.split(".");
  for (let start = 1; start < segments.length; start++) {
    const end = segments.slice(start).join(".");
    const found = packages
      .map((names) => resolveName(names, end))
      .filter((entry) => entry.kind === "module");
    if (found.length === 1 && found[0] !== undefined) return found[0];
  }
  return { kind: "none" };
}

/**
 * The longest namespace that `name` is or is inside of, with the rest as a subtree; else the
 * namespaces below it, if any.
 *
 * @param names - Namespaces by dotted name.
 * @param name - The dotted name.
 * @returns What it names.
 */
export function resolveName(names: ReadonlyMap<string, NamespaceModule>, name: string): Resolution {
  const segments = name.split(".");
  for (let count = segments.length; count >= 1; count--) {
    const module = names.get(segments.slice(0, count).join("."));
    if (module !== undefined) {
      return { kind: "module", module, remainder: segments.slice(count).join(".") };
    }
  }
  const children = [...names]
    .filter(([candidate]) => candidate.startsWith(`${name}.`))
    .map(([, module]) => module);
  if (children.length > 0) return { kind: "parent", children };
  const whole = names.get("");
  return whole === undefined
    ? { kind: "none" }
    : { kind: "module", module: whole, remainder: name };
}

/** Whether a module's files include `file` (its default locale's, as it was or became). */
export const isModuleFile = (module: NamespaceModule, file: string): boolean =>
  file === module.target || file === module.files.get(module.owner.defaultLocale);

type ImportSpecifierNode = ImportDeclaration["specifiers"][number];

/** An import of the file that binds a namespace already. */
interface ExistingImport {
  readonly declaration: ImportDeclaration;
  readonly specifier: ImportSpecifierNode;
  /** It imports a type only (`import type x`, `import { type x }`). */
  typeOnly: boolean;
}

/** A namespace's binding in the file. */
interface Binding {
  readonly name: string;
  value: boolean;
  readonly existing: ExistingImport | undefined;
  readonly module: NamespaceModule;
}

/** One source file being rewritten: its edits, and the imports the rewrites need. */
export class SourceFile {
  readonly edit: MagicString;
  /** Reads the file's namespace arguments. */
  readonly arguments: ArgumentReader;
  /** The project's translation hooks and the names this file calls them by. */
  readonly hooks: ReadonlySet<string>;
  private readonly taken: Set<string>;
  private readonly bindings = new Map<string, Binding>();
  private readonly named = new Map<string, Map<string, boolean>>();
  private readonly style: ExtensionStyle;
  private targets: Map<ImportDeclaration, string | undefined> | undefined;

  constructor(
    readonly file: string,
    readonly code: string,
    readonly program: Program,
    readonly context: SourceContext,
  ) {
    this.edit = new MagicString(code);
    this.arguments = new ArgumentReader(program);
    this.hooks = new Set([...context.hooks, ...hookAliases(program, context.hooks)]);
    this.taken = new Set([...referencedNames(program), ...importedNames(program)]);
    this.style = extensionStyle(importsOf(program).map((entry) => entry.source.value));
  }

  /** Record a finding at `node`. */
  report(node: Node | undefined, message: string): void {
    this.context.findings.push({
      file: this.file,
      line: node === undefined ? undefined : lineOf(this.code, node.start),
      message,
    });
  }

  /** The text of `node`. */
  text(node: Node): string {
    return this.code.slice(node.start, node.end);
  }

  /** The dotted names of the namespaces the project's code may name. */
  names(): IterableIterator<string> {
    return this.context.names.keys();
  }

  /** The specifier the file imports a namespace by (`#locales/checkout`). */
  specifierOf(module: NamespaceModule): string {
    return this.context.specifier(this.file, module, this.style);
  }

  /** What a namespace string names in this project. */
  resolve(name: string): Resolution {
    const found = resolveName(this.context.names, name);
    const packages = this.context.dependencyNames;
    if (found.kind !== "none" || packages === undefined) return found;
    return resolveByEnd(packages, name);
  }

  /** The file each import declaration of the file names (`undefined`: none of the run's). */
  importTarget(declaration: ImportDeclaration): string | undefined {
    this.targets ??= new Map(
      importsOf(this.program).map((entry) => {
        const found = this.context.resolver.resolve(this.file, entry.source.value);
        return [entry, found.kind === "file" ? found.file : undefined];
      }),
    );
    return this.targets.get(declaration);
  }

  /**
   * What a name of the file is bound to: the app's i18n (`defineI18n(…)` here, or an import of a
   * file that calls it), an import of another package (`react-dom`), or not known.
   */
  originOf(name: string): "i18n" | "other" | undefined {
    for (const declaration of importsOf(this.program)) {
      if (!declaration.specifiers.some((specifier) => specifier.local.name === name)) continue;
      const target = this.importTarget(declaration);
      if (target !== undefined) return this.context.setupFiles.has(target) ? "i18n" : undefined;
      const specifier = declaration.source.value;
      const found = this.context.resolver.resolve(this.file, specifier);
      return found.kind === "external" && !specifier.startsWith("@typedintl/")
        ? "other"
        : undefined;
    }
    const init = topLevelConsts(this.program).get(name);
    if (init === undefined) return undefined;
    // `createReactI18n(defineI18n({ … }))` too.
    let defined = false;
    walk(init, (node) => {
      if (node.type === "CallExpression" && setupKind(this.program, node) !== undefined) {
        defined = true;
      }
      return !defined;
    });
    return defined ? "i18n" : undefined;
  }

  /** Whether `node` is the binding of a namespace's default import (`common` of `import common from …`). */
  isNamespaceImport(node: Node): boolean {
    if (node.type !== "Identifier") return false;
    const name = (node as { name: string }).name;
    return importsOf(this.program).some(
      (declaration) =>
        declaration.specifiers.some(
          (specifier) =>
            specifier.type === "ImportDefaultSpecifier" && specifier.local.name === name,
        ) && this.moduleOf(declaration) !== undefined,
    );
  }

  /** The namespace an import declaration of the file names, if it names one. */
  moduleOf(declaration: ImportDeclaration): NamespaceModule | undefined {
    const file = this.importTarget(declaration);
    if (file === undefined) return undefined;
    const modules = [this.context.names, ...(this.context.dependencyNames ?? [])];
    for (const names of modules) {
      for (const module of names.values()) if (isModuleFile(module, file)) return module;
    }
    return undefined;
  }

  /**
   * The binding of a namespace's import in this file: an import the file has (a default import, or
   * the named export that becomes the default), else a new default import. A type-only import read
   * as a value becomes a value import.
   *
   * @param module - The namespace.
   * @param use - Whether the binding is read as a value or only in types.
   * @returns The binding's name.
   */
  bind(module: NamespaceModule, use: "value" | "type"): string {
    let binding = this.bindings.get(module.target);
    if (binding === undefined) {
      const existing = this.existingImport(module);
      const name = existing?.specifier.local.name ?? bindingName(module.namespace, this.taken);
      this.taken.add(name);
      binding = { name, value: false, existing, module };
      this.bindings.set(module.target, binding);
    }
    if (use === "value") {
      binding.value = true;
      if (binding.existing?.typeOnly === true) this.makeValueImport(binding.existing);
    }
    return binding.name;
  }

  /** `import type x from …` → `import x from …`; `{ type x }` → `{ x }`. */
  private makeValueImport(existing: ExistingImport): void {
    const { declaration, specifier } = existing;
    existing.typeOnly = false;
    if (specifier.type === "ImportSpecifier" && specifier.importKind === "type") {
      this.edit.remove(specifier.start, specifier.imported.start);
      return;
    }
    const keyword = /^import\s+type\s+/u.exec(this.code.slice(declaration.start));
    if (keyword !== null) {
      this.edit.overwrite(declaration.start, declaration.start + keyword[0].length, "import ");
    }
  }

  /** Import `name` from the module `specifier` by name (a type, or a value). */
  need(specifier: string, name: string, type: boolean): void {
    let names = this.named.get(specifier);
    if (names === undefined) {
      names = new Map();
      this.named.set(specifier, names);
    }
    names.set(name, (names.get(name) ?? true) && type);
  }

  private existingImport(module: NamespaceModule): ExistingImport | undefined {
    const exportName = this.context.exportNames.get(module.target);
    for (const declaration of importsOf(this.program)) {
      if (this.moduleOf(declaration) !== module) continue;
      for (const specifier of declaration.specifiers) {
        const named =
          specifier.type === "ImportSpecifier" &&
          exportName !== undefined &&
          specifier.imported.type === "Identifier" &&
          specifier.imported.name === exportName;
        if (specifier.type !== "ImportDefaultSpecifier" && !named) continue;
        const typeOnly =
          declaration.importKind === "type" ||
          (specifier.type === "ImportSpecifier" && specifier.importKind === "type");
        return { declaration, specifier, typeOnly };
      }
    }
    return undefined;
  }

  /** The source with every edit and the imports they need. */
  finish(): string {
    const defaults: ImportRequest[] = [];
    for (const binding of this.bindings.values()) {
      if (binding.existing !== undefined) continue;
      const { module } = binding;
      defaults.push({
        specifier: this.specifierOf(module),
        defaultName: binding.name,
        typeOnly: !binding.value,
      });
    }
    const named: NamedRequest[] = [...this.named].map(([specifier, names]) => ({
      specifier,
      names: [...names].map(([name, type]) => ({ name, type })),
    }));
    addImports(this.edit, this.program, { defaults, named });
    return this.edit.toString();
  }

  /** Whether any edit was made. */
  get changed(): boolean {
    return this.edit.hasChanged() || this.bindings.size > 0 || this.named.size > 0;
  }
}
