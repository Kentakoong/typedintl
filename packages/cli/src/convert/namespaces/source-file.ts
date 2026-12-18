import { MagicString } from "magic-string";
import type { Node, Program } from "oxc-parser";
import { lineOf } from "./ast.js";
import {
  addImports,
  importedNames,
  importsOf,
  referencedNames,
  resolveRelative,
  type ImportRequest,
  type NamedRequest,
} from "./imports.js";
import { bindingName, extensionStyle, type ExtensionStyle } from "./names.js";
import type { NamespaceModule, Project } from "./project.js";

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
  /** Default-locale catalog file → the named export that became its default export. */
  readonly exportNames: ReadonlyMap<string, string>;
  readonly findings: Finding[];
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

/** One source file being rewritten: its edits, and the imports the rewrites need. */
export class SourceFile {
  readonly edit: MagicString;
  private readonly taken: Set<string>;
  private readonly bindings = new Map<
    string,
    { name: string; value: boolean; existing: boolean }
  >();
  private readonly named = new Map<string, Map<string, boolean>>();
  private readonly style: ExtensionStyle;

  constructor(
    readonly file: string,
    readonly code: string,
    readonly program: Program,
    readonly context: SourceContext,
  ) {
    this.edit = new MagicString(code);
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

  /** What a namespace string names in this project. */
  resolve(name: string): Resolution {
    return resolveName(this.context.names, name);
  }

  /**
   * The binding of a namespace's import in this file: an import the file has (a default import, or
   * the named export that becomes the default), else a new default import.
   *
   * @param module - The namespace.
   * @param use - Whether the binding is read as a value or only in types.
   * @returns The binding's name.
   */
  bind(module: NamespaceModule, use: "value" | "type"): string {
    let binding = this.bindings.get(module.target);
    if (binding === undefined) {
      const existing = this.existingBinding(module);
      const name = existing ?? bindingName(module.namespace, this.taken);
      this.taken.add(name);
      binding = { name, value: false, existing: existing !== undefined };
      this.bindings.set(module.target, binding);
    }
    if (use === "value") binding.value = true;
    return binding.name;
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

  private existingBinding(module: NamespaceModule): string | undefined {
    const exportName = this.context.exportNames.get(module.target);
    for (const declaration of importsOf(this.program)) {
      const source = declaration.source.value;
      const resolved = resolveRelative(this.file, source);
      const same =
        resolved === module.target ||
        resolved === module.files.get(module.owner.defaultLocale) ||
        source === this.context.specifier(this.file, module, this.style);
      if (!same) continue;
      for (const specifier of declaration.specifiers) {
        if (specifier.type === "ImportDefaultSpecifier") return specifier.local.name;
        if (
          specifier.type === "ImportSpecifier" &&
          exportName !== undefined &&
          specifier.imported.type === "Identifier" &&
          specifier.imported.name === exportName
        ) {
          return specifier.local.name;
        }
      }
    }
    return undefined;
  }

  /** The source with every edit and the imports they need. */
  finish(): string {
    const defaults: ImportRequest[] = [];
    for (const [target, binding] of this.bindings) {
      if (binding.existing) continue;
      const module = [...this.context.names.values()].find((entry) => entry.target === target);
      if (module === undefined) continue;
      defaults.push({
        specifier: this.context.specifier(this.file, module, this.style),
        defaultName: binding.name,
        typeOnly: !binding.value,
      });
    }
    const named: NamedRequest[] = [...this.named].map(([specifier, names]) => ({
      specifier,
      names: [...names].map(([name, type]) => ({ name, type })),
    }));
    addImports(this.edit, this.program, defaults, named);
    return this.edit.toString();
  }

  /** Whether any edit was made. */
  get changed(): boolean {
    return this.edit.hasChanged() || this.bindings.size > 0 || this.named.size > 0;
  }
}
