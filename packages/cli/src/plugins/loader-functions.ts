import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseSync, Visitor } from "oxc-parser";
import { cleanModuleId } from "../precompile/transform.js";

// `typedintl({ loaderFunctions })`: the functions an app hands a module loader to. An `import()`
// with a literal path in such a call's arguments resolves once its words loaded too (the hoist
// wraps it in `loadWithWords`); a call with none (`createModuleLoader(load)`) cannot, and the
// plugin warns of it, with its file and line.

/** A function's name as a call writes it: `name`, or `a.b` for a member of plain names. */
const NAME_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/u;
const SOURCE_RE = /\.[cm]?[jt]sx?$/u;

type Program = ReturnType<typeof parseSync>["program"];

/** A call to one of the functions, and the span of its arguments (`from` = `to`: none). */
export interface LoaderCall {
  readonly name: string;
  readonly start: number;
  readonly from: number;
  readonly to: number;
}

/** A call's callee as written: `name`, or `a.b` for a member of plain names; `undefined` otherwise. */
function calleeText(node: unknown): string | undefined {
  if (typeof node !== "object" || node === null) return undefined;
  const type: unknown = Reflect.get(node, "type");
  if (type === "Identifier") {
    const name: unknown = Reflect.get(node, "name");
    return typeof name === "string" ? name : undefined;
  }
  if (type !== "MemberExpression" || Reflect.get(node, "computed") === true) return undefined;
  const object = calleeText(Reflect.get(node, "object"));
  const property = calleeText(Reflect.get(node, "property"));
  return object === undefined || property === undefined ? undefined : `${object}.${property}`;
}

/** The calls of a program to one of `names`. */
function callsIn(program: Program, names: ReadonlySet<string>): LoaderCall[] {
  const calls: LoaderCall[] = [];
  new Visitor({
    CallExpression(node) {
      const name = calleeText(node.callee);
      if (name === undefined || !names.has(name)) return;
      const first = node.arguments[0];
      const last = node.arguments.at(-1);
      calls.push({
        name,
        start: node.start,
        from: first?.start ?? node.end,
        to: last?.end ?? node.end,
      });
    },
  }).visit(program);
  return calls;
}

/** Whether a call's arguments hold one of `imports` (by start). */
const holds = (call: LoaderCall, imports: readonly { readonly start: number }[]): boolean =>
  imports.some((entry) => entry.start >= call.from && entry.start < call.to);

/** The `import()`s of a module with a literal path. */
function literalImportsOf(code: string, module: ReturnType<typeof parseSync>["module"]) {
  return module.dynamicImports.filter((entry) => {
    const quote = code[entry.moduleRequest.start];
    return quote === '"' || quote === "'";
  });
}

/**
 * The calls with no literal `import()` in the module's source, with their lines: the code the hoist
 * reads has been through other transforms (TypeScript's), whose lines may differ. `undefined` when
 * the source cannot be read or parsed (a `.vue` file's script).
 */
async function unwaitedInSource(
  id: string,
  names: ReadonlySet<string>,
): Promise<{ readonly name: string; readonly line: number }[] | undefined> {
  const file = cleanModuleId(id);
  if (!path.isAbsolute(file) || !SOURCE_RE.test(file)) return undefined;
  const code = await readFile(file, "utf8").catch(() => undefined);
  if (code === undefined) return undefined;
  const parsed = parseSync(file, code);
  if (parsed.errors.length > 0) return undefined;
  const imports = literalImportsOf(code, parsed.module);
  return callsIn(parsed.program, names)
    .filter((call) => !holds(call, imports))
    .map((call) => ({ name: call.name, line: lineOf(code, call.start) }));
}

const lineOf = (code: string, at: number): number => code.slice(0, at).split("\n").length;

/** What the check needs of a transform's context. */
interface CheckContext {
  readonly warn: (message: string) => void;
  readonly environment: { readonly config: { readonly root: string } };
}

/** The plugin's handling of `loaderFunctions`. */
export interface LoaderFunctions {
  /** The modules the transform reads: `base`, and those that call one of the functions. */
  readonly codeFilter: (base: RegExp) => RegExp;
  /**
   * The calls of a module to the functions (none without them in its code, which is then not
   * parsed), after warning (`context.warn`) of each with no literal `import()` (`imports`) in its
   * arguments, once per plugin: `<file>:<line>: ...`, the file relative to the project's root.
   */
  readonly check: (
    context: CheckContext,
    module: { readonly id: string; readonly code: string; readonly program: () => Program },
    imports: readonly { readonly start: number }[],
  ) => Promise<readonly LoaderCall[]>;
  /** Whether an `import()` (by its start) is in the arguments of one of `calls`. */
  readonly waits: (calls: readonly LoaderCall[]) => (start: number) => boolean;
}

/** The names, checked: a config written in JavaScript may pass anything. */
function namesOf(value: unknown): Set<string> {
  if (value === undefined) return new Set();
  const names: unknown[] = Array.isArray(value) ? value : [];
  const bad = Array.isArray(value)
    ? names.find((name) => typeof name !== "string" || !NAME_RE.test(name))
    : value;
  if (bad !== undefined || !Array.isArray(value)) {
    throw new TypeError(
      `typedintl: loaderFunctions must be a list of function names as calls write them, such as ["createModuleLoader", "React.lazy"]: got ${JSON.stringify(bad)}.`,
    );
  }
  return new Set(names.filter((name) => typeof name === "string"));
}

const escape = (name: string): string => name.replaceAll(/[.$]/gu, String.raw`\$&`);

/** The warning for a call with no literal `import()` in its arguments. */
const unwaitedMessage = (file: string, line: number, name: string): string =>
  `${file}:${line}: ${name}() has no import("...") in its arguments, so the module it loads does not wait for its words. Write the import() with a literal path in the call, as in ${name}(() => import("./page")).`;

/** `loaderFunctions`, checked (a `TypeError` for anything but a list of names). */
export function loaderFunctionsOf(value: unknown): LoaderFunctions {
  const names = namesOf(value);
  const called =
    names.size === 0
      ? undefined
      : new RegExp(
          `(?<![\\w$.])(?:${[...names].map((name) => escape(name)).join("|")})\\s*\\(`,
          "u",
        );
  const warned = new Set<string>();
  return {
    codeFilter: (base) =>
      called === undefined ? base : new RegExp(`${base.source}|${called.source}`, "u"),
    waits: (calls) => (start) => calls.some((call) => holds(call, [{ start }])),
    check: async (context, { id, code, program }, imports) => {
      if (called === undefined || !called.test(code)) return [];
      const calls = callsIn(program(), names);
      const unwaited = calls.filter((call) => !holds(call, imports));
      if (unwaited.length === 0) return calls;
      const found =
        (await unwaitedInSource(id, names)) ??
        unwaited.map((call) => ({ name: call.name, line: lineOf(code, call.start) }));
      const file = path.relative(context.environment.config.root, cleanModuleId(id));
      for (const { name, line } of found) {
        const message = unwaitedMessage(file, line, name);
        if (warned.has(message)) continue;
        warned.add(message);
        context.warn(message);
      }
      return calls;
    },
  };
}
