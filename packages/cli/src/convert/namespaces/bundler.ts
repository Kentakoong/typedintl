import { MagicString } from "magic-string";
import type {
  Node,
  ObjectExpression,
  ObjectMethodProperty,
  ObjectProperty,
  Statement,
} from "oxc-parser";
import { keyName, lineOf, parse, unwrap, walk } from "./ast.js";
import { removeListItem } from "./edit.js";

/** Bundler config files the codemod reads, relative to a project root. */
export const BUNDLER_CONFIGS = [
  "vite.config.ts",
  "vite.config.mts",
  "vite.config.js",
  "vite.config.mjs",
  "vitest.config.ts",
  "vitest.config.mts",
] as const;

/** Containers emptied by a removal go too, up to these. */
const CONTAINERS = new Set([
  "output",
  "rollupOptions",
  "rolldownOptions",
  "codeSplitting",
  "advancedChunks",
]);

/** What became of a bundler config. */
export interface BundlerResult {
  readonly content: string;
  /** Word groupings left in place, one line each. */
  readonly problems: readonly string[];
}

type Property = ObjectProperty | ObjectMethodProperty;

/** Whether `node` is a property of an object literal. */
const isProperty = (node: Node | undefined): node is Property =>
  node?.type === "Property" && "method" in node;

/** Whether a statement only names catalog files: `if (<test naming them>) return …;`. */
function isWordsStatement(statement: Statement, code: string, tokens: readonly string[]): boolean {
  if (statement.type !== "IfStatement" || statement.alternate != null) return false;
  const { start, end } = statement.test;
  return tokens.some((token) => code.slice(start, end).includes(token));
}

/** Whether a statement does nothing for chunking (`return;`, `return undefined;`, `return null;`). */
function isNeutral(statement: Statement): boolean {
  if (statement.type !== "ReturnStatement") return false;
  const value = statement.argument;
  return (
    value == null ||
    (value.type === "Identifier" && value.name === "undefined") ||
    (value.type === "Literal" && value.value === null)
  );
}

/** The body statements of a function-valued property, if it is one. */
function functionBody(property: Property): readonly Statement[] | undefined {
  const value = property.value;
  if (
    (value.type === "FunctionExpression" || value.type === "ArrowFunctionExpression") &&
    value.body?.type === "BlockStatement"
  ) {
    return value.body.body;
  }
  return undefined;
}

/** Whether every string a node holds names a catalog file. */
function namesOnlyWords(node: Node, code: string, tokens: readonly string[]): boolean {
  const strings: string[] = [];
  walk(node, (current) => {
    if (current.type === "Literal" && (typeof current.value === "string" || "regex" in current)) {
      strings.push(code.slice(current.start, current.end));
    }
  });
  return (
    strings.length > 0 && strings.every((text) => tokens.some((token) => text.includes(token)))
  );
}

/** What to do with a `manualChunks` property: remove it, remove some of its keys, or report it. */
function manualChunks(
  property: Property,
  code: string,
  tokens: readonly string[],
): { readonly remove: boolean; readonly keys: readonly number[]; readonly report: boolean } {
  const body = functionBody(property);
  if (body !== undefined) {
    const words = body.filter((statement) => isWordsStatement(statement, code, tokens));
    if (words.length === 0) return { remove: false, keys: [], report: false };
    const clean = body.every((statement) => words.includes(statement) || isNeutral(statement));
    return { remove: clean, keys: [], report: !clean };
  }
  const value = unwrap(property.value);
  if (value.type !== "ObjectExpression") {
    return { remove: false, keys: [], report: namesOnlyWords(property.value, code, tokens) };
  }
  const keys = value.properties.flatMap((entry, index) =>
    entry.type === "Property" && namesOnlyWords(entry.value, code, tokens) ? [index] : [],
  );
  return {
    remove: keys.length === value.properties.length && keys.length > 0,
    keys,
    report: false,
  };
}

/** Whether a chunk group (`{ name, test }`) groups catalog files. */
function isWordsGroup(element: Node | null, code: string, tokens: readonly string[]): boolean {
  if (element?.type !== "ObjectExpression") return false;
  const test = element.properties.find(
    (entry) => entry.type === "Property" && keyName(entry.key) === "test",
  );
  return test?.type === "Property" && namesOnlyWords(test.value, code, tokens);
}

