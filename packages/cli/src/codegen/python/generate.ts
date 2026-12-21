import type { JsonValue } from "@typedintl/core/errors";
import {
  NameAllocator,
  commentText,
  contractHeader,
  isServerCode,
  pyClassName,
  pySnakeName,
  quoteString,
  type CodeModel,
  type ExtensionModel,
  type ParamModel,
  type RegistryModel,
} from "../model.js";
// The static runtime is a real Python module, inlined as text at build time (see runtime.py).
import RUNTIME_SOURCE from "./runtime.py";

/** Options for {@link renderPython}. */
export interface PythonOptions {
  /** Registry path, for the header comment. */
  readonly source: string;
  /**
   * `none`: the contract data only (constants, `Code` and enum literals, params `TypedDict`s,
   * `REGISTRY` and its `Meta` / `ParamSpec` types), without `Problem`, `problem_response` and
   * the per-code constructors. @default "full"
   */
  readonly runtime?: "full" | "none" | undefined;
}

const PY_KEYWORDS: ReadonlySet<string> = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
]);

/** Soft keywords (`match`, `case`, `type`, `_`, `lazy`): legal, but never module-level names. */
const PY_SOFT_KEYWORDS = ["_", "case", "lazy", "match", "type"];

/**
 * `dir(builtins)` (Python 3.11 to 3.15): never module-level names (an enum `exception` must not
 * become `Exception`, `value_error` must not become `ValueError`) nor class-scope field names.
 */
const PY_BUILTINS = [
  "ArithmeticError",
  "AssertionError",
  "AttributeError",
  "BaseException",
  "BaseExceptionGroup",
  "BlockingIOError",
  "BrokenPipeError",
  "BufferError",
  "BytesWarning",
  "ChildProcessError",
  "ConnectionAbortedError",
  "ConnectionError",
  "ConnectionRefusedError",
  "ConnectionResetError",
  "DeprecationWarning",
  "EOFError",
  "Ellipsis",
  "EncodingWarning",
  "EnvironmentError",
  "Exception",
  "ExceptionGroup",
  "False",
  "FileExistsError",
  "FileNotFoundError",
  "FloatingPointError",
  "FutureWarning",
  "GeneratorExit",
  "IOError",
  "ImportCycleError",
  "ImportError",
  "ImportWarning",
  "IndentationError",
  "IndexError",
  "InterruptedError",
  "IsADirectoryError",
  "KeyError",
  "KeyboardInterrupt",
  "LookupError",
  "MemoryError",
  "ModuleNotFoundError",
  "NameError",
  "None",
  "NotADirectoryError",
  "NotImplemented",
  "NotImplementedError",
  "OSError",
  "OverflowError",
  "PendingDeprecationWarning",
  "PermissionError",
  "ProcessLookupError",
  "PythonFinalizationError",
  "RecursionError",
  "ReferenceError",
  "ResourceWarning",
  "RuntimeError",
  "RuntimeWarning",
  "StopAsyncIteration",
  "StopIteration",
  "SyntaxError",
  "SyntaxWarning",
  "SystemError",
  "SystemExit",
  "TabError",
  "TimeoutError",
  "True",
  "TypeError",
  "UnboundLocalError",
  "UnicodeDecodeError",
  "UnicodeEncodeError",
  "UnicodeError",
  "UnicodeTranslateError",
  "UnicodeWarning",
  "UserWarning",
  "ValueError",
  "Warning",
  "ZeroDivisionError",
  "_IncompleteInputError",
  "__build_class__",
  "__debug__",
  "__doc__",
  "__import__",
  "__lazy_import__",
  "__loader__",
  "__name__",
  "__package__",
  "__spec__",
  "abs",
  "aiter",
  "all",
  "anext",
  "any",
  "ascii",
  "bin",
  "bool",
  "breakpoint",
  "bytearray",
  "bytes",
  "callable",
  "chr",
  "classmethod",
  "compile",
  "complex",
  "copyright",
  "credits",
  "delattr",
  "dict",
  "dir",
  "divmod",
  "enumerate",
  "eval",
  "exec",
  "exit",
  "filter",
  "float",
  "format",
  "frozendict",
  "frozenset",
  "getattr",
  "globals",
  "hasattr",
  "hash",
  "help",
  "hex",
  "id",
  "input",
  "int",
  "isinstance",
  "issubclass",
  "iter",
  "len",
  "license",
  "list",
  "locals",
  "map",
  "max",
  "memoryview",
  "min",
  "next",
  "object",
  "oct",
  "open",
  "ord",
  "pow",
  "print",
  "property",
  "quit",
  "range",
  "repr",
  "reversed",
  "round",
  "sentinel",
  "set",
  "setattr",
  "slice",
  "sorted",
  "staticmethod",
  "str",
  "sum",
  "super",
  "tuple",
  "type",
  "vars",
  "zip",
];

