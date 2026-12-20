import type { ArrayExpression, CallExpression, Node, ObjectPropertyKind } from "oxc-parser";
import { translatorOrigin, type StaticName } from "./arguments.js";
import { calleeName, keyName, staticString, walk } from "./ast.js";
import { removeListItem } from "./edit.js";
import { importsOf } from "./imports.js";
import { deeperByKeys, moduleByKeys, scopeWholeTranslator } from "./keys.js";
import { setupKind } from "./mode.js";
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
 * The module a namespace string names, rewritten in place: the binding, then the subtree.
 *
 * @returns Whether it was rewritten.
 */
function rewriteNamespace(
  source: SourceFile,
  argument: StaticName,
  site: { readonly call: CallExpression; readonly parents: readonly Node[] },
  options: { readonly subtree: boolean; readonly what: string },
): boolean {
  const { name, node } = argument;
  const found = source.resolve(name);
  if (found.kind === "none") {
    source.report(site.call, `${options.what}: no catalog module holds namespace "${name}"`);
    return false;
  }
  let module: NamespaceModule | undefined;
  let remainder = "";
  if (found.kind === "parent") {
    module = moduleByKeys(source, site.call, site.parents, name);
    if (module === undefined) return false;
  } else {
    ({ module, remainder } = found);
    // Every key read in a namespace below it (`pages` read as `t("home.title")`): that one.
    if (remainder === "") module = deeperByKeys(source, site.call, site.parents, name) ?? module;
  }
  if (remainder !== "" && !options.subtree) {
    source.report(
      site.call,
      `${options.what}: "${name}" is the subtree "${remainder}" of namespace "${module.namespace}", which this call cannot take: left as it is`,
    );
    return false;
  }
  const binding = source.bind(module, "value");
  const quote = node.type === "Literal" ? node : undefined;
  const subtree =
    remainder === ""
      ? ""
      : `, ${quote === undefined ? JSON.stringify(remainder) : quoted(source, quote, remainder)}`;
  source.edit.overwrite(node.start, node.end, `${binding}${subtree}`);
  return true;
}

/** Report a hook call with more than one type argument (they name the catalog): left as it is. */
function manyTypeArguments(source: SourceFile, call: CallExpression, what: string): boolean {
  if (call.typeArguments == null || call.typeArguments.params.length <= 1) return false;
  source.report(
    call,
    `${what}: its type arguments name the catalog; a namespace's import types it: left as it is`,
  );
  return true;
}

/** A hook call with no namespace argument (the whole catalog), or an options object. */
function noNamespaceArgument(
  source: SourceFile,
  call: CallExpression,
  parents: readonly Node[],
): void {
  const [first] = call.arguments;
  if (first === undefined) {
    scopeWholeTranslator(source, call, parents);
    return;
  }
  const namespace =
    first.type === "ObjectExpression" &&
    first.properties.some(
      (property) => property.type === "Property" && keyName(property.key) === "namespace",
    );
  if (namespace)
    source.report(call, "a namespace in an options object: pass the namespace's import instead");
}

/**
 * `useTranslations("a.b")`, `getTranslations("a.b")` and the configured translation hooks.
 *
 * @returns `false` when the call's arguments are gone (nothing inside to visit).
 */
