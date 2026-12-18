import type { CallExpression, Node } from "oxc-parser";
import { calleeName, keyName, walk } from "./ast.js";
import type { NamespaceModule } from "./project.js";
import type { SourceFile } from "./source-file.js";

/** Methods of a translator that take a key first (`t.rich("terms", …)`). */
const TRANSLATOR_METHODS = new Set(["rich", "markup", "has", "raw", "list", "map", "match"]);

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);
const WRAPPER_TYPES = new Set([
  "AwaitExpression",
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSNonNullExpression",
]);

/** A key a translator reads: its node, and its static text (all of it, or the part before `${`). */
interface KeyRead {
  readonly node: Node;
  readonly prefix: string;
  readonly whole: boolean;
}

/** The variable a translator call is assigned to (`const t = useTranslations(…)`), if it is. */
function translatorVariable(call: CallExpression, parents: readonly Node[]) {
  let child: Node = call;
  for (let at = parents.length - 1; at >= 0; at--) {
    const parent = parents[at];
    if (parent !== undefined && WRAPPER_TYPES.has(parent.type)) {
      child = parent;
      continue;
    }
    if (
      parent?.type === "VariableDeclarator" &&
      parent.init === child &&
      parent.id.type === "Identifier"
    ) {
      const scope = parents.slice(0, at).findLast((node) => FUNCTION_TYPES.has(node.type));
      return { id: parent.id, scope: scope ?? parents[0] };
    }
    return undefined;
  }
  return undefined;
}

/** Whether `node` (an identifier) is a property name, not a reference. */
function isPropertyName(node: Node, parent: Node | undefined): boolean {
  if (parent?.type === "MemberExpression") return parent.property === node && !parent.computed;
  if (parent?.type === "Property")
    return parent.key === node && !parent.computed && !parent.shorthand;
  return false;
}

/** The key argument of a read of the translator `node`, or `undefined` when it is not a key read. */
function keyArgument(node: Node, parents: readonly Node[]): Node | undefined {
  const parent = parents.at(-1);
  if (parent?.type === "CallExpression" && parent.callee === node) return parent.arguments[0];
  const call = parents.at(-2);
  if (
    parent?.type === "MemberExpression" &&
    parent.object === node &&
    !parent.computed &&
    TRANSLATOR_METHODS.has(parent.property.name) &&
    call?.type === "CallExpression" &&
    call.callee === parent
  ) {
    return call.arguments[0];
  }
  return undefined;
}

/** The static text of a key argument. */
function keyRead(node: Node | undefined): KeyRead | undefined {
  if (node?.type === "Literal" && typeof node.value === "string") {
    return { node, prefix: node.value, whole: true };
  }
  if (node?.type === "TemplateLiteral") {
    const first = node.quasis[0]?.value.raw ?? "";
    return { node, prefix: first, whole: node.expressions.length === 0 };
  }
  return undefined;
}

/** Every key the translator bound to `id` reads in `scope`; a string saying why when it cannot tell. */
function keyReads(scope: Node, id: Node & { readonly name: string }): KeyRead[] | string {
  const reads: KeyRead[] = [];
  let problem: string | undefined;
  walk(scope, (node, parents) => {
    if (problem !== undefined) return false;
    if (node === id || node.type !== "Identifier" || node.name !== id.name) return undefined;
    // The binding itself (`{ t }` holds `t` twice), and property names.
    if (
      parents.some(
        (parent) =>
          parent.type === "VariableDeclarator" &&
          parent.id.start <= node.start &&
          node.end <= parent.id.end,
      )
    ) {
      return undefined;
    }
    if (isPropertyName(node, parents.at(-1))) return undefined;
    const read = keyRead(keyArgument(node, parents));
    if (read === undefined)
      problem = "its translator is passed on or reads a key that is not a string";
    else reads.push(read);
    return undefined;
  });
  return problem ?? reads;
}

/** `name.` for a dotted name, `""` for the root. */
const under = (name: string): string => (name === "" ? "" : `${name}.`);

