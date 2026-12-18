import type { ArrayExpression, CallExpression, Node, ObjectPropertyKind } from "oxc-parser";
import { calleeName, keyName, staticString, walk } from "./ast.js";
import { removeListItem } from "./edit.js";
import { moduleByKeys, scopeWholeTranslator } from "./keys.js";
import { isNamespacesCall } from "./mode.js";
import type { NamespaceModule } from "./project.js";
import type { SourceFile } from "./source-file.js";
import { formErrorsCall } from "./type-args.js";

const CORE = "@typedintl/core";

/** A string argument as written again: the same quote. */
function quoted(source: SourceFile, node: Node, text: string): string {
  const quote = source.code[node.start] === "'" ? "'" : '"';
  return `${quote}${text.replaceAll("\\", "\\\\").replaceAll(quote, `\\${quote}`)}${quote}`;
}

/** Whether `node` is a `loadNamespace(…)` call (the promise 0.3 passed to `useTranslations`). */
const isLoadCall = (node: Node | undefined): boolean =>
  node?.type === "CallExpression" && calleeName(node.callee) === "loadNamespace";

/**
 * The module a namespace argument names, rewritten in place: the binding, then the subtree.
 *
 * @returns Whether it was rewritten.
 */
function rewriteNamespace(
  source: SourceFile,
  call: CallExpression,
  parents: readonly Node[],
  options: { readonly subtree: boolean; readonly what: string },
): boolean {
  const argument = call.arguments[0];
  const name = staticString(argument);
  if (argument === undefined || name === undefined) return false;
  const found = source.resolve(name);
  if (found.kind === "none") {
    source.report(call, `${options.what}: no catalog module holds namespace "${name}"`);
    return false;
  }
  let module: NamespaceModule | undefined;
  let remainder = "";
  if (found.kind === "parent") {
    module = moduleByKeys(source, call, parents, name);
    if (module === undefined) return false;
  } else {
    ({ module, remainder } = found);
  }
  if (remainder !== "" && !options.subtree) remainder = "";
  const binding = source.bind(module, "value");
  const subtree = remainder === "" ? "" : `, ${quoted(source, argument, remainder)}`;
  source.edit.overwrite(argument.start, argument.end, `${binding}${subtree}`);
  return true;
}

/**
 * `useTranslations("a.b")`, `getTranslations("a.b")` and the configured translation hooks.
 *
 * @returns `false` when the call's arguments are gone (nothing inside to visit).
 */
function hookCall(source: SourceFile, call: CallExpression, parents: readonly Node[]): boolean {
  const [first, second, ...rest] = call.arguments;
  if (first?.type === "ObjectExpression") {
    const namespace = first.properties.find(
      (property) => property.type === "Property" && keyName(property.key) === "namespace",
    );
    if (namespace !== undefined)
      source.report(call, "a namespace in an options object: pass the namespace's import instead");
    return true;
  }
  if (first === undefined) {
    scopeWholeTranslator(source, call, parents);
    return true;
  }
  if (staticString(first) === undefined) return true;
  const name = calleeName(call.callee) ?? "";
  // 0.3's `useTranslations(ns, intl.loadNamespace(ns))`: the namespace suspends by itself now.
  const dropLoad = name === "useTranslations" && rest.length === 0 && isLoadCall(second);
  const extra = dropLoad ? 0 : call.arguments.length - 1;
  if (!rewriteNamespace(source, call, parents, { subtree: extra === 0, what: `${name}()` }))
    return true;
  if (!dropLoad || first === undefined || second === undefined) return true;
  source.edit.remove(first.end, second.end);
  return false;
}

/** `t.scope("a.b")`. */
function scopeCall(source: SourceFile, call: CallExpression, parents: readonly Node[]): void {
  if (call.arguments.length !== 1) return;
  rewriteNamespace(source, call, parents, { subtree: true, what: "scope()" });
}

/** `intl.loadNamespace("a.b", locale)`: the module (a subtree loads with its module). */
function loadCall(source: SourceFile, call: CallExpression): void {
  const argument = call.arguments[0];
  const name = staticString(argument);
  if (argument === undefined || name === undefined) return;
  const found = source.resolve(name);
  if (found.kind !== "module") {
    source.report(
      call,
      found.kind === "parent"
        ? `loadNamespace(): "${name}" names several namespaces; load each one`
        : `loadNamespace(): no catalog module holds namespace "${name}"`,
    );
    return;
  }
  source.edit.overwrite(argument.start, argument.end, source.bind(found.module, "value"));
}