function hookCall(source: SourceFile, call: CallExpression, parents: readonly Node[]): boolean {
  const [first, second, ...rest] = call.arguments;
  if (first === undefined || first.type === "ObjectExpression") {
    noNamespaceArgument(source, call, parents);
    return true;
  }
  const argument = source.arguments.read(first, parents);
  const what = `${calleeName(call.callee) ?? ""}()`;
  if (argument.kind === "value") return true;
  if (argument.kind === "dynamic") {
    source.report(call, `${what}: its namespace is ${argument.why}: pass the namespace's import`);
    return true;
  }
  // 0.3's `useTranslations(ns, intl.loadNamespace(ns))`: the namespace suspends by itself now.
  const dropLoad = what === "useTranslations()" && rest.length === 0 && isLoadCall(second);
  if (!dropLoad && second !== undefined) {
    source.report(
      call,
      `${what}: it takes more than the namespace (${source.text(second)}), which a namespace's import does not: left as it is`,
    );
    return true;
  }
  const typeArguments = call.typeArguments;
  if (manyTypeArguments(source, call, what)) return true;
  if (!rewriteNamespace(source, argument, { call, parents }, { subtree: true, what })) return true;
  // `useTranslations<Catalog>("checkout")`: the import carries the namespace's type.
  if (typeArguments != null) source.edit.remove(typeArguments.start, typeArguments.end);
  if (!dropLoad || second === undefined) return true;
  source.edit.remove(first.end, second.end);
  return false;
}

/** `t.scope("a.b")` of the root translator (a scoped one's `scope` takes a subtree). */
function scopeCall(source: SourceFile, call: CallExpression, parents: readonly Node[]): void {
  const [first] = call.arguments;
  if (call.arguments.length !== 1 || first === undefined || call.callee.type !== "MemberExpression")
    return;
  const argument = source.arguments.read(first, parents);
  if (argument.kind !== "static") return;
  const origin = translatorOrigin(source.program, call.callee.object, call.start, source.hooks);
  if (origin === "scoped") return;
  if (origin === "unknown") {
    if (source.resolve(argument.name).kind !== "none") {
      source.report(
        call,
        `scope(): "${argument.name}" names a namespace, but the codemod cannot tell whether ${source.text(call.callee.object)} is the root translator (a scoped one takes a subtree): left as it is`,
      );
    }
    return;
  }
  rewriteNamespace(source, argument, { call, parents }, { subtree: true, what: "scope()" });
}

/** `intl.loadNamespace("a.b", locale)`: the module (a subtree loads with its module). */
function loadCall(source: SourceFile, call: CallExpression, parents: readonly Node[]): void {
  const [first] = call.arguments;
  if (first === undefined) return;
  const argument = source.arguments.read(first, parents);
  if (argument.kind === "dynamic") {
    source.report(
      call,
      `loadNamespace(): its namespace is ${argument.why}: pass the namespace's import`,
    );
    return;
  }
  if (argument.kind !== "static") return;
  const found = source.resolve(argument.name);
  if (found.kind !== "module") {
    source.report(
      call,
      found.kind === "parent"
        ? `loadNamespace(): "${argument.name}" names several namespaces; load each one`
        : `loadNamespace(): no catalog module holds namespace "${argument.name}"`,
    );
    return;
  }
  source.edit.overwrite(argument.node.start, argument.node.end, source.bind(found.module, "value"));
}

/** The modules a namespace string of a list names (a subtree loads with its module). */
function listModules(source: SourceFile, name: string): NamespaceModule[] {
  const found = source.resolve(name);
  if (found.kind === "module") return [found.module];
  return found.kind === "parent" ? [...found.children] : [];
}

/**
 * A list of namespace names (`preload(locale, ["a", "b"])`), as the modules they name. A list
 * with an entry the codemod cannot read has the others rewritten, and the entry reported.
 */