/** The namespace below `name` a key read reaches, if its static text tells. */
function moduleOfKey(source: SourceFile, name: string, read: KeyRead): NamespaceModule | undefined {
  const text = read.whole ? read.prefix : read.prefix.slice(0, read.prefix.lastIndexOf(".") + 1);
  const known = `${under(name)}${text}`.replace(/\.$/u, "");
  if (known === "") return undefined;
  const found = source.resolve(known);
  if (found.kind !== "module" || !found.module.namespace.startsWith(under(name))) return undefined;
  // A key that is the namespace itself (`t("home")` over `pages`) reads no message of it.
  if (
    found.module.namespace === "" ||
    (read.whole && found.remainder === "") ||
    (!read.whole && found.module.namespace.length > known.length)
  ) {
    return undefined;
  }
  return found.module;
}

/**
 * The one module the key reads of a translator over `name` (a parent of modules, or `""`: the
 * whole catalog) reach, with each key rewritten relative to it (`t("home.title")` →
 * `t("title")`); a string saying why not when they reach several, or one it cannot tell.
 */
function moduleOfReads(
  source: SourceFile,
  scope: Node,
  id: Node & { readonly name: string },
  name: string,
): NamespaceModule | string | undefined {
  const reads = keyReads(scope, id);
  if (typeof reads === "string") return reads;
  if (reads.length === 0) return undefined;
  const modules = new Set(reads.map((read) => moduleOfKey(source, name, read)));
  const [module] = modules;
  if (modules.size !== 1 || module === undefined) {
    const reached = [...modules].map((entry) => entry?.namespace ?? "(a key it cannot tell)");
    return `its keys reach ${reached.join(", ")}`;
  }
  const strip = `${module.namespace.slice(under(name).length)}.`;
  for (const read of reads) {
    const at = read.node.start + 1;
    source.edit.remove(at, at + strip.length);
  }
  return module;
}

/**
 * For a translator of a namespace's parent (`useTranslations("pages")` where `pages.home` and
 * `pages.about` are the modules): the one module its key reads reach, with each key rewritten
 * relative to it (`t("home.title")` → `t("title")`). Several modules, keys it cannot read, or a
 * translator passed on are reported, and nothing is rewritten.
 *
 * @param source - The file.
 * @param call - The call that names the parent.
 * @param parents - The call's ancestors.
 * @param name - The parent's dotted name.
 * @returns The module, or `undefined` (reported).
 */
export function moduleByKeys(
  source: SourceFile,
  call: CallExpression,
  parents: readonly Node[],
  name: string,
): NamespaceModule | undefined {
  const where = `"${name}" holds no words itself (the namespaces are below it)`;
  const variable = translatorVariable(call, parents);
  if (variable?.scope === undefined) {
    source.report(
      call,
      `${where}, and its translator is not assigned to a variable: left as it is`,
    );
    return undefined;
  }
  const found = moduleOfReads(source, variable.scope, variable.id, name);
  if (typeof found === "object") return found;
  source.report(call, `${where}, and ${found ?? "it reads no key"}: left as it is`);
  return undefined;
}

/**
 * For a translator of a namespace with namespaces below it (`useTranslations("pages")` where
 * `pages.home` is a namespace too): the namespace below that every key it reads is in, with each
 * key rewritten relative to it; `undefined` when it reads the namespace's own words (or cannot
 * tell), nothing reported.
 *
 * @param source - The file.
 * @param call - The call that names the namespace.
 * @param parents - The call's ancestors.
 * @param name - The namespace's dotted name.
 * @returns The namespace below, if every read is in it.
 */
export function deeperByKeys(
  source: SourceFile,
  call: CallExpression,
  parents: readonly Node[],
  name: string,
): NamespaceModule | undefined {
  const prefix = `${name}.`;
  if (![...source.names()].some((entry) => entry.startsWith(prefix))) return undefined;
  const variable = translatorVariable(call, parents);
  if (variable?.scope === undefined) return undefined;
  const found = moduleOfReads(source, variable.scope, variable.id, name);
  return typeof found === "object" ? found : undefined;
}