/** Imported and header names: never handed to registry names. */
const PY_MODULE_NAMES = [
  "CONTRACT_NAME",
  "CONTRACT_VERSION",
  "CONTRACT_HEADER",
  "Callable",
  "ENUMS",
  "Code",
  "Deprecation",
  "FieldError",
  "Final",
  "Literal",
  "Mapping",
  "Meta",
  "Money",
  "MoneyWire",
  "NotRequired",
  "Problem",
  "REGISTRY",
  "Sequence",
  "TYPE_BASE",
  "TypeVar",
  "TypedDict",
  "UTC",
  "annotations",
  "contextlib",
  "dataclasses",
  "date",
  "datetime",
  "math",
  "problem_response",
  "quote",
  "re",
  "secrets",
  "timedelta",
  "to_problem_document",
];

const RUNTIME_NAME_RE = /^(?:class |def )?([A-Za-z_]\w*)(?=[(:]| =)/gmu;

/**
 * The data types copied into every generated module (`Deprecation`, `ParamSpec`, `Meta`,
 * `MoneyWire`), then the runtime unless `--runtime none`: the lines of `runtime.py` between its
 * `typedintl:types` and `typedintl:runtime` markers (the imports and stand-ins around them keep
 * the file valid alone).
 */
// Normalized to LF: a Windows checkout may give the file CRLF line endings.
const PY_TYPES = runtimeRegion(RUNTIME_SOURCE.replaceAll("\r\n", "\n"), "types");
const PY_RUNTIME = runtimeRegion(RUNTIME_SOURCE.replaceAll("\r\n", "\n"), "runtime");

function runtimeRegion(source: string, region: string): string {
  const start = source.indexOf(`# typedintl:${region}:start\n`);
  const end = source.indexOf(`# typedintl:${region}:end\n`);
  if (start === -1 || end < start)
    throw new Error(`[typedintl] runtime.py is missing its ${region} markers`);
  return source.slice(start + `# typedintl:${region}:start\n`.length, end);
}

/** Every top-level identifier the types and the runtime define (classes, functions, constants). */
const PY_RUNTIME_NAMES = [...`${PY_TYPES}${PY_RUNTIME}`.matchAll(RUNTIME_NAME_RE)].map(
  (match) => match[1] ?? "",
);

/** Names no registry-derived class, alias, function or class-scope field may take. */
const PY_RESERVED: ReadonlySet<string> = new Set([
  ...PY_KEYWORDS,
  ...PY_SOFT_KEYWORDS,
  ...PY_BUILTINS,
  ...PY_MODULE_NAMES,
  ...PY_RUNTIME_NAMES,
  // Emitted before the runtime, which reads it.
  "_ENUM_VALUES",
]);

/** Wire (TypedDict) type, keyword-argument type and checking encoder of each scalar param type. */
const SCALARS: Readonly<Record<string, { wire: string; arg: string; encode: string }>> = {
  integer: { wire: "int", arg: "int", encode: "_encode_integer" },
  number: { wire: "float", arg: "float", encode: "_encode_number" },
  string: { wire: "str", arg: "str", encode: "_encode_string" },
  boolean: { wire: "bool", arg: "bool", encode: "_encode_boolean" },
  datetime: { wire: "str", arg: "datetime", encode: "_encode_datetime" },
  date: { wire: "str", arg: "date", encode: "_encode_date" },
  duration_seconds: { wire: "int", arg: "timedelta | int", encode: "_encode_duration" },
  money: { wire: "MoneyWire", arg: "Money", encode: "_encode_money" },
  bytes: { wire: "int", arg: "int", encode: "_encode_bytes" },
  currency: { wire: "str", arg: "str", encode: "_encode_currency" },
};

const INDENT = "    ";
const MAX_LINE = 99;
const SIGNATURE_RESERVED = ["params", "field"];

/** Identifiers of one code. */
interface CodeNames {
  readonly params: string;
  readonly constructor: string;
  readonly field: string;
}

/** A param with its Python argument (or dataclass field) name. */
interface NamedParam {
  readonly param: ParamModel;
  readonly arg: string;
}

/** Key of a top-level param, locating the item classes of list-of-object params. */
const itemKey = (code: CodeModel, param: ParamModel): string => `${code.code}\u0000${param.name}`;

const IDENTIFIER_RE = /[A-Za-z_]\w*/gu;

/**
 * `true` when every key can be a TypedDict class attribute: no keywords, no name mangling, and no
 * key that shadows a name its entry types use (`int: int` in a class body breaks mypy).
 */
const classSyntaxKeys = (keys: readonly string[], types: readonly string[]): boolean => {
  const used = new Set(types.flatMap((type) => type.match(IDENTIFIER_RE) ?? []));
  return keys.every((key) => !PY_KEYWORDS.has(key) && !key.startsWith("__") && !used.has(key));
};

/**
 * Argument names for params: snake_case, unique, never `reserved`; a name in `trailing` (always
 * the keywords) gets a trailing underscore (`from_`).
 */
function argNames(
  params: readonly ParamModel[],
  reserved: Iterable<string>,
  trailing: ReadonlySet<string> = PY_KEYWORDS,
): NamedParam[] {
  const names = new NameAllocator([...PY_KEYWORDS, ...trailing, ...reserved], "_");
  return params.map((param) => {
    const snake = pySnakeName(param.name);
    const preferred = PY_KEYWORDS.has(snake) || trailing.has(snake) ? `${snake}_` : snake;
    return { param, arg: names.take(preferred) };
  });
}

/** `name(args) -> result:` on one line, or one argument per line when it is too long. */
function signature(head: string, args: readonly string[], result: string): string[] {
  const line = `${head}(${args.join(", ")}) -> ${result}:`;
  if (line.length <= MAX_LINE) return [line];
  return [`${head}(`, ...args.map((arg) => `${INDENT}${arg},`), `) -> ${result}:`];
}

class PyEmitter {
  readonly #model: RegistryModel;
  readonly #names = new NameAllocator(PY_RESERVED, "_");
  readonly #classes = new NameAllocator(PY_RESERVED);
  /** Every class and alias allocated, which class-scope field names must not shadow. */
  readonly #classNames: string[] = [];
  readonly #codes = new Map<string, CodeNames>();
  readonly #enumTypes = new Map<string, string>();
  /** Item class names of list-of-object params, by `itemKey`. */
  readonly #items = new Map<string, { readonly cls: string; readonly wire: string }>();

  readonly #full: boolean;

  constructor(model: RegistryModel, options: PythonOptions) {
    this.#model = model;
    this.#full = options.runtime !== "none";
    // A unique base per code first, so every name of a code shares the same suffix.
    const unique = new NameAllocator([], "_");
    const bases = model.codes.map((code) => unique.take(pySnakeName(code.code)));
    const params = bases.map((base) => this.#takeClass(`${pyClassName(base)}Params`));
    const constructors = bases.map((base) => this.#names.take(base));
    const fields = bases.map((base) => this.#names.take(`field_${base}`));
    model.codes.forEach((code, index) => {
      this.#codes.set(code.code, {
        params: params[index] ?? "",
        constructor: constructors[index] ?? "",
        field: fields[index] ?? "",
      });
    });
    for (const { name } of model.enums) {
      this.#enumTypes.set(name, this.#takeClass(pyClassName(name)));
    }
    for (const code of model.codes) {
      for (const param of code.params) {
        if (param.of?.type !== "object") continue;
        const cls = this.#takeClass(`${pyClassName(code.code)}${pyClassName(param.name)}Item`);
        this.#items.set(itemKey(code, param), { cls, wire: this.#takeClass(`${cls}Wire`) });
      }
    }
  }

  #takeClass(base: string): string {
    const name = this.#classes.take(base);
    this.#classNames.push(name);
    return name;
  }

  #item(key: string): { readonly cls: string; readonly wire: string } {
    return this.#items.get(key) ?? { cls: "object", wire: "object" };
  }

  #codeNames(code: CodeModel): CodeNames {
    return this.#codes.get(code.code) ?? { params: "", constructor: "", field: "" };
  }

  render(options: PythonOptions): string {
    const model = this.#model;
    const body = model.codes.flatMap((code) => this.#codeDecls(code));
    const docstring = this.#full
      ? "Typed error contract (problem profile typedintl-problem/1). Stdlib only, Python 3.11+."
      : "Typed error contract data (codes, params and registry). Stdlib only, Python 3.11+.";
    return [
      "# Code generated by typedintl gen errors. DO NOT EDIT.",
      `# Contract: ${commentText(model.name)}@${commentText(model.version)} sha256:${model.sha256}`,
      `# Source: ${commentText(options.source)}`,
      `"""${docstring}"""`,
      "",
      ...this.#imports(),
      "",
      `CONTRACT_NAME: Final = ${quoteString(model.name)}`,
      `CONTRACT_VERSION: Final = ${quoteString(model.version)}`,
      `TYPE_BASE: Final = ${quoteString(model.typeBase)}`,
      "# Typedintl-Contract response header value (name@version); empty when it is not header-safe.",
      `CONTRACT_HEADER: Final = ${quoteString(contractHeader(model))}`,
      "",
      ...this.#literal(
        "Code",
        model.codes.map((code) => code.code),
      ),
      ...model.enums.flatMap(({ name, values }) =>
        [`# Values of the ${commentText(name)} enum.`].concat(
          this.#literal(this.#enumTypes.get(name) ?? "", values),
        ),
      ),
      ...(this.#full ? this.#enumValues() : []),
      "",
      this.#full ? `${PY_TYPES}\n\n${PY_RUNTIME}` : this.#dataTypes(),
      "",
      ...body,
      ...this.#registry(),
      ...this.#enums(),
    ].join("\n");
  }

  /** The data types without a runtime: `MoneyWire` only when a money param needs it. */
  #dataTypes(): string {
    const visit = (param: ParamModel): boolean =>
      param.type === "money" ||
      (param.of !== undefined && visit(param.of)) ||
      param.fields.some(visit);
    if (this.#model.codes.some((code) => code.params.some(visit))) return PY_TYPES;
    const start = PY_TYPES.indexOf("\n\nclass MoneyWire(TypedDict):");
    if (start === -1) throw new Error("[typedintl] runtime.py is missing MoneyWire");
    return `${PY_TYPES.slice(0, start)}\n`;
  }

  /** `ENUMS`: the values of every enum, by registry name, in the contract's order. */
  #enums(): string[] {
    const entries = this.#model.enums.flatMap(({ name, values }) => {
      const items = values.map((value) => quoteString(value));
      const tuple = items.length === 1 ? `(${items[0] ?? ""},)` : `(${items.join(", ")})`;
      const line = `${INDENT}${quoteString(name)}: ${tuple},`;
      if (line.length <= MAX_LINE) return [line];
      return [
        `${INDENT}${quoteString(name)}: (`,
        ...items.map((item) => `${INDENT}${INDENT}${item},`),
        `${INDENT}),`,
      ];
    });
    return [
      "# Values of every enum (what ParamSpec.enum names), by registry name, in the contract's order.",
      "# Read-only: do not modify it.",
      "ENUMS: Final[Mapping[str, tuple[str, ...]]] = {",
      ...entries,
      "}",
      "",
    ];
  }

  #imports(): string[] {
    const params = this.#model.codes.flatMap((code) => code.params);
    const all = [...params, ...params.flatMap((param) => param.of?.fields ?? [])];
    const typing = ["Final", "Literal"];
    if (all.some((param) => param.optional)) typing.push("NotRequired");
    // Without a runtime, TypedDict is only for params (and MoneyWire, which only a param needs).
    if (this.#full || params.length > 0) typing.push("TypedDict");
    if (!this.#full) {
      return [
        "from __future__ import annotations",
        "",
        "import dataclasses",
        "from collections.abc import Mapping",
        `from typing import ${typing.join(", ")}`,
      ];
    }
    typing.push("TypeVar");
    const abc = ["Callable", "Mapping", "Sequence"];
    return [
      "from __future__ import annotations",
      "",
      "import contextlib",
      "import dataclasses",
      "import math",
      "import re",
      "import secrets",
      `from collections.abc import ${abc.join(", ")}`,
      "from datetime import UTC, date, datetime, timedelta",
      `from typing import ${typing.join(", ")}`,
      "from urllib.parse import quote",
    ];
  }

  /** `_ENUM_VALUES`: the values of each enum, which enum params are checked against. */
  #enumValues(): string[] {
    const entries = this.#model.enums.map(
      ({ name, values }) =>
        `${INDENT}${quoteString(name)}: frozenset({${values.map((value) => quoteString(value)).join(", ")}}),`,
    );
    return ["_ENUM_VALUES: Final[dict[str, frozenset[str]]] = {", ...entries, "}", ""];
  }

  #literal(name: string, values: readonly string[]): string[] {
    return [
      `${name} = Literal[`,
      ...values.map((value) => `${INDENT}${quoteString(value)},`),
      "]",
      "",
    ];
  }

  /** Wire (TypedDict value) type; `key` locates object items (see `itemKey`). */
  #wireType(param: ParamModel, key: string): string {
    if (param.type === "enum") return this.#enumTypes.get(param.enumName ?? "") ?? "str";
    if (param.type === "list") {
      return param.of ? `list[${this.#wireType(param.of, key)}]` : "list[str]";
    }
    if (param.type === "object") return this.#item(key).wire;
    return SCALARS[param.type]?.wire ?? "str";
  }

  /** Keyword-argument (or dataclass field) type; `key` locates object items. */
  #argType(param: ParamModel, key: string): string {
    if (param.type === "enum") return this.#enumTypes.get(param.enumName ?? "") ?? "str";
    if (param.type === "list") {
      return param.of ? `Sequence[${this.#argType(param.of, key)}]` : "Sequence[str]";
    }
    if (param.type === "object") return this.#item(key).cls;
    return SCALARS[param.type]?.arg ?? "str";
  }

  /**
   * Expression checking `value` against its declared type and encoding it to its wire form (no
   * builtin is referenced, so an argument named `list` or `str` cannot shadow one).
   */
  #encode(param: ParamModel, value: string, key: string): string {
    if (param.type === "list") {
      const item = param.of;
      if (!item) return `_items(${value})`;
      return `[${this.#encode(item, "_item", key)} for _item in _items(${value})]`;
    }
    if (param.type === "object") {
      return `_instance(${value}, ${this.#item(key).cls}, "list item").to_wire()`;
    }
    if (param.type === "enum") {
      return `_encode_enum(${value}, ${quoteString(param.enumName ?? "")})`;
    }
    return `${SCALARS[param.type]?.encode ?? "_encode_string"}(${value})`;
  }

  #typedDict(name: string, params: readonly ParamModel[], code: CodeModel, doc: string): string[] {
    const entries = params.map((param) => {
      const type = this.#wireType(param, itemKey(code, param));
      return { key: param.name, type: param.optional ? `NotRequired[${type}]` : type };
    });
    const keys = entries.map((entry) => entry.key);
    if (!classSyntaxKeys(keys, [...entries.map((entry) => entry.type), name])) {
      return [
        `# ${doc}`,
        `${name} = TypedDict(`,
        `${INDENT}${quoteString(name)},`,
        `${INDENT}{`,
        ...entries.map((entry) => `${INDENT}${INDENT}${quoteString(entry.key)}: ${entry.type},`),
        `${INDENT}},`,
        ")",
        "",
        "",
      ];
    }
    return [
      `class ${name}(TypedDict):`,
      `${INDENT}"""${doc}"""`,
      "",
      ...entries.map((entry) => `${INDENT}${entry.key}: ${entry.type}`),
      "",
      "",
    ];
  }

  /** Statements building `target` (a TypedDict) from named values; `code` locates list items. */
  #build(
    target: { readonly name: string; readonly type: string; readonly code: CodeModel },
    named: readonly NamedParam[],
    read: (arg: string) => string,
  ): string[] {
    const { name: targetName, type, code } = target;
    const encode = (param: ParamModel, arg: string): string =>
      this.#encode(param, read(arg), itemKey(code, param));
    const required = named.filter(({ param }) => !param.optional);
    const optional = named.filter(({ param }) => param.optional);
    const entries = required.map(
      ({ param, arg }) => `${quoteString(param.name)}: ${encode(param, arg)}`,
    );
    const oneLine = `${targetName}: ${type} = {${entries.join(", ")}}`;
    const lines =
      oneLine.length + INDENT.length * 2 > MAX_LINE && entries.length > 0
        ? [`${targetName}: ${type} = {`, ...entries.map((entry) => `${INDENT}${entry},`), "}"]
        : [oneLine];
    for (const { param, arg } of optional) {
      lines.push(
        `if ${read(arg)} is not None:`,
        `${INDENT}${targetName}[${quoteString(param.name)}] = ${encode(param, arg)}`,
      );
    }
    return lines;
  }

  #itemClasses(code: CodeModel): string[] {
    const lines: string[] = [];
    for (const param of code.params) {
      const fields = param.of?.type === "object" ? param.of.fields : undefined;
      if (fields === undefined) continue;
      const { cls: name, wire } = this.#item(itemKey(code, param));
      lines.push(...this.#typedDict(wire, fields, code, `Wire form of ${name}.`));
      // The item class only feeds the constructors.
      if (!this.#full) continue;
      // Class-scope names: a field must not shadow a type its annotations use (str, Money, ...).
      const classScope = new Set([...PY_RESERVED, ...this.#classNames, "self", "to_wire"]);
      const named = argNames(fields, [], classScope);
      lines.push(
        "@dataclasses.dataclass(frozen=True)",
        `class ${name}:`,
        `${INDENT}"""An item of a list param."""`,
        "",
        ...named.map(
          ({ param: field, arg }) =>
            `${INDENT}${arg}: ${this.#argType(field, "")}${field.optional ? " | None = None" : ""}`,
        ),
        "",
        `${INDENT}def to_wire(self) -> ${wire}:`,
        ...this.#build({ name: "wire", type: wire, code }, named, (arg) => `self.${arg}`).map(
          (line) => `${INDENT}${INDENT}${line}`,
        ),
        `${INDENT}${INDENT}return wire`,
        "",
        "",
      );
    }
    return lines;
  }

  #codeDecls(code: CodeModel): string[] {
    const names = this.#codeNames(code);
    const lines = this.#itemClasses(code);
    if (code.params.length > 0) {
      const doc = `Params of ${code.code} (wire names and types).`;
      lines.push(...this.#typedDict(names.params, code.params, code, doc));
    }
    if (!this.#full || !isServerCode(code)) return lines;
    const named = argNames(code.params, SIGNATURE_RESERVED);
    const args = named.map(({ param, arg }) => {
      const type = this.#argType(param, itemKey(code, param));
      return param.optional ? `${arg}: ${type} | None = None` : `${arg}: ${type}`;
    });
    const keywordArgs = args.length > 0 ? ["*", ...args] : [];
    const build =
      named.length > 0
        ? this.#build({ name: "params", type: names.params, code }, named, (arg) => arg)
        : [];
    const paramsArg = named.length > 0 ? ", params=params" : "";
    lines.push(
      `# ${code.code} (${describeCode(code)})`,
      ...this.#deprecationComment(code),
      ...signature(`def ${names.constructor}`, keywordArgs, "Problem"),
      ...build.map((line) => `${INDENT}${line}`),
      `${INDENT}return Problem(code=${quoteString(code.code)}${paramsArg})`,
      "",
      "",
    );
    if (code.surface === "field") {
      lines.push(
        `# ${code.code} as a field error, for Problem.with_fields.`,
        ...this.#deprecationComment(code),
        ...signature(`def ${names.field}`, ["field: str", ...keywordArgs], "FieldError"),
        ...build.map((line) => `${INDENT}${line}`),
        `${INDENT}return FieldError(field=field, code=${quoteString(code.code)}${paramsArg})`,
        "",
        "",
      );
    }
    return lines;
  }

  #deprecationComment(code: CodeModel): string[] {
    const notice = code.deprecated;
    if (!notice) return [];
    const parts = [
      notice.since === undefined ? "" : `since ${commentText(notice.since)}`,
      notice.replacedBy === undefined ? "" : `use ${commentText(notice.replacedBy)} instead`,
      commentText(notice.reason),
    ].filter((part) => part.length > 0);
    return [`# Deprecated${parts.length > 0 ? `: ${parts.join("; ")}` : ""}.`];
  }

  #registry(): string[] {
    const lines = [
      "# Metadata of every code of the contract. Read-only: it is read from every thread (the",
      "# runtime's too), so do not modify it or the mappings in it.",
      "REGISTRY: Final[Mapping[str, Meta]] = {",
    ];
    for (const code of this.#model.codes) {
      const args = [`origin=${quoteString(code.origin)}`, `surface=${quoteString(code.surface)}`];
      if (code.status !== undefined) args.push(`status=${code.status}`);
      if (code.title !== undefined) args.push(`title=${quoteString(code.title)}`);
      if (code.retryable) args.push("retryable=True");
      if (code.safeDetails) args.push("safe_details=True");
      if (code.deprecated) args.push(`deprecated=${deprecationLiteral(code)}`);
      const nested = [
        ...(code.params.length > 0
          ? [
              `${INDENT}${INDENT}params=(`,
              ...code.params.map((param) => `${INDENT.repeat(3)}${paramSpecLiteral(param)},`),
              `${INDENT}${INDENT}),`,
            ]
          : []),
        ...(code.extensions.length > 0
          ? [`${INDENT}${INDENT}extensions=${extensionsLiteral(code.extensions)},`]
          : []),
      ];
      lines.push(
        `${INDENT}${quoteString(code.code)}: Meta(`,
        ...args.map((arg) => `${INDENT}${INDENT}${arg},`),
        ...nested,
        `${INDENT}),`,
      );
    }
    lines.push("}", "");
    return lines;
  }
}