function namespaceList(source: SourceFile, list: ArrayExpression, parents: readonly Node[]): void {
  const entries = list.elements.map((element) =>
    element === null || element.type === "SpreadElement"
      ? { element, argument: { kind: "value" } as const }
      : { element, argument: source.arguments.read(element, parents) },
  );
  const named = entries.flatMap(({ argument }) => {
    if (argument.kind === "static") return [argument.name];
    return argument.kind === "dynamic" ? (argument.names ?? []) : [];
  });
  // A list of namespaces: one entry names one, or is one's import already (a second run).
  const listsNamespaces =
    named.some((name) => listModules(source, name).length > 0) ||
    list.elements.some((element) => element !== null && source.isNamespaceImport(element));
  if (!listsNamespaces) return;
  const strings = entries.flatMap(({ argument }) =>
    argument.kind === "static" ? [argument.name] : [],
  );
  if (entries.every(({ argument }) => argument.kind === "static")) {
    const unresolved = strings.filter((name) => listModules(source, name).length === 0);
    if (unresolved.length === 0) {
      const modules = new Set(strings.flatMap((name) => listModules(source, name)));
      const bindings = [...modules].map((module) => source.bind(module, "value"));
      source.edit.overwrite(list.start, list.end, `[${bindings.join(", ")}]`);
      return;
    }
  }
  for (const { element, argument } of entries) {
    if (element === null) continue;
    if (argument.kind === "dynamic") {
      source.report(
        element,
        `a namespace list entry is ${argument.why}: pass the namespace's import`,
      );
    } else if (argument.kind === "static") {
      const modules = listModules(source, argument.name);
      if (modules.length === 0) {
        source.report(
          element,
          `no catalog module holds namespace "${argument.name}": left as it is`,
        );
        continue;
      }
      const bindings = modules.map((module) => source.bind(module, "value"));
      source.edit.overwrite(argument.node.start, argument.node.end, bindings.join(", "));
    }
  }
}

/** `set.preload(locale, ["a"])`, `i18n.preload(locale, { namespaces: ["a"] })`. */
function preloadCall(source: SourceFile, call: CallExpression, parents: readonly Node[]): void {
  const list = call.arguments[1];
  if (list?.type === "ArrayExpression") {
    namespaceList(source, list, parents);
    return;
  }
  if (list !== undefined && list.type !== "ObjectExpression") return;
  let named = false;
  for (const property of list?.properties ?? []) {
    // `...options` may name them.
    if (property.type !== "Property") named = true;
    else if (keyName(property.key) === "namespaces") {
      named = true;
      if (property.value.type === "ArrayExpression") namespaceList(source, property.value, parents);
    }
  }
  if (!named) wholePreload(source, call);
}

const I18N_TEXT_RE = /i18n|intl|locale|lang/iu;

/**
 * `i18n.preload(locale)`: the whole locale with whole catalogs and 0.3's split loader, and nothing
 * under `namespaces()`. Only the app knows which namespaces it was for: reported. A `preload` of
 * something else (`react-dom`'s, a router's, an image's) is not.
 */
function wholePreload(source: SourceFile, call: CallExpression): void {
  const [locale] = call.arguments;
  if (!source.context.setup || calleeName(call.callee) !== "preload" || locale === undefined)
    return;
  let receiver: Node = call.callee;
  while (receiver.type === "MemberExpression") receiver = receiver.object;
  const from = receiver.type === "Identifier" ? source.originOf(receiver.name) : undefined;
  if (from === "other") return;
  const text = staticString(locale);
  const isLocale =
    text === undefined
      ? I18N_TEXT_RE.test(`${source.text(call.callee)} ${source.text(locale)}`)
      : (source.context.project.config.locales ?? []).includes(text);
  if (from !== "i18n" && !isLocale) return;
  source.report(
    call,
    `${source.text(call)} loaded the whole locale, and loads nothing under load: namespaces(): pass the namespaces the code after it reads, { namespaces: [<its import>] }`,
  );
}