/** A translator over the whole catalog: the variable it is read through, and how to scope it. */
interface WholeTranslator {
  readonly id: Node & { readonly name: string };
  readonly scope: (source: SourceFile, binding: string) => void;
}

const NOT_ITS_OWN = "it is not assigned to a variable of its own";

/** `const t = useTranslations()`: `useTranslations(checkout)`. */
function hookTranslator(call: CallExpression, parents: readonly Node[]): WholeTranslator | string {
  const owner = parents.at(-1);
  if (owner?.type !== "VariableDeclarator" || owner.id.type !== "Identifier") return NOT_ITS_OWN;
  return {
    id: owner.id,
    scope: (source, binding) => {
      source.edit.appendLeft(call.end - 1, binding);
    },
  };
}

/** `const { t } = i18n.forLocale(locale)` → `const t = i18n.forLocale(locale).t.scope(checkout)`. */
function destructuredTranslator(
  call: CallExpression,
  pattern: Node,
): WholeTranslator | string | undefined {
  if (pattern.type !== "ObjectPattern") return undefined;
  const property = pattern.properties.find(
    (entry) => entry.type === "Property" && keyName(entry.key) === "t",
  );
  if (property === undefined) return undefined;
  const id = property.type === "Property" ? property.value : undefined;
  if (id?.type !== "Identifier" || pattern.properties.length !== 1) return NOT_ITS_OWN;
  return {
    id,
    scope: (source, binding) => {
      source.edit.overwrite(pattern.start, pattern.end, id.name);
      source.edit.appendLeft(call.end, `.t.scope(${binding})`);
    },
  };
}

/**
 * `const t = i18n.forLocale(locale).t` → `….t.scope(checkout)`, `const { t } = i18n.forLocale(locale)`
 * → `const t = i18n.forLocale(locale).t.scope(checkout)`. Other uses of `forLocale` (its
 * formatters) are no translator.
 */
function forLocaleTranslator(
  call: CallExpression,
  parents: readonly Node[],
): WholeTranslator | string | undefined {
  const parent = parents.at(-1);
  if (parent?.type === "MemberExpression" && parent.object === call) {
    if (parent.computed || keyName(parent.property) !== "t") return undefined;
    const owner = parents.at(-2);
    // `….t("checkout.title")` reads the whole catalog; `….t.scope(…)` is scoped already.
    if (owner?.type === "CallExpression" && owner.callee === parent) return NOT_ITS_OWN;
    if (owner?.type !== "VariableDeclarator" || owner.id.type !== "Identifier") return undefined;
    return {
      id: owner.id,
      scope: (source, binding) => {
        source.edit.appendLeft(parent.end, `.scope(${binding})`);
      },
    };
  }
  return parent?.type === "VariableDeclarator"
    ? destructuredTranslator(call, parent.id)
    : undefined;
}

/**
 * A translator over the whole catalog (`const { t } = i18n.forLocale(locale)`,
 * `useTranslations()`), which a namespace app no longer has: scoped to the one module its keys
 * reach (`i18n.forLocale(locale).t.scope(checkout)`, `t("checkout.title")` → `t("title")`).
 * Keys of several modules are reported and left as they are.
 *
 * @param source - The file.
 * @param call - The `forLocale(…)` or argument-less hook call.
 * @param parents - The call's ancestors.
 */
export function scopeWholeTranslator(
  source: SourceFile,
  call: CallExpression,
  parents: readonly Node[],
): void {
  const translator =
    calleeName(call.callee) === "forLocale"
      ? forLocaleTranslator(call, parents)
      : hookTranslator(call, parents);
  const scope = parents.findLast((node) => FUNCTION_TYPES.has(node.type)) ?? parents[0];
  if (translator === undefined || scope === undefined) return;
  const found =
    typeof translator === "string" ? translator : moduleOfReads(source, scope, translator.id, "");
  if (found === undefined) return;
  if (typeof found === "string") {
    source.report(call, `a translator over the whole catalog: ${found}; scope it to one namespace`);
    return;
  }
  if (typeof translator !== "string") translator.scope(source, source.bind(found, "value"));
}