/** The edits a bundler config needs, collected before they are made. */
interface Plan {
  /** Properties to remove: their object, and their index. */
  readonly remove: { readonly object: ObjectExpression; readonly index: number }[];
  /** Array elements to remove. */
  readonly elements: { readonly list: readonly Node[]; readonly index: number }[];
  readonly problems: string[];
}

/** Plan the removals for one property of the config (a `manualChunks`, a `groups`). */
function planProperty(
  plan: Plan,
  property: Property,
  object: ObjectExpression,
  context: { readonly code: string; readonly tokens: readonly string[]; readonly file: string },
): void {
  const { code, tokens } = context;
  const name = keyName(property.key);
  const index = object.properties.indexOf(property);
  if (name === "manualChunks") {
    const decision = manualChunks(property, code, tokens);
    if (decision.remove) plan.remove.push({ object, index });
    else if (decision.report) {
      plan.problems.push(
        `${context.file}:${lineOf(code, property.start)}: manualChunks groups catalog files with other code; the plugin groups words now: remove that part by hand`,
      );
    } else if (property.value.type === "ObjectExpression") {
      const target = property.value;
      for (const key of decision.keys) plan.remove.push({ object: target, index: key });
    }
    return;
  }
  if (name !== "groups" || property.value.type !== "ArrayExpression") return;
  const elements = property.value.elements;
  const words = elements.flatMap((element, at) =>
    isWordsGroup(element, code, tokens) ? [at] : [],
  );
  if (words.length === 0) return;
  if (words.length === elements.length) plan.remove.push({ object, index });
  else {
    const list = elements.filter((element) => element !== null);
    for (const at of words) plan.elements.push({ list, index: at });
  }
}

/** Objects that hold nothing once `plan` runs. */
function emptied(object: ObjectExpression, plan: Plan): boolean {
  const removed = plan.remove.filter((entry) => entry.object === object).length;
  return removed > 0 && removed === object.properties.length;
}

/**
 * Drop the grouping of catalog files from a Vite config (`manualChunks`, chunk `groups`): the
 * plugin groups the words of each locale now. A grouping mixed with other code is reported and
 * left as it is; containers it empties go with it.
 *
 * @param file - The config file, for messages.
 * @param code - Its source.
 * @param tokens - Text that names catalog files in a test (`locales`).
 * @returns The new source and what was left.
 */
export function editBundlerConfig(
  file: string,
  code: string,
  tokens: readonly string[],
): BundlerResult {
  const { program, ok } = parse(file, code);
  if (!ok || tokens.length === 0) return { content: code, problems: [] };
  const plan: Plan = { remove: [], elements: [], problems: [] };
  const objects: { object: ObjectExpression; property: Property | undefined }[] = [];
  walk(program, (node, parents) => {
    if (node.type !== "ObjectExpression") return undefined;
    const parent = parents.at(-1);
    objects.push({ object: node, property: isProperty(parent) ? parent : undefined });
    for (const property of node.properties) {
      if (isProperty(property) && !property.computed) {
        planProperty(plan, property, node, { code, tokens, file });
      }
    }
    return undefined;
  });
  // Innermost first: a container emptied by a removal inside it goes too.
  for (const { object, property } of objects.toReversed()) {
    if (property === undefined || !emptied(object, plan)) continue;
    const name = keyName(property.key);
    if (name === undefined || !CONTAINERS.has(name)) continue;
    const owner = objects.find((entry) => entry.object.properties.includes(property))?.object;
    if (owner !== undefined)
      plan.remove.push({ object: owner, index: owner.properties.indexOf(property) });
  }
  const removed = plan.remove.flatMap(({ object, index }) => object.properties[index] ?? []);
  const inside = (node: Node | undefined): boolean =>
    node !== undefined &&
    removed.some((other) => other !== node && other.start <= node.start && node.end <= other.end);
  const edit = new MagicString(code);
  for (const { object, index } of plan.remove) {
    if (!inside(object.properties[index])) removeListItem(edit, code, object.properties, index);
  }
  for (const { list, index } of plan.elements) {
    if (!inside(list[index])) removeListItem(edit, code, list, index);
  }
  return { content: edit.toString(), problems: plan.problems };
}