/** `createNamespaceSet(i18n, { preload: [...] })` and other option lists of namespaces. */
function namespaceOptions(
  source: SourceFile,
  call: CallExpression,
  parents: readonly Node[],
): void {
  for (const argument of call.arguments) {
    if (argument.type === "ArrayExpression") namespaceList(source, argument, parents);
    if (argument.type !== "ObjectExpression") continue;
    for (const property of argument.properties) {
      if (property.type === "Property" && property.value.type === "ArrayExpression") {
        namespaceList(source, property.value, parents);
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
  const { errors } = source.context.project.config;
  const first = Array.isArray(errors) ? errors[0] : errors;
  const name = written ?? [first?.namespace ?? "errors"].flat()[0] ?? "errors";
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
function carriedOptions(source: SourceFile, load: Node | undefined): string[] | string {
  if (load?.type !== "CallExpression" || calleeName(load.callee) !== "splitNamespaces") return [];
  const options = load.arguments[1];
  if (options === undefined) return [];
  // Options passed by name (`splitNamespaces(map, options)`): `namespaces(options)`, as written.
  if (options.type !== "ObjectExpression") return source.text(options);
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
  // Another library's `defineI18n`, a whole catalog (a test's inline words) or 0.4 already.
  if (options?.type !== "ObjectExpression" || setupKind(source.program, call) !== "split") return;
  const { properties } = options;
  let carried: string[] | string = [];
  for (const [index, property] of properties.entries()) {
    if (property.type !== "Property" || property.computed) continue;
    const name = keyName(property.key);
    if (name === "load") carried = carriedOptions(source, property.value);
    if (name === "messages" || name === "load")
      removeListItem(source.edit, source.code, properties, index);
  }
  const load = `load: ${namespacesBinding(source)}(${runtimeArgument(carried)})`;
  // Written as the options are: one per line (at their indent) or on one line.
  const indent = /^\r?\n([ \t]*)/u.exec(source.code.slice(options.start + 1))?.[1];
  if (properties.length === 0) source.edit.overwrite(options.start, options.end, `{ ${load} }`);
  else
    source.edit.appendLeft(
      options.start + 1,
      indent === undefined ? ` ${load},` : `\n${indent}${load},`,
    );
}

/** The function a route's `head` property is (`head: ({ match }) => …`), if `call` is in one. */
function routeHead(parents: readonly Node[]): Node | undefined {
  for (let at = parents.length - 1; at > 0; at--) {
    const node = parents[at];
    const parent = parents[at - 1];
    if (node?.type !== "ArrowFunctionExpression" && node?.type !== "FunctionExpression") continue;
    if (parent?.type === "Property" && keyName(parent.key) === "head") return node;
    return undefined;
  }
  return undefined;
}

/**
 * The expression for the matched routes in a `head()` whose parameter is `param`: `context.matches`,
 * or `matches` from its destructuring, added to it when it is not there.
 */
function matchesOf(source: SourceFile, param: Node | undefined): string | undefined {
  if (param?.type === "Identifier") return `${param.name}.matches`;
  if (param?.type !== "ObjectPattern") return undefined;
  const { properties } = param;
  const has = properties.find(
    (property) => property.type === "Property" && keyName(property.key) === "matches",
  );
  if (has !== undefined) {
    return has.type === "Property" && has.value.type === "Identifier" ? has.value.name : undefined;
  }
  if (properties.some((property) => property.type === "RestElement")) return undefined;
  const last = properties.at(-1);
  if (last === undefined) source.edit.appendLeft(param.start + 1, " matches ");
  else source.edit.appendLeft(last.end, ", matches");
  return "matches";
}

/** What `namespaces()` is called with: the options passed by name, or those carried over. */
function runtimeArgument(carried: readonly string[] | string): string {
  if (typeof carried === "string") return carried;
  return carried.length === 0 ? "" : `{ ${carried.join(", ")} }`;
}

/**
 * `namespacePreloadLinks(namespaces)` in a TanStack route's `head()`: with the route ids of the
 * page (`{ routes: matches.map((entry) => entry.routeId) }`), so it hints the code chunks' words
 * too, which `routeChunks(router)` gave only where the router was at hand.
 */
function preloadLinksCall(
  source: SourceFile,
  call: CallExpression,
  parents: readonly Node[],
): void {
  if (call.arguments.length !== 1) return;
  const head = routeHead(parents);
  if (
    head === undefined ||
    (head.type !== "ArrowFunctionExpression" && head.type !== "FunctionExpression")
  ) {
    return;
  }
  const matches = matchesOf(source, head.params[0]);
  const [first] = call.arguments;
  if (matches === undefined || first === undefined) return;
  source.edit.appendLeft(first.end, `, { routes: ${matches}.map((entry) => entry.routeId) }`);
}

type CallRewrite = (source: SourceFile, call: CallExpression, parents: readonly Node[]) => void;

/** Calls whose name says what they take, rewritten in a source file. */
const CALLS: Readonly<Record<string, CallRewrite>> = {
  loadNamespace: loadCall,
  preload: preloadCall,
  isLoaded: preloadCall,
  createNamespaceSet: namespaceOptions,
  formErrors: formErrorsCall,
  namespacePreloadLinks: preloadLinksCall,
};

/** Rewrites only the setup of an app moving to the namespace runtime makes. */
const SETUP_CALLS: Readonly<Record<string, CallRewrite>> = {
  bindErrors: bindErrorsCall,
  defineI18n: defineI18nCall,
};

/** A key of the whole catalog (`checkout.title`), as the namespace and the key in it. */
function wholeCatalogKey(
  source: SourceFile,
  key: string,
): { namespace: string; rest: string } | undefined {
  const found = source.resolve(key);
  if (found.kind === "parent") return { namespace: key, rest: "" };
  if (found.kind !== "module" || found.module.namespace === "") return undefined;
  return { namespace: found.module.namespace, rest: found.remainder };
}

/**
 * `msg("checkout.title")`: a descriptor of a key of the whole catalog, which an app of namespaces
 * has no more, and `msg` has no form that names a namespace. Reported where it is.
 */
function msgCall(source: SourceFile, call: CallExpression): void {
  const key = staticString(call.arguments[0]);
  const found = key === undefined ? undefined : wholeCatalogKey(source, key);
  if (key === undefined || found === undefined) return;
  source.report(
    call,
    `msg("${key}") names a key of the whole catalog, which namespaces replace, and msg() has no namespace form: translate "${found.rest || "…"}" with a translator of the namespace "${found.namespace}" (useTranslations(<its import>)) instead`,
  );
}

/** `<T id="checkout.title" />`: `T` reads the whole catalog. Reported where it is. */
function tElement(source: SourceFile, node: Node): void {
  if (
    node.type !== "JSXOpeningElement" ||
    node.name.type !== "JSXIdentifier" ||
    node.name.name !== "T"
  ) {
    return;
  }
  for (const attribute of node.attributes) {
    if (attribute.type !== "JSXAttribute" || attribute.name.type !== "JSXIdentifier") continue;
    if (attribute.name.name !== "id") continue;
    const key = staticString(attribute.value);
    const found = key === undefined ? undefined : wholeCatalogKey(source, key);
    if (key === undefined || found === undefined) continue;
    source.report(
      node,
      `<T id="${key}"> reads the whole catalog, which namespaces replace, and <T> has no namespace form: render t("${found.rest || "…"}") of a translator of the namespace "${found.namespace}" instead`,
    );
  }
}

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
  const { setup } = source.context;
  const { hooks } = source;
  const usesSplitSet = importsOf(source.program).some(
    (declaration) => declaration.source.value === "@typedintl/core/split",
  );
  walk(source.program, (node, parents) => {
    if (usesSplitSet) namespaceSetType(source, node);
    tElement(source, node);
    if (node.type !== "CallExpression") return undefined;
    const name = calleeName(node.callee);
    if (name === undefined) return undefined;
    if (hooks.has(name)) return hookCall(source, node, parents);
    if (name === "forLocale") scopeWholeTranslator(source, node, parents);
    else if (name === "scope" && node.callee.type === "MemberExpression")
      scopeCall(source, node, parents);
    else if (name === "msg" && node.callee.type === "Identifier") msgCall(source, node);
    else if (CALLS[name] !== undefined) CALLS[name](source, node, parents);
    else if (setup && SETUP_CALLS[name] !== undefined) SETUP_CALLS[name](source, node, parents);
    return undefined;
  });
}