/** A list of namespace names (`preload(locale, ["a", "b"])`), as the modules they name. */
function namespaceList(source: SourceFile, list: ArrayExpression): void {
  const names = list.elements.map((element) => staticString(element));
  if (names.some((name) => name === undefined)) return;
  const modules = new Set<NamespaceModule>();
  let unresolved = false;
  for (const name of names) {
    const found = source.resolve(name ?? "");
    if (found.kind === "module") modules.add(found.module);
    else if (found.kind === "parent") for (const child of found.children) modules.add(child);
    else unresolved = true;
  }
  if (modules.size === 0) return;
  if (unresolved) {
    source.report(
      list,
      "a namespace list names a namespace no catalog module holds: left as it is",
    );
    return;
  }
  const bindings = [...modules].map((module) => source.bind(module, "value"));
  source.edit.overwrite(list.start, list.end, `[${bindings.join(", ")}]`);
}

/** `set.preload(locale, ["a"])`, `i18n.preload(locale, { namespaces: ["a"] })`. */
function preloadCall(source: SourceFile, call: CallExpression): void {
  const list = call.arguments[1];
  if (list?.type === "ArrayExpression") {
    namespaceList(source, list);
    return;
  }
  if (list?.type !== "ObjectExpression") return;
  for (const property of list.properties) {
    if (
      property.type === "Property" &&
      keyName(property.key) === "namespaces" &&
      property.value.type === "ArrayExpression"
    ) {
      namespaceList(source, property.value);
    }
  }
}

/** `createNamespaceSet(i18n, { preload: [...] })` and other option lists of namespaces. */
function namespaceOptions(source: SourceFile, call: CallExpression): void {
  for (const argument of call.arguments) {
    if (argument.type === "ArrayExpression") namespaceList(source, argument);
    if (argument.type !== "ObjectExpression") continue;
    for (const property of argument.properties) {
      if (property.type === "Property" && property.value.type === "ArrayExpression") {
        namespaceList(source, property.value);
      }
    }
  }
}

/** The `namespace` property of `bindErrors` options, when they are an object that has one. */
function namespaceProperty(options: Node | undefined) {
  if (options?.type !== "ObjectExpression") return undefined;
  const found = options.properties.find(
    (entry: ObjectPropertyKind) => entry.type === "Property" && keyName(entry.key) === "namespace",
  );
  return found?.type === "Property" ? found : undefined;
}

/** `bindErrors(registry)` → `bindErrors(registry, { namespace: errors })`. */
function bindErrorsCall(source: SourceFile, call: CallExpression): void {
  const [registry, options] = call.arguments;
  if (registry === undefined) return;
  const property = namespaceProperty(options);
  const written = property === undefined ? undefined : staticString(property.value);
  // A namespace value already, or an expression the codemod does not read.
  if (property !== undefined && written === undefined) return;
  if (options !== undefined && options.type !== "ObjectExpression") {
    source.report(
      call,
      "bindErrors(): its options are not an object literal; add `namespace` by hand",
    );
    return;
  }
  const name = written ?? source.context.project.config.errors?.namespace ?? "errors";
  const module = source.context.names.get(name);
  if (module === undefined) {
    source.report(
      call,
      `bindErrors(): no catalog module holds the "${name}" namespace its messages are read from`,
    );
    return;
  }
  const binding = source.bind(module, "value");
  if (property !== undefined)
    source.edit.overwrite(property.value.start, property.value.end, binding);
  else if (options === undefined)
    source.edit.appendLeft(registry.end, `, { namespace: ${binding} }`);
  else source.edit.appendLeft(options.start + 1, ` namespace: ${binding},`);
}

const NAMESPACE_ENTRY = "@typedintl/core/namespace";
const DECLARES_NAMESPACES_RE =
  /\b(?:const|let|var|function|class)\s+namespaces\b|\bnamespaces\s*[,}]\s*=|\bas\s+namespaces\b/u;

/** The name `namespaces` from `@typedintl/core/namespace` goes by in `source`: aliased on a clash. */
function namespacesBinding(source: SourceFile): string {
  if (!DECLARES_NAMESPACES_RE.test(source.code)) {
    source.need(NAMESPACE_ENTRY, "namespaces", false);
    return "namespaces";
  }
  source.need(NAMESPACE_ENTRY, "namespaces as namespaceModules", false);
  return "namespaceModules";
}

/** Runtime options `splitNamespaces(…)` and `namespaces(…)` share: copied as written. */
const RUNTIME_OPTIONS = new Set(["preloadFallbacks", "onRenderLoad", "localeSwitch"]);
/** Options of `splitNamespaces(…)` that mean nothing to a catalog module: dropped silently. */
const REMOVED_OPTIONS = new Set(["pattern", "freeze"]);

/**
 * The options `namespaces({ … })` takes over from the removed `load: splitNamespaces(…)`, as
 * source text; reports what it cannot carry.
 */