/** `ParamSpec(name="plan", type="enum", enum="plan")`, on one line. */
function paramSpecLiteral(param: ParamModel): string {
  const args = [`name=${quoteString(param.name)}`, `type=${quoteString(param.type)}`];
  if (param.enumName !== undefined) args.push(`enum=${quoteString(param.enumName)}`);
  if (param.optional) args.push("optional=True");
  if (param.of) args.push(`of=${paramSpecLiteral(param.of)}`);
  if (param.fields.length > 0) {
    args.push(`fields=(${param.fields.map((field) => `${paramSpecLiteral(field)},`).join(" ")})`);
  }
  return `ParamSpec(${args.join(", ")})`;
}

const isJsonList = (value: JsonValue): value is readonly JsonValue[] => Array.isArray(value);

/** A JSON value as a Python literal (`None`, `True`, lists and dicts). */
function pyLiteral(value: JsonValue): string {
  if (value === null) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number") return JSON.stringify(value);
  if (typeof value === "string") return quoteString(value);
  if (isJsonList(value)) return `[${value.map((item) => pyLiteral(item)).join(", ")}]`;
  const entries = Object.entries(value).map(
    ([key, item]) => `${quoteString(key)}: ${pyLiteral(item ?? null)}`,
  );
  return `{${entries.join(", ")}}`;
}

/** `{"x-acme": {...}}`: a code's vendor fields as a dict literal. */
function extensionsLiteral(extensions: readonly ExtensionModel[]): string {
  const entries = extensions.map(
    (extension) => `${quoteString(extension.name)}: ${pyLiteral(extension.value)}`,
  );
  return `{${entries.join(", ")}}`;
}

function deprecationLiteral(code: CodeModel): string {
  const notice = code.deprecated;
  const args: string[] = [];
  if (notice?.since !== undefined) args.push(`since=${quoteString(notice.since)}`);
  if (notice?.replacedBy !== undefined) args.push(`replaced_by=${quoteString(notice.replacedBy)}`);
  if (notice?.reason !== undefined) args.push(`reason=${quoteString(notice.reason)}`);
  return `Deprecation(${args.join(", ")})`;
}

/** `402, toast: Not enough credits` for a constructor comment. */
function describeCode(code: CodeModel): string {
  const parts = [
    code.status === undefined ? `${code.origin} only` : String(code.status),
    commentText(code.surface),
    code.retryable ? "retryable" : "",
  ].filter((part) => part.length > 0);
  const title = commentText(code.title);
  return title.length > 0 ? `${parts.join(", ")}: ${title}` : parts.join(", ");
}

/**
 * Render a stdlib-only Python module for a registry: `Code` and enum `Literal`s, one `TypedDict`
 * of wire params per code, keyword-only snake_case constructors returning `Problem`, `field_*`
 * functions for field codes, `REGISTRY`, and the runtime (`Problem`, `FieldError`, `Money`,
 * `problem_response`, `to_problem_document`). Registry strings only appear in escaped string
 * literals and sanitized comments.
 *
 * @param model - Registry model.
 * @param options - Source path for the header.
 * @returns The module source.
 */
export function renderPython(model: RegistryModel, options: PythonOptions): string {
  return new PyEmitter(model, options).render(options);
}