function carriedOptions(source: SourceFile, load: Node | undefined): string[] {
  if (load?.type !== "CallExpression" || calleeName(load.callee) !== "splitNamespaces") return [];
  const options = load.arguments[1];
  if (options === undefined) return [];
  if (options.type !== "ObjectExpression") {
    source.report(
      load,
      "splitNamespaces options are not an object literal: move preloadFallbacks, onRenderLoad and localeSwitch into namespaces({ … }) by hand",
    );
    return [];
  }
  const carried: string[] = [];
  for (const property of options.properties) {
    const name =
      property.type === "Property" && !property.computed ? keyName(property.key) : undefined;
    if (name !== undefined && RUNTIME_OPTIONS.has(name))
      carried.push(source.code.slice(property.start, property.end));
    else if (name === undefined || !REMOVED_OPTIONS.has(name))
      source.report(
        property,
        `splitNamespaces option ${name === undefined ? "(not a plain property)" : `"${name}"`} has no namespaces() equivalent: it was dropped`,
      );
  }
  return carried;
}

/** `defineI18n({ messages, load, … })` → `defineI18n({ load: namespaces(), … })`. */
function defineI18nCall(source: SourceFile, call: CallExpression): void {
  const options = call.arguments[0];
  if (options?.type !== "ObjectExpression") return;
  const { properties } = options;
  const loads = properties.some(
    (property) =>
      property.type === "Property" &&
      keyName(property.key) === "load" &&
      isNamespacesCall(property.value),
  );
  if (loads) return;
  let carried: string[] = [];
  for (const [index, property] of properties.entries()) {
    if (property.type !== "Property" || property.computed) continue;
    const name = keyName(property.key);
    if (name === "load") carried = carriedOptions(source, property.value);
    if (name === "messages" || name === "load")
      removeListItem(source.edit, source.code, properties, index);
  }
  const runtime = carried.length === 0 ? "" : `{ ${carried.join(", ")} }`;
  const load = `load: ${namespacesBinding(source)}(${runtime})`;
  // Written as the options are: one per line (at their indent) or on one line.
  const indent = /^\r?\n([ \t]*)/u.exec(source.code.slice(options.start + 1))?.[1];
  if (properties.length === 0) source.edit.overwrite(options.start, options.end, `{ ${load} }`);
  else
    source.edit.appendLeft(
      options.start + 1,
      indent === undefined ? ` ${load},` : `\n${indent}${load},`,
    );
}

/** Calls whose name says what they take, rewritten in a source file. */
const CALLS: Readonly<Record<string, (source: SourceFile, call: CallExpression) => void>> = {
  loadNamespace: loadCall,
  preload: preloadCall,
  isLoaded: preloadCall,
  createNamespaceSet: namespaceOptions,
  formErrors: formErrorsCall,
};

/** Rewrites only the setup of an app moving to the namespace runtime makes. */
const SETUP_CALLS: Readonly<Record<string, (source: SourceFile, call: CallExpression) => void>> = {
  bindErrors: bindErrorsCall,
  defineI18n: defineI18nCall,
};

/** `NamespaceSet<typeof i18n>` (0.3) → `NamespaceSet<LocaleOf<typeof i18n>>`. */
function namespaceSetType(source: SourceFile, node: Node): void {
  if (node.type !== "TSTypeReference" || node.typeName.type !== "Identifier") return;
  if (node.typeName.name !== "NamespaceSet") return;
  const argument = node.typeArguments?.params[0];
  if (argument?.type !== "TSTypeQuery") return;
  source.edit.overwrite(argument.start, argument.end, `LocaleOf<${source.text(argument)}>`);
  source.need(CORE, "LocaleOf", true);
}

/**
 * Rewrite every namespace string of a source file to the import of its catalog module.
 *
 * @param source - The file.
 */
export function rewriteCalls(source: SourceFile): void {
  const { hooks, setup } = source.context;
  const usesSplitSet = source.code.includes("@typedintl/core/split");
  walk(source.program, (node, parents) => {
    if (usesSplitSet) namespaceSetType(source, node);
    if (node.type !== "CallExpression") return undefined;
    const name = calleeName(node.callee);
    if (name === undefined) return undefined;
    if (hooks.has(name)) return hookCall(source, node, parents);
    if (name === "forLocale") scopeWholeTranslator(source, node, parents);
    else if (name === "scope" && node.callee.type === "MemberExpression")
      scopeCall(source, node, parents);
    else if (CALLS[name] !== undefined) CALLS[name](source, node);
    else if (setup && SETUP_CALLS[name] !== undefined) SETUP_CALLS[name](source, node);
    return undefined;
  });
}
