import { isArr, isObj } from "@typedintl/shared";
import {
  visitorKeys,
  type Argument,
  type ArrowFunctionExpression,
  type CallExpression,
  type Comment,
  type Expression,
  type Function as FunctionNode,
  type JSXAttribute,
  type JSXElementName,
  type JSXOpeningElement,
  type Node,
  type ObjectExpression,
  type ParamPattern,
  type ParseResult,
  type Program,
  type SpreadElement,
  type TemplateElement,
  type TSType,
} from "oxc-parser";
import { parseModule } from "../catalog/parse-module.js";
import { buildLineStarts, offsetToLineCol } from "../catalog/value-tree.js";
import { hasNamespaceToken, namespaceToken } from "./namespace-token.js";

/**
 * How a key was referenced: `t()`, `t.list()`, `t.map()`, `t.match()`, a scope, or a
 * `messagesOf()` view node read without a call or called with an argument that may be params or a
 * `t.match()` value (`"message"`: the key may be a message or a map).
 */
export type KeyRefKind = "key" | "list" | "map" | "match" | "scope" | "message";

/** A statically resolved translation key reference. */
export interface ExtractedKeyRef {
  /** Call form that referenced the key. */
  readonly kind: KeyRefKind;
  /** Full dotted key, including any scope prefix. */
  readonly key: string;
  /** Literal value passed to `t.match()`, when static. */
  readonly matchValue?: string | undefined;
  /**
   * Param names passed to `t("key", { … })` / `<T id="key" params={{ … }} />`, when statically
   * known: `[]` without params, the keys of a plain object literal, absent for spreads, computed
   * keys or non-literal params.
   */
  readonly params?: readonly string[] | undefined;
  /** The key is one the TypeScript type of the argument allows, not one written in the call. */
  readonly typed?: true | undefined;
  /**
   * The argument is asserted to a type (`as`, `<T>`, `satisfies`): a key its types give that the
   * catalog lacks is not reported, since the code says it is a key.
   */
  readonly asserted?: true | undefined;
  /**
   * The line a `typedintl-ignore-next-line` comment silences, when one is above the call or above
   * its key (typed keys only): the key is not reported as undefined, and the comment counts as
   * used when it would be.
   */
  readonly silenced?: number | undefined;
  /** File containing the reference. */
  readonly file: string;
  /** 1-based line of the reference. */
  readonly line: number;
  /** 1-based column of the reference. */
  readonly column: number;
}

/** User-visible text written inline in JSX instead of through `t()`. */
/** A `typedintl-ignore-next-line` comment: where it is, its reason, and whether it silenced anything. */
export interface SuppressionComment {
  readonly file: string;
  /** 1-based line of the comment. */
  readonly line: number;
  /** 1-based column of the comment. */
  readonly column: number;
  /** Text after `--` (`// typedintl-ignore-next-line -- why`), when it has a letter. */
  readonly reason: string | undefined;
  /** The line it silences (the one after it). */
  readonly silences: number;
  /** Whether a finding on the next line was silenced by it. */
  readonly used: boolean;
}

/** Two translations joined with a typed space (`t("a") + " " + t("b")`). */
export interface SpaceJoinFinding {
  /**
   * How they are joined: `+`, a template, `join(" ")`, JSX, or a template that starts with a
   * space before a translation (`` text + ` ${t(a)}` ``).
   */
  readonly form: "plus" | "template" | "join" | "jsx" | "append";
  readonly file: string;
  /** 1-based line of the space. */
  readonly line: number;
  /** 1-based column of the space. */
  readonly column: number;
}

export interface HardcodedTextFinding {
  /** The literal text. */
  readonly text: string;
  /** File containing the text. */
  readonly file: string;
  /** 1-based line of the text. */
  readonly line: number;
  /** 1-based column of the text. */
  readonly column: number;
}

/** A zod built-in check given a `params` option, which zod drops (`.max(5, { params })`). */
export interface ZodCheckParamsFinding {
  /** The check, e.g. `max` or `z.email`. */
  readonly check: string;
  /** File containing the call. */
  readonly file: string;
  /** 1-based line of the `params` property. */
  readonly line: number;
  /** 1-based column of the `params` property. */
  readonly column: number;
}

/** A translator from `useTranslations` / `getTranslations` passed on as a value. */
export interface TranslatorEscapeFinding {
  /** The translator's local name. */
  readonly name: string;
  /** File containing the reference. */
  readonly file: string;
  /** 1-based line of the reference. */
  readonly line: number;
  /** 1-based column of the reference. */
  readonly column: number;
}

/** A translation call whose key (or translator namespace) cannot be resolved statically. */
export interface DynamicKeyFinding {
  /**
   * What is dynamic: the key argument, the namespace of the translator, or the catalog type of a
   * `formErrors<…>()` encoder (`"encoder"`).
   */
  readonly reason: "key" | "namespace" | "encoder";
  /** The call's source, whitespace collapsed and shortened. */
  readonly expression: string;
  /** File containing the call. */
  readonly file: string;
  /** 1-based line of the call. */
  readonly line: number;
  /** 1-based column of the call. */
  readonly column: number;
  /**
   * The line a `typedintl-ignore-next-line` comment silences (the call's first line or its key's),
   * for a key the types resolve later: the comment is used only if the key stays unresolved.
   */
  readonly suppressed?: number | undefined;
}

/**
 * A piece of a key only a type can resolve: static text, or the `[start, end)` offsets (UTF-16)
 * of an expression whose TypeScript type says which strings it can be.
 */
export type TypedKeyPart = string | readonly [start: number, end: number];

/**
 * A key argument (or one branch of it) that is not static: a variable, a property, a call, or a
 * template or `+` concatenation with one of those in it. `typedintl check` reads the types of its
 * expressions; a scan without {@link ScanOptions.deferKeyTypes} has none.
 */
export interface TypedKeyRequest {
  /** Prefix the key is joined to (a scope or namespace; may hold a namespace token). */
  readonly prefix: string;
  readonly parts: readonly TypedKeyPart[];
  /** A template read through an imported namespace: what stays unknown is a key pattern. */
  readonly patterns: boolean;
  /** The reference each key the types give makes. */
  readonly ref: Omit<ExtractedKeyRef, "key" | "params" | "typed" | "silenced">;
  /** What to report when the key stays unresolved; absent on a `typedintl-ignore-next-line` line. */
  readonly finding?: DynamicKeyFinding | undefined;
}

/** A syntax error in a source file: the scan of that file is incomplete. */
export interface SourceParseError {
  /** Parser message. */
  readonly message: string;
  /** File that failed to parse. */
  readonly file: string;
  /** 1-based line of the error. */
  readonly line: number;
  /** 1-based column of the error. */
  readonly column: number;
}

/**
 * A value the file exports by name that `typedintl check` follows into other files: a
 * `formErrors<…>()` encoder with the key prefix of its codes (`""` for the root catalog,
 * `undefined` when it is not static), a top-level `const` string shaped like a code, or a named
 * function that calls one of its parameters as an encoder or passes it on to another function
 * (`fn`: its id, see {@link EncoderParamRef}).
 */
export type ExportedValue =
  | { readonly kind: "encoder"; readonly prefix: string | undefined }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "function"; readonly fn: number };

/** A value the file exports (`export const a = …`, `export function a`, `export { a as b }`). */
export interface ModuleExport {
  /** Exported name. */
  readonly name: string;
  readonly value: ExportedValue;
}

/** `export { a as b } from "./m"` (`imported: "a"`, `name: "b"`) or `export * from "./m"` (`"*"`). */
export interface ModuleReExport {
  /** Module specifier. */
  readonly source: string;
  /** Name exported by `source`, or `"*"` for `export * from`. */
  readonly imported: string;
  /** Name this file exports it as (`"*"` for `export * from`). */
  readonly name: string;
}

/** A named import: the name `source` exports as `imported`. */
export interface ImportRef {
  /** Module specifier of the import. */
  readonly source: string;
  /** Name `source` exports. */
  readonly imported: string;
}

/**
 * Parameter `param` (0-based) of the named function `fn` of the same file (`fn`: the offset the
 * function starts at). The function may be handed a form error encoder there.
 */
export interface EncoderParamRef {
  readonly fn: number;
  readonly param: number;
}

/**
 * What a code is passed to: a local encoder with a static prefix, a named import that may be an
 * encoder another file exports, or a function parameter that may be handed encoders.
 */
export type EncoderRef =
  | { readonly kind: "prefix"; readonly prefix: string }
  | ({ readonly kind: "import" } & ImportRef)
  | ({ readonly kind: "param" } & EncoderParamRef);

/**
 * The code argument: static, the static lead of a code built at runtime, a `const` string another
 * file exports, or a value that cannot be resolved.
 */
export type EncoderCode =
  | { readonly kind: "static"; readonly code: string }
  | { readonly kind: "lead"; readonly code: string }
  | ({ readonly kind: "const" } & ImportRef)
  | { readonly kind: "unresolved" };

/**
 * A code passed to an encoder that only `typedintl check` can resolve, once it has every file:
 * through an import (`error("required")` with `error` imported), through a helper's parameter
 * (`function f(raise: typeof error) { raise("required") }`), or as a `const` another file exports
 * (`error(REASON)` with `REASON` imported).
 */
export interface EncoderCodeUse {
  readonly encoder: EncoderRef;
  readonly code: EncoderCode;
  /** Param names of a direct call, as in {@link ExtractedKeyRef.params}. */
  readonly params?: readonly string[] | undefined;
  /** Reported when the encoder resolves but the code does not; absent on an ignored line. */
  readonly unresolved?: DynamicKeyFinding | undefined;
  /** File containing the code argument. */
  readonly file: string;
  /** 1-based line of the code argument. */
  readonly line: number;
  /** 1-based column of the code argument. */
  readonly column: number;
}

/**
 * An encoder passed as argument `param` (0-based) of a call to a named function: a function of the
 * same file (`fn`) or a named import. Codes the function passes to that parameter use the encoder.
 */
export interface EncoderArgument {
  readonly callee:
    | ({ readonly kind: "local" } & Pick<EncoderParamRef, "fn">)
    | ({ readonly kind: "import" } & ImportRef);
  readonly param: number;
  readonly encoder: EncoderRef;
}

/**
 * An argument that names a namespace: of `useTranslations`, `getTranslations` and the configured
 * hooks, `loadNamespace`, `formErrors`, `bindErrors(registry, { namespace })`, the namespace lists
 * of `preload(locale, [...])`, and an imported namespace passed to `t.scope`.
 */
export interface NamespaceArgument {
  /**
   * `"import"`: a name a default import binds (`source` is its module specifier); `"string"`: a
   * static string; `"parameter"`: a parameter of the enclosing function; `"other"`: anything else
   * (a named import, a member of one, a variable).
   */
  readonly kind: "import" | "string" | "parameter" | "other";
  /** Module specifier of the default import (kind `"import"`). */
  readonly source?: string | undefined;
  /** The argument's source, whitespace collapsed and shortened. */
  readonly expression: string;
  /** File containing the argument. */
  readonly file: string;
  /** 1-based line of the argument. */
  readonly line: number;
  /** 1-based column of the argument. */
  readonly column: number;
}

/** A property read off a name a default import binds (`checkout.title`, `checkout["x"]`). */
export interface ImportRead {
  /** Module specifier of the default import. */
  readonly source: string;
  /** The read's source, whitespace collapsed and shortened. */
  readonly expression: string;
  /** File containing the read. */
  readonly file: string;
  /** 1-based line of the read. */
  readonly line: number;
  /** 1-based column of the read. */
  readonly column: number;
}

/** A module specifier the file imports (or re-exports from), and where it is written. */
export interface ImportSite {
  readonly source: string;
  /** 1-based line of the specifier. */
  readonly line: number;
  /** 1-based column of the specifier. */
  readonly column: number;
}

/** Everything found in one source file. */
export interface FileScanResult {
  /** The scanned file. */
  readonly file: string;
  /** Static key references. */
  readonly references: readonly ExtractedKeyRef[];
  /** Prefixes of dynamic keys (template literals), treated as using every key below them. */
  readonly dynamicPrefixes: readonly string[];
  /**
   * Key patterns of templates read through an imported namespace (`steps.*.title` for
   * ``t(`steps.${id}.title`)``): `*` stands for what the template computes.
   */
  readonly dynamicPatterns: readonly string[];
  /** Calls whose key could not be resolved at all (no static prefix either). */
  readonly dynamicKeys: readonly DynamicKeyFinding[];
  /**
   * Key arguments left for the type checker ({@link ScanOptions.deferKeyTypes}): their prefixes,
   * patterns and dynamic keys are not in the lists above until `resolveTypedKeys` adds them.
   */
  readonly typedKeys?: readonly TypedKeyRequest[] | undefined;
  /**
   * Prefixes and patterns of templates whose variables have finite types: the keys under them the
   * types do not give are `unused-dynamic-key`, where a scan alone takes them all for used.
   */
  readonly narrowedPrefixes?: readonly string[] | undefined;
  readonly narrowedPatterns?: readonly string[] | undefined;
  /** Inline UI text that should probably be translated. */
  readonly hardcodedTexts: readonly HardcodedTextFinding[];
  /** Literal validation messages passed to zod (`.min(1, "Required")`). */
  readonly zodMessages: readonly HardcodedTextFinding[];
  /** zod built-in checks given a `params` option, which zod drops. */
  readonly zodCheckParams: readonly ZodCheckParamsFinding[];
  /** Translators passed on as values (arguments, props, return values, object or array items). */
  readonly translatorEscapes: readonly TranslatorEscapeFinding[];
  /** Syntax errors; when present, references in the file may be missing. */
  readonly parseErrors: readonly SourceParseError[];
  /** Encoders, code strings and encoder-taking functions the file exports. */
  readonly exports: readonly ModuleExport[];
  /** Named and `*` re-exports, through which those may be exported. */
  readonly reExports: readonly ModuleReExport[];
  /** Codes passed to encoders that are resolved across files by `check`. */
  readonly encoderCodes: readonly EncoderCodeUse[];
  /** Encoders passed to named functions, which may pass codes to them. */
  readonly encoderArguments: readonly EncoderArgument[];
  /** The file's value imports, re-exports and `import("…")` calls with a static specifier. */
  readonly imports: readonly ImportSite[];
  /** Arguments that name a namespace. */
  readonly namespaceArguments: readonly NamespaceArgument[];
  /** Properties read off default imports (words read off a namespace handle, maybe). */
  readonly importReads: readonly ImportRead[];
  /** The file's `typedintl-ignore-next-line` comments. */
  readonly suppressions?: readonly SuppressionComment[] | undefined;
  /** Translations joined with a typed space. */
  readonly spaceJoins?: readonly SpaceJoinFinding[] | undefined;
}

/** Options for the source scanner. */
export interface ScanOptions {
  /** Strings never reported as hardcoded text. */
  readonly allowedStrings?: readonly string[] | undefined;
  /** JSX components whose children are never reported. @default ["Code", "Pre", "Icon", "Svg"] */
  readonly ignoreComponents?: readonly string[] | undefined;
  /**
   * Extra translation functions, as identifiers (`"translate"`) or member paths
   * (`"i18n.translate"`), called like `t`. `t`, `<expr>.t` and hook-bound names are always
   * recognised.
   */
  readonly translationFunctions?: readonly string[] | undefined;
  /**
   * Extra hooks read like `useTranslations(namespace)` / `getTranslations(namespace)`: their
   * result, destructured `t` or `.t` translates in the namespace given as the first argument.
   */
  readonly translationHooks?: readonly string[] | undefined;
  /**
   * Leave key arguments that are not static in {@link FileScanResult.typedKeys}, for
   * `resolveTypedKeys` to resolve by type, in place of their prefixes and dynamic keys.
   */
  readonly deferKeyTypes?: boolean | undefined;
}

const ALLOWED_VISIBLE_PROPS = new Set([
  "title",
  "placeholder",
  "alt",
  "label",
  "aria-label",
  "tooltip",
  "helperText",
  "errorMessage",
]);

const DEFAULT_IGNORE_COMPONENTS = new Set(["Code", "Pre", "Icon", "Svg"]);
/** `useTranslations(namespace?)` / `getTranslations(namespace | { locale, namespace })`. */
const TRANSLATION_HOOKS = new Set(["useTranslations", "getTranslations"]);
const MESSAGES_OF = "messagesOf";
/** A file that may build zod schemas: it names zod, uses a `z.` namespace, or adds issues. */
const ZOD_HINT_RE = /zod|\bz\.|addIssue/u;

const TEST_FILE_RE = /\.(test|spec)\.[^/]+$/iu;
const TESTS_DIR_RE = /(^|\/)__tests__(\/|$)/iu;
const MULTI_WS_RE = /\s+/gu;
const LETTER_RE = /\p{L}/u;
const URL_OR_PATH_RE =
  /^(?:(?:https?:\/\/|mailto:|tel:|\/\/)\S+|[./]{1,2}[a-z0-9._~:/?#[\]@!$&'()*+,;=-]+)$/iu;
const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/iu;
const CSS_UNIT_RE =
  /^-?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|vmin|vmax|ch|ex|pt|pc|cm|mm|in|deg|rad|turn|ms|s|fr|%)$/iu;
const CSS_FN_RE = /^(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|var|calc|clamp|min|max|minmax)\(/iu;
const MIME_TYPE_RE = /^[a-z]+\/[a-z0-9.+-]+$/iu;
const HAS_WS_RE = /\s/u;
const SNAKE_CASE_RE = /^[a-zA-Z0-9]+(?:_[a-zA-Z0-9]+)+$/u;
const KEBAB_CASE_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u;
// The first run stops before the first capital, so the scan never backtracks.
const CAMEL_CASE_RE = /^[a-z][a-z0-9]*[A-Z][a-zA-Z0-9]*$/u;
const DOTTED_IDENT_RE = /^[a-zA-Z_$][\w$-]*(?:\.[a-zA-Z_$][\w$-]*)+$/u;
/** Two or more capitalised humps (`DateField`): a component or type name, not copy ("Save"). */
const PASCAL_CASE_RE = /^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+$/u;
/** Lowercase host or path pieces (`preview.`, `/docs/`, `api.example`) around an expression. */
const HOST_OR_PATH_CHARS_RE = /^[a-z0-9./:-]+$/u;
const HOST_OR_PATH_MARK_RE = /[./]/u;
/**
 * Intrinsic elements whose text is code, markup or input, not copy: text whose nearest element is
 * one of them is never reported.
 */
const RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set([
  "style",
  "script",
  "code",
  "pre",
  "kbd",
  "samp",
]);
/** The directive opens the comment (after a JSDoc-style `*`): one a comment's prose names is no directive. */
const IGNORE_COMMENT_RE = /^[\s*]*typedintl-ignore-next-line\b([\s\S]*)$/u;
/** The reason of a directive: text after `--` (other text stays free for rule IDs). */
const REASON_RE = /^\s*--\s*([\s\S]*)$/u;
const HAS_LETTER_RE = /\p{L}/u;
const LEADING_WS_RE = /^\s*/u;

function isTestFile(file: string): boolean {
  const norm = file.replaceAll("\\", "/");
  return TEST_FILE_RE.test(norm) || TESTS_DIR_RE.test(norm);
}

/** Check whether a static UI string contains reportable human-facing text. */
export function isReportableStaticWording(
  raw: string,
  allowedSet: ReadonlySet<string>,
): string | undefined {
  const text = raw.replaceAll(MULTI_WS_RE, " ").trim();
  if (text.length === 0) return undefined;
  if (allowedSet.has(text)) return undefined;
  if (!LETTER_RE.test(text)) return undefined;
  if (URL_OR_PATH_RE.test(text)) return undefined;
  if (HEX_COLOR_RE.test(text)) return undefined;
  if (CSS_UNIT_RE.test(text)) return undefined;
  if (CSS_FN_RE.test(text)) return undefined;
  if (MIME_TYPE_RE.test(text)) return undefined;
  if (!HAS_WS_RE.test(text) && isCodeToken(text)) return undefined;
  return text;
}

/** Whether a string without spaces reads as an identifier, a name or a host or path piece. */
function isCodeToken(text: string): boolean {
  return (
    SNAKE_CASE_RE.test(text) ||
    KEBAB_CASE_RE.test(text) ||
    CAMEL_CASE_RE.test(text) ||
    DOTTED_IDENT_RE.test(text) ||
    PASCAL_CASE_RE.test(text) ||
    (HOST_OR_PATH_CHARS_RE.test(text) && HOST_OR_PATH_MARK_RE.test(text))
  );
}

/** Types that say nothing of which key the argument is: `as const`, `any`, `unknown`, `string`. */
function isBroadType(type: TSType): boolean {
  if (type.type === "TSTypeReference") {
    return type.typeName.type === "Identifier" && type.typeName.name === "const";
  }
  return (
    type.type === "TSAnyKeyword" ||
    type.type === "TSUnknownKeyword" ||
    type.type === "TSStringKeyword"
  );
}

/**
 * Whether `expr` is asserted to a key type at its top (`k as Key`, `<Key>k`, `k satisfies Key`).
 * Only the outermost assertion counts: `k as string as Key` is one, `k as Key as string` is not,
 * and neither is `as const`, `as any`, `as unknown` or `as string`.
 */
function isAsserted(expr: Expression | SpreadElement): boolean {
  let curr = expr;
  while (curr.type === "ParenthesizedExpression" || curr.type === "TSNonNullExpression") {
    curr = curr.expression;
  }
  return (
    (curr.type === "TSAsExpression" ||
      curr.type === "TSSatisfiesExpression" ||
      curr.type === "TSTypeAssertion") &&
    !isBroadType(curr.typeAnnotation)
  );
}

function unwrapExpr(expr: Expression): Expression {
  let curr = expr;
  while (
    curr.type === "ParenthesizedExpression" ||
    curr.type === "TSAsExpression" ||
    curr.type === "TSSatisfiesExpression" ||
    curr.type === "TSTypeAssertion" ||
    curr.type === "TSNonNullExpression"
  ) {
    curr = curr.expression;
  }
  return curr;
}

function getJSXElementBaseName(name: JSXElementName): string {
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXNamespacedName") return `${name.namespace.name}:${name.name.name}`;
  return name.property.name;
}

function getJSXAttrName(attr: JSXAttribute): string {
  if (attr.name.type === "JSXIdentifier") return attr.name.name;
  return `${attr.name.namespace.name}:${attr.name.name.name}`;
}

function selectorBodyExpr(fn: ArrowFunctionExpression | FunctionNode): Expression | undefined {
  if (fn.type === "ArrowFunctionExpression" && fn.expression) {
    const arrowBody = fn.body;
    if (arrowBody.type !== "BlockStatement") return arrowBody;
    const firstStmt = arrowBody.body[0];
    return firstStmt?.type === "ExpressionStatement" ? firstStmt.expression : undefined;
  }
  if (fn.body?.type !== "BlockStatement") return undefined;
  for (const stmt of fn.body.body) {
    if (stmt.type === "ReturnStatement" && stmt.argument) return stmt.argument;
  }
  return undefined;
}

function computedSegment(property: Expression): string | undefined {
  const prop = unwrapExpr(property);
  if (prop.type !== "Literal") return undefined;
  if (typeof prop.value === "string") return prop.value;
  return typeof prop.value === "number" ? String(prop.value) : undefined;
}

function walkSelectorMembers(
  bodyExpr: Expression,
): { segments: string[]; hasDynamicSegment: boolean; root: Expression } | undefined {
  const segments: string[] = [];
  let hasDynamicSegment = false;
  let curr: Expression = unwrapExpr(bodyExpr);

  while (curr.type === "MemberExpression") {
    if (curr.computed) {
      const segment = computedSegment(curr.property);
      if (segment === undefined) {
        // Dynamic index like $[code] -> keep segments before it as dynamic prefix
        segments.length = 0;
        hasDynamicSegment = true;
      } else {
        segments.unshift(segment);
      }
    } else if (curr.property.type === "Identifier") {
      segments.unshift(curr.property.name);
    } else {
      return undefined;
    }
    curr = unwrapExpr(curr.object);
  }
  return { segments, hasDynamicSegment, root: curr };
}

function extractSelectorPath(
  arg: Argument,
): { staticPath?: string; dynamicPrefix?: string } | undefined {
  if (arg.type !== "ArrowFunctionExpression" && arg.type !== "FunctionExpression") {
    return undefined;
  }
  const param = arg.params[0];
  if (param?.type !== "Identifier") return undefined;
  const bodyExpr = selectorBodyExpr(arg);
  if (!bodyExpr) return undefined;

  const walked = walkSelectorMembers(bodyExpr);
  if (!walked) return undefined;
  const { segments, hasDynamicSegment, root } = walked;
  if (root.type !== "Identifier" || root.name !== param.name) return undefined;
  if (segments.length === 0) return undefined;
  const joined = segments.join(".");
  return hasDynamicSegment ? { dynamicPrefix: `${joined}.` } : { staticPath: joined };
}

function quasiText(quasi: TemplateElement): string {
  return quasi.value.cooked ?? quasi.value.raw;
}

/**
 * A `formErrors<…>()` call bound to a name. Its key prefix comes from the type argument, read once
 * the whole file is walked (a type alias may be declared below the call).
 */
interface EncoderSite {
  /** The `formErrors<…>()` call. */
  readonly call: CallExpression;
  /** The key prefix of `formErrors(ns)` with an imported namespace, which needs no type argument. */
  readonly namespace?: string | undefined;
}

/**
 * What a name is bound to in a block scope: a translation function with its key prefix, a
 * `messagesOf()` view with its prefix, a `const` string, or a translator whose namespace is not
 * static (`opaque`: calls through it are not checked, and the name no longer means the global `t`),
 * or a `msg("key")` descriptor (its key is recorded where `msg()` is called), a `formErrors<…>()`
 * encoder, a named import (calls through it may use an encoder of another file), a default import
 * (a namespace, when it is a catalog module: `token` is its key prefix), a named function
 * (`function f`, `const f = () => …`, by its start offset), a parameter of one (it may be handed
 * encoders), or anything else (`shadow`: a parameter or local that hides an outer binding, or the
 * global `t`).
 */
type Binding =
  | { readonly kind: "translator"; readonly prefix: string; readonly parameter?: true }
  | { readonly kind: "messages"; readonly prefix: string }
  | { readonly kind: "literal"; readonly value: string }
  | { readonly kind: "descriptor" }
  | { readonly kind: "encoder"; readonly site: EncoderSite }
  | ({ readonly kind: "import" } & ImportRef)
  | { readonly kind: "default-import"; readonly source: string; readonly token: string }
  | { readonly kind: "function"; readonly fn: number }
  | ({ readonly kind: "param" } & EncoderParamRef)
  | { readonly kind: "opaque" }
  | { readonly kind: "shadow"; readonly parameter?: true }
  | { readonly kind: "root-object" }
  | { readonly kind: "module-namespace"; readonly source: string };

const ROOT_TRANSLATOR: Binding = { kind: "translator", prefix: "" };
/**
 * A translator handed in as a parameter (`{ t }` prop): read as the root translator, but its
 * namespace is the caller's, so its keys are not read by type (see {@link resolveKeyArg}).
 */
const PARAMETER_TRANSLATOR: Binding = { kind: "translator", prefix: "", parameter: true };
const OPAQUE: Binding = { kind: "opaque" };
/**
 * An object a typedintl factory made, part of one, or a local copy of an imported or module-level
 * object (`const { intl } = i18n`): its `t` is the root translator.
 */
const ROOT_OBJECT: Binding = { kind: "root-object" };
/**
 * typedintl's factories: the `t` of what they return (`createIntl(…).t`, `defineI18n(…).intl.t`) is
 * the root translator. Counted by the name they are imported by, from {@link FACTORY_SOURCE_RE}.
 */
const ROOT_FACTORIES: ReadonlySet<string> = new Set([
  "createIntl",
  "createIntlWith",
  "defineI18n",
  "defineI18nWith",
  "createReactIntl",
  "createReactI18n",
  "createNextIntl",
]);
/** Where a factory comes from: typedintl's packages, or a file of the app that re-exports it. */
const FACTORY_SOURCE_RE = /^(?:typedintl(?:\/|$)|@typedintl\/|\.{1,2}(?:\/|$)|\/|#|~\/|@\/)/u;
const DESCRIPTOR: Binding = { kind: "descriptor" };
const SHADOW: Binding = { kind: "shadow" };
/** A parameter of a function that is not named (`(namespace) => …` as a property). */
const PARAMETER: Binding = { kind: "shadow", parameter: true };

const translatorAt = (prefix: string): Binding =>
  prefix.length === 0 ? ROOT_TRANSLATOR : { kind: "translator", prefix };

/** Name bindings visible to call resolution: block scopes plus configured function names. */
interface Bindings {
  readonly scopes: readonly Map<string, Binding>[];
  readonly translationFunctions: ReadonlySet<string>;
  readonly translationHooks: ReadonlySet<string>;
  /** Every name the module declares at its top level (imports, `const`, functions, classes). */
  readonly moduleNames: ReadonlySet<string>;
}

function lookupBinding(bindings: Bindings, name: string): Binding | undefined {
  const { scopes } = bindings;
  for (let i = scopes.length - 1; i >= 0; i--) {
    const found = scopes[i]?.get(name);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The string `expr` always evaluates to: a string literal, a template or `+` concatenation of
 * static parts, or a `const` bound to one. Numbers count only inside a concatenation.
 */
function staticString(expr: Expression, bindings: Bindings, inConcat = false): string | undefined {
  const node = unwrapExpr(expr);
  if (node.type === "Literal") {
    if (typeof node.value === "string") return node.value;
    return inConcat && typeof node.value === "number" ? String(node.value) : undefined;
  }
  if (node.type === "TemplateLiteral") {
    const lead = templateLead(node, bindings);
    return lead.complete ? lead.text : undefined;
  }
  if (node.type === "Identifier") {
    const bound = lookupBinding(bindings, node.name);
    return bound?.kind === "literal" ? bound.value : undefined;
  }
  if (node.type !== "BinaryExpression" || node.operator !== "+") return undefined;
  const left = staticString(node.left, bindings, true);
  if (left === undefined) return undefined;
  const right = staticString(node.right, bindings, true);
  return right === undefined ? undefined : left + right;
}

/** Static text of a template up to its first dynamic expression; `complete` when there is none. */
function templateLead(
  node: Extract<Expression, { type: "TemplateLiteral" }>,
  bindings: Bindings,
): { text: string; complete: boolean } {
  let text = "";
  for (const [index, quasi] of node.quasis.entries()) {
    text += quasiText(quasi);
    const inner = node.expressions[index];
    if (inner === undefined) continue;
    const value = staticString(inner, bindings, true);
    if (value === undefined) return { text, complete: false };
    text += value;
  }
  return { text, complete: true };
}

/** Static leading text of a dynamic template or `+` concatenation (`""` when there is none). */
function leadingText(expr: Expression, bindings: Bindings): string {
  const node = unwrapExpr(expr);
  if (node.type === "TemplateLiteral") return templateLead(node, bindings).text;
  if (node.type !== "BinaryExpression" || node.operator !== "+") return "";
  const left = staticString(node.left, bindings, true);
  return left === undefined
    ? leadingText(node.left, bindings)
    : left + leadingText(node.right, bindings);
}

/** Keys a key argument can evaluate to, and prefixes of the dynamic ones. */
interface KeyCandidates {
  readonly staticKeys: string[];
  readonly dynamicPrefixes: string[];
  /** Named imports a branch is (`error(REASON)`): `const` strings of another file, maybe. */
  readonly imports: ImportRef[];
  /**
   * Patterns of templates (`steps.*.title`), collected instead of their leads when set: the keys
   * are read through an imported namespace, whose keys a pattern marks used more precisely.
   */
  readonly patterns?: string[] | undefined;
  /** Some branch resolves to neither a key nor a key prefix. */
  unresolved: boolean;
  /**
   * Branches that are not static, collected instead of their leads, patterns and `unresolved`
   * when set: their types are read later (see {@link TypedKeyRequest}).
   */
  readonly typed?: TypedBranch[] | undefined;
}

/** A branch of a key argument whose types are read later. */
interface TypedBranch {
  readonly parts: TypedKeyPart[];
  readonly patterns: boolean;
}

/** Appends text to `parts`, joined to the text before it. */
function pushText(parts: TypedKeyPart[], text: string): void {
  if (text.length === 0) return;
  const last = parts.at(-1);
  if (typeof last === "string") parts[parts.length - 1] = last + text;
  else parts.push(text);
}

/** The static text of `expr` and the expressions between it: templates and `+` are followed. */
function collectTypedParts(expr: Expression, bindings: Bindings, parts: TypedKeyPart[]): void {
  const text = staticString(expr, bindings, true);
  if (text !== undefined) {
    pushText(parts, text);
    return;
  }
  const node = unwrapExpr(expr);
  if (node.type === "TemplateLiteral") {
    for (const [index, quasi] of node.quasis.entries()) {
      pushText(parts, quasiText(quasi));
      const inner = node.expressions[index];
      if (inner !== undefined) collectTypedParts(inner, bindings, parts);
    }
  } else if (node.type === "BinaryExpression" && node.operator === "+") {
    collectTypedParts(node.left, bindings, parts);
    collectTypedParts(node.right, bindings, parts);
  } else {
    parts.push([node.start, node.end]);
  }
}

/** Leaves `node` to the type checker when the candidates collect typed branches. */
function deferToTypes(node: Expression, bindings: Bindings, out: KeyCandidates): boolean {
  if (out.typed === undefined) return false;
  const parts: TypedKeyPart[] = [];
  collectTypedParts(node, bindings, parts);
  out.typed.push({
    parts,
    patterns: out.patterns !== undefined && node.type === "TemplateLiteral",
  });
  return true;
}

/** `steps.*.title` for `` `steps.${id}.title` ``: static parts kept, the rest `*`. */
function templatePattern(
  node: Extract<Expression, { type: "TemplateLiteral" }>,
  bindings: Bindings,
): string {
  let pattern = "";
  for (const [index, quasi] of node.quasis.entries()) {
    pattern += quasiText(quasi);
    const inner = node.expressions[index];
    if (inner === undefined) continue;
    const value = staticString(inner, bindings, true);
    if (value !== undefined) pattern += value;
    else if (!pattern.endsWith("*")) pattern += "*";
  }
  return pattern;
}

function collectSelectorCandidates(
  expr: ArrowFunctionExpression | FunctionNode,
  out: KeyCandidates,
): void {
  const sel = extractSelectorPath(expr);
  if (sel?.staticPath !== undefined && sel.staticPath.length > 0) {
    out.staticKeys.push(sel.staticPath);
  } else if (sel?.dynamicPrefix !== undefined && sel.dynamicPrefix.length > 0) {
    out.dynamicPrefixes.push(sel.dynamicPrefix);
  } else {
    out.unresolved = true;
  }
}

/** A variable as a key: its type is read, else an import is followed for encoder codes. */
function collectIdentifierCandidate(
  node: Extract<Expression, { type: "Identifier" }>,
  bindings: Bindings,
  out: KeyCandidates,
): void {
  const bound = lookupBinding(bindings, node.name);
  // `const d = msg("a"); t(d)`: the key is recorded at `msg()`.
  if (bound?.kind === "descriptor") return;
  if (deferToTypes(node, bindings, out)) return;
  if (bound?.kind === "import")
    out.imports.push({ source: bound.source, imported: bound.imported });
  else out.unresolved = true;
}

/**
 * Every key `expr` can be: both branches of `c ? "a" : "b"`, both sides of `a || "b"` / `a ?? "b"`,
 * the right side of `c && "b"`, `const` strings, and selectors (`($) => $.a.b`). Templates and
 * concatenations with a static lead give a dynamic prefix.
 */
function collectKeyCandidates(expr: Expression, bindings: Bindings, out: KeyCandidates): void {
  const node = unwrapExpr(expr);
  const text = staticString(node, bindings);
  if (text !== undefined) {
    out.staticKeys.push(text);
  } else if (node.type === "ConditionalExpression") {
    collectKeyCandidates(node.consequent, bindings, out);
    collectKeyCandidates(node.alternate, bindings, out);
  } else if (node.type === "LogicalExpression") {
    if (node.operator !== "&&") collectKeyCandidates(node.left, bindings, out);
    collectKeyCandidates(node.right, bindings, out);
  } else if (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") {
    collectSelectorCandidates(node, out);
  } else if (node.type === "Identifier") {
    collectIdentifierCandidate(node, bindings, out);
  } else if (node.type === "CallExpression") {
    if (!isMsgCall(node) && !deferToTypes(node, bindings, out)) out.unresolved = true;
  } else {
    collectDynamicCandidate(node, bindings, out);
  }
}

/** A template or concatenation: its pattern (see {@link KeyCandidates.patterns}), else its lead. */
function collectDynamicCandidate(node: Expression, bindings: Bindings, out: KeyCandidates): void {
  if (deferToTypes(node, bindings, out)) return;
  const pattern =
    out.patterns !== undefined && node.type === "TemplateLiteral"
      ? templatePattern(node, bindings)
      : undefined;
  const lead = leadingText(node, bindings);
  if (pattern !== undefined && pattern !== "*") out.patterns?.push(pattern);
  else if (lead.length > 0) out.dynamicPrefixes.push(lead);
  else out.unresolved = true;
}

/** Every key `arg` can be; `withPatterns` collects templates as patterns (see {@link KeyCandidates}). */
function keyCandidates(
  arg: Argument,
  bindings: Bindings,
  withPatterns = false,
  typed = false,
): KeyCandidates {
  const out: KeyCandidates = {
    staticKeys: [],
    dynamicPrefixes: [],
    imports: [],
    ...(withPatterns ? { patterns: [] } : {}),
    unresolved: false,
    ...(typed ? { typed: [] } : {}),
  };
  if (arg.type === "SpreadElement") out.unresolved = true;
  else collectKeyCandidates(arg, bindings, out);
  return out;
}

/** A single static, non-empty key (scope and namespace arguments). */
function extractStaticKey(arg: Argument | undefined, bindings: Bindings): string | undefined {
  if (!arg || arg.type === "SpreadElement") return undefined;
  const key = staticString(arg, bindings);
  return key === undefined || key.length === 0 ? undefined : key;
}

function extractStaticLiterals(
  expr: Expression,
  out: Array<{ text: string; start: number }>,
): void {
  const node = unwrapExpr(expr);
  if (node.type === "Literal" && typeof node.value === "string") {
    out.push({ text: node.value, start: node.start });
    return;
  }
  if (node.type === "TemplateLiteral") {
    if (node.expressions.length === 0) {
      out.push({
        text: node.quasis.map(quasiText).join(""),
        start: node.start,
      });
    } else {
      for (const quasi of node.quasis) {
        const text = quasiText(quasi);
        if (text.length > 0) out.push({ text, start: quasi.start });
      }
    }
    return;
  }
  if (node.type === "ConditionalExpression") {
    extractStaticLiterals(node.consequent, out);
    extractStaticLiterals(node.alternate, out);
    return;
  }
  if (node.type === "LogicalExpression") {
    if (node.operator === "||" || node.operator === "??") {
      extractStaticLiterals(node.left, out);
    }
    extractStaticLiterals(node.right, out);
  }
}

interface IgnoreDirective {
  readonly line: number;
  readonly column: number;
  readonly reason: string | undefined;
  readonly silences: number;
  used: boolean;
}

/**
 * The `typedintl-ignore-next-line` comments of a file, by the line each silences. `has(line)` is
 * asked only when a finding is about to be reported there, and marks the comment used.
 */
class IgnoreLines {
  readonly #byLine = new Map<number, IgnoreDirective>();

  constructor(comments: readonly Comment[], starts: readonly number[]) {
    for (const comment of comments) {
      const match = IGNORE_COMMENT_RE.exec(comment.value);
      if (match === null) continue;
      const start = offsetToLineCol(starts, comment.start);
      const reason = REASON_RE.exec(match[1] ?? "")?.[1]?.trim() ?? "";
      const silences = offsetToLineCol(starts, comment.end).line + 1;
      this.#byLine.set(silences, {
        line: start.line,
        column: start.column,
        reason: HAS_LETTER_RE.test(reason) ? reason : undefined,
        silences,
        used: false,
      });
    }
  }

  /** Whether a comment silences `line`, without marking it used. */
  peek(line: number): boolean {
    return this.#byLine.has(line);
  }

  /** Whether a comment silences `line`; marks it used. */
  has(line: number): boolean {
    const directive = this.#byLine.get(line);
    if (directive === undefined) return false;
    directive.used = true;
    return true;
  }

  /** Every comment, in source order. */
  comments(file: string): SuppressionComment[] {
    return [...this.#byLine.values()].map(({ line, column, reason, silences, used }) => ({
      file,
      line,
      column,
      reason,
      silences,
      used,
    }));
  }
}

export function joinPrefix(prefix: string, key: string): string {
  return prefix.length > 0 ? `${prefix}.${key}` : key;
}

/** The key prefix of an imported namespace, when `arg` is a name a default import binds. */
function namespaceOf(arg: Argument | undefined, bindings: Bindings): string | undefined {
  if (!arg || arg.type === "SpreadElement") return undefined;
  const node = unwrapExpr(arg);
  if (node.type !== "Identifier") return undefined;
  const bound = lookupBinding(bindings, node.name);
  return bound?.kind === "default-import" ? bound.token : undefined;
}

/**
 * The translator of an imported namespace, or of a subtree of it given as a static string
 * (`useTranslations(payouts, "promptPay.qr")`); another subtree argument is not static.
 */
function namespacedTranslator(
  token: string,
  subtree: Argument | undefined,
  bindings: Bindings,
): Binding {
  if (!subtree) return translatorAt(token);
  const path = extractStaticKey(subtree, bindings);
  return path === undefined ? OPAQUE : translatorAt(joinPrefix(token, path));
}

/** `x` of `x.scope(...)`, when `callee` is exactly that member access. */
function scopeMemberObject(callee: Expression): Expression | undefined {
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "scope"
  ) {
    return callee.object;
  }
  return undefined;
}

/**
 * `x.loadNamespace(...)`: the promise `useTranslations(promise)` suspends on (root-scoped for a
 * string namespace, the namespace's translator for an imported one).
 */
function isLoadNamespaceCall(expr: Expression): boolean {
  if (expr.type !== "CallExpression") return false;
  const callee = unwrapExpr(expr.callee);
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "loadNamespace"
  );
}

function propertyName(prop: Extract<ObjectExpression["properties"][number], { type: "Property" }>) {
  if (prop.computed) return undefined;
  if (prop.key.type === "Identifier") return prop.key.name;
  return prop.key.type === "Literal" && typeof prop.key.value === "string"
    ? prop.key.value
    : undefined;
}

/** `getTranslations({ locale, namespace })`: a static `namespace`, else opaque. */
function namespaceOption(options: ObjectExpression, bindings: Bindings): Binding {
  let binding: Binding = ROOT_TRANSLATOR;
  for (const prop of options.properties) {
    // A spread or computed key may set `namespace`.
    if (prop.type === "SpreadElement" || prop.computed) return OPAQUE;
    if (propertyName(prop) !== "namespace") continue;
    const value = unwrapExpr(prop.value);
    if (value.type === "Identifier" && value.name === "undefined") {
      binding = ROOT_TRANSLATOR;
      continue;
    }
    const token = namespaceOf(value, bindings);
    if (token !== undefined) {
      binding = translatorAt(token);
      continue;
    }
    const namespace = staticString(value, bindings);
    binding = namespace === undefined ? OPAQUE : translatorAt(namespace);
  }
  return binding;
}

/**
 * Translator returned by `useTranslations(...)` / `getTranslations(...)`: no argument, a static
 * namespace, an options object or `intl.loadNamespace(...)` resolve; anything else is opaque.
 */
function hookBinding(call: CallExpression, bindings: Bindings): Binding {
  const arg0 = call.arguments[0];
  if (!arg0) return ROOT_TRANSLATOR;
  if (arg0.type === "SpreadElement") return OPAQUE;
  const expr = unwrapExpr(arg0);
  if (expr.type === "ObjectExpression") return namespaceOption(expr, bindings);
  const token = namespaceOf(expr, bindings);
  if (token !== undefined) return namespacedTranslator(token, call.arguments[1], bindings);
  const namespace = staticString(expr, bindings);
  if (namespace !== undefined) return translatorAt(namespace);
  if (expr.type !== "CallExpression" || !isLoadNamespaceCall(expr)) return OPAQUE;
  const loaded = namespaceOf(expr.arguments[0], bindings);
  return loaded === undefined ? ROOT_TRANSLATOR : translatorAt(loaded);
}

/** `messagesOf(<translator>)`: a view keyed below that translator's prefix. */
function messagesBinding(arg: Argument | undefined, bindings: Bindings): Binding | undefined {
  if (!arg || arg.type === "SpreadElement") return undefined;
  const base = translatorBinding(arg, bindings);
  if (base?.kind === "translator") return { kind: "messages", prefix: base.prefix };
  return base?.kind === "opaque" ? OPAQUE : undefined;
}

/**
 * Binding of a call result: a hook, `messagesOf(...)`, `<translator>.scope("a")`,
 * `<translator>.scope(ns)` or `intl.loadNamespace(ns)` with an imported namespace.
 */
function callBinding(call: CallExpression, bindings: Bindings): Binding | undefined {
  const callee = unwrapExpr(call.callee);
  if (callee.type === "Identifier") {
    if (TRANSLATION_HOOKS.has(callee.name) || bindings.translationHooks.has(callee.name)) {
      return hookBinding(call, bindings);
    }
    return callee.name === MESSAGES_OF ? messagesBinding(call.arguments[0], bindings) : undefined;
  }
  if (isLoadNamespaceCall(call)) {
    const token = namespaceOf(call.arguments[0], bindings);
    return token === undefined ? undefined : translatorAt(token);
  }
  const scopeObject = scopeMemberObject(callee);
  if (scopeObject === undefined) return undefined;
  const base = translatorBinding(scopeObject, bindings);
  if (base?.kind !== "translator") return base?.kind === "opaque" ? OPAQUE : undefined;
  // `t.scope(ns)` is the namespace's translator, whatever `t` is scoped to.
  const token = namespaceOf(call.arguments[0], bindings);
  if (token !== undefined) return namespacedTranslator(token, call.arguments[1], bindings);
  const namespace = extractStaticKey(call.arguments[0], bindings);
  if (namespace === undefined) return OPAQUE;
  const prefix = joinPrefix(base.prefix, namespace);
  return base.parameter === true
    ? { kind: "translator", prefix, parameter: true }
    : translatorAt(prefix);
}

/**
 * What `expr` evaluates to when it is a translator or a `messagesOf()` view: `t`, a bound name
 * (hook result, alias, scope, view), `<expr>.t`, a configured `translationFunctions` entry, a hook
 * call, `messagesOf(...)` or `<translator>.scope("a")`, optionally awaited.
 */
function translatorBinding(expr: Expression, bindings: Bindings): Binding | undefined {
  let node = unwrapExpr(expr);
  if (node.type === "AwaitExpression") node = unwrapExpr(node.argument);
  if (node.type === "Identifier") {
    const found = lookupBinding(bindings, node.name);
    if (found !== undefined) {
      return found.kind === "translator" || found.kind === "messages" || found.kind === "opaque"
        ? found
        : undefined;
    }
    return node.name === "t" || bindings.translationFunctions.has(node.name)
      ? ROOT_TRANSLATOR
      : undefined;
  }
  if (node.type === "MemberExpression") {
    if (node.computed) return undefined;
    // `useTranslations("auth").t` keeps the hook's namespace; `intl.t` is the root translator.
    if (node.property.name === "t") return translatorOfObject(node.object, bindings);
    const path = memberPath(node);
    return path !== undefined && bindings.translationFunctions.has(path)
      ? ROOT_TRANSLATOR
      : undefined;
  }
  return node.type === "CallExpression" ? callBinding(node, bindings) : undefined;
}

/**
 * The translator an object's `t` is: the hook's namespace when the object is a hook call (awaited
 * or not), `useTranslations("auth")` or `getTranslations({ namespace })`; the root translator when
 * the object is read at the top of a module (nothing is handed in there), or is an import, a
 * module-level binding or what a typedintl factory made (`intl.t`, `createIntl(…).t`). Any other
 * object (`props.t`, `this.t`, the result of a function that is no hook) holds a translator handed
 * in, whose namespace is the caller's: its keys are not read by type.
 */
function translatorOfObject(object: Expression, bindings: Bindings): Binding {
  let node = unwrapExpr(object);
  if (node.type === "AwaitExpression") node = unwrapExpr(node.argument);
  const base = node.type === "CallExpression" ? callBinding(node, bindings) : undefined;
  if (base?.kind === "translator" || base?.kind === "opaque") return base;
  const root = memberRoot(node);
  // A class field initializer is read at the top too, but its `this.t` is handed in.
  if (root.type === "ThisExpression" || root.type === "Super") return PARAMETER_TRANSLATOR;
  return bindings.scopes.length === 1 || isRootObject(root, bindings)
    ? ROOT_TRANSLATOR
    : PARAMETER_TRANSLATOR;
}

/** The object a member chain starts from (`app` of `app.intl`, `await x` unwrapped). */
function memberRoot(node: Expression): Expression {
  let root = unwrapExpr(node);
  while (root.type === "MemberExpression" && !root.computed) root = unwrapExpr(root.object);
  return root.type === "AwaitExpression" ? unwrapExpr(root.argument) : root;
}

/**
 * `createIntl(…)`, `make(…)` after `import { createIntl as make }`, or `core.createIntl(…)` after
 * `import * as core`, from a typedintl factory source.
 */
function isFactoryCall(node: Expression, bindings: Bindings): boolean {
  if (node.type !== "CallExpression") return false;
  const callee = unwrapExpr(node.callee);
  if (callee.type === "MemberExpression") {
    const object = unwrapExpr(callee.object);
    if (callee.computed || object.type !== "Identifier") return false;
    const module = lookupBinding(bindings, object.name);
    return (
      module?.kind === "module-namespace" &&
      ROOT_FACTORIES.has(callee.property.name) &&
      FACTORY_SOURCE_RE.test(module.source)
    );
  }
  if (callee.type !== "Identifier") return false;
  const bound = lookupBinding(bindings, callee.name);
  return (
    bound?.kind === "import" &&
    ROOT_FACTORIES.has(bound.imported) &&
    FACTORY_SOURCE_RE.test(bound.source)
  );
}

/**
 * Whether `root` (see {@link memberRoot}) holds a root translator: a typedintl factory call, a
 * name bound to what one made, or a name of the module's own (no inner scope hides it).
 */
function isRootObject(root: Expression, bindings: Bindings): boolean {
  if (root.type !== "Identifier") return isFactoryCall(root, bindings);
  const { scopes } = bindings;
  for (let i = scopes.length - 1; i > 0; i--) {
    const found = scopes[i]?.get(root.name);
    if (found !== undefined) return found.kind === "root-object";
  }
  return scopes[0]?.has(root.name) === true || bindings.moduleNames.has(root.name);
}

/**
 * What a declarator binds: a translator or view (see {@link translatorBinding}), a `msg()`
 * descriptor, a `formErrors<…>()` encoder (or an alias of an encoder or import), or a `const`
 * string.
 */
function bindingOfInit(
  init: Expression,
  bindings: Bindings,
  isConst: boolean,
): Binding | undefined {
  const translator = translatorBinding(init, bindings);
  if (translator !== undefined) return translator;
  if (isMsgCall(init)) return DESCRIPTOR;
  const encoder = encoderOfInit(init, bindings);
  if (encoder !== undefined) return encoder;
  if (isConst) {
    const fn = unwrapExpr(init);
    if (fn.type === "ArrowFunctionExpression" || fn.type === "FunctionExpression") {
      return { kind: "function", fn: fn.start };
    }
    const value = staticString(init, bindings);
    if (value !== undefined) return { kind: "literal", value };
  }
  // `const intl = createIntl(…)`, `const app = i18n.intl` (with `i18n` imported, module-level or
  // made by a factory): its `t` is the root translator. A `const` string is a literal first.
  return isRootObject(memberRoot(init), bindings) ? ROOT_OBJECT : undefined;
}

/** The `@typedintl/core/forms` factory whose type argument types an encoder's codes. */
const FORM_ERRORS = "formErrors";

/**
 * `formErrors<…>()` (a new encoder), or a name bound to an encoder, a named import or a parameter
 * that may be handed encoders (an alias).
 */
function encoderOfInit(init: Expression, bindings: Bindings): Binding | undefined {
  const node = unwrapExpr(init);
  if (node.type === "Identifier") {
    const found = lookupBinding(bindings, node.name);
    return found?.kind === "encoder" || found?.kind === "import" || found?.kind === "param"
      ? found
      : undefined;
  }
  if (node.type !== "CallExpression" || calledName(unwrapExpr(node.callee)) !== FORM_ERRORS) {
    return undefined;
  }
  return { kind: "encoder", site: { call: node, namespace: encoderNamespace(node, bindings) } };
}

/**
 * What reading an encoder's catalog type needs: the file's type aliases, and the namespace prefix
 * (a {@link namespaceToken}) of a name a default import binds, type-only ones included.
 */
interface TypeContext {
  readonly aliases: ReadonlyMap<string, TSType>;
  readonly namespaceOf: (name: string) => string | undefined;
}

/**
 * The key prefix of `formErrors(checkout)` or `formErrors(checkout, "payment")`: the namespace's,
 * and the sub-path when it is static (`undefined` otherwise, so the encoder is not static).
 */
function encoderNamespace(call: CallExpression, bindings: Bindings): string | undefined {
  const [namespace, subPath] = call.arguments;
  const token = namespaceOf(namespace, bindings);
  if (token === undefined || subPath === undefined) return token;
  const path = extractStaticKey(subPath, bindings);
  return path === undefined ? undefined : joinPrefix(token, path);
}

/** Deepest chain of type aliases followed when reading an encoder's catalog type. */
const MAX_TYPE_ALIAS_DEPTH = 8;

/** The text of a string literal type (`"error.form"`). */
function literalTypeText(type: TSType): string | undefined {
  if (type.type !== "TSLiteralType" || type.literal.type !== "Literal") return undefined;
  const { value } = type.literal;
  return typeof value === "string" ? value : undefined;
}

/** The last name of a type reference (`LookupPath` in `LookupPath<…>` or `core.LookupPath<…>`). */
function typeRefName(type: Extract<TSType, { type: "TSTypeReference" }>): string | undefined {
  const { typeName } = type;
  if (typeName.type === "Identifier") return typeName.name;
  return typeName.type === "TSQualifiedName" ? typeName.right.name : undefined;
}

/**
 * The key prefix of a catalog type: as {@link typePrefix}, except that a reference to a type the
 * file does not alias (`CatalogContract`, `RegisteredCatalog<unknown>`) is the root catalog. Used
 * where the API takes a whole catalog: `LookupPath`'s first argument, an indexed access's object.
 */
function catalogTypePrefix(type: TSType, types: TypeContext, depth: number): string | undefined {
  if (type.type === "TSTypeReference") {
    const name = typeRefName(type);
    const isAlias =
      type.typeName.type === "Identifier" && name !== undefined && types.aliases.has(name);
    if (!isAlias && name !== "LookupPath" && name !== "WordsOf") return "";
  }
  return typePrefix(type, types, depth);
}

/**
 * `typeof en.a.b` is `"a.b"`: the first name is the whole catalog (`typeof en` is the root), unless
 * it is a default import, maybe type-only (`typeof checkout` is that namespace's prefix).
 */
function typeQueryPrefix(
  type: Extract<TSType, { type: "TSTypeQuery" }>,
  types: TypeContext,
): string | undefined {
  if (type.typeArguments !== null) return undefined;
  const segments: string[] = [];
  let name = type.exprName;
  while (name.type === "TSQualifiedName") {
    segments.unshift(name.right.name);
    name = name.left;
  }
  if (name.type !== "Identifier") return undefined;
  const root = types.namespaceOf(name.name);
  if (root === undefined) return segments.join(".");
  return segments.length === 0 ? root : joinPrefix(root, segments.join("."));
}

/** `LookupPath<Catalog, "a.b">`: the catalog's prefix, then `a.b`. */
function lookupPathPrefix(
  params: readonly TSType[],
  types: TypeContext,
  depth: number,
): string | undefined {
  const [catalog, path, ...rest] = params;
  const namespace = path === undefined ? undefined : literalTypeText(path);
  if (catalog === undefined || namespace === undefined || rest.length > 0) return undefined;
  const base = catalogTypePrefix(catalog, types, depth + 1);
  if (base === undefined || namespace.length === 0) return base;
  return joinPrefix(base, namespace);
}

/** `LookupPath<Catalog, "a.b">` is `"a.b"`; another reference is followed when it names a type alias. */
function typeReferencePrefix(
  type: Extract<TSType, { type: "TSTypeReference" }>,
  types: TypeContext,
  depth: number,
): string | undefined {
  const name = typeRefName(type);
  const params = type.typeArguments?.params ?? [];
  if (name === "LookupPath") return lookupPathPrefix(params, types, depth);
  // `WordsOf<typeof checkout>`: the words of a namespace are the namespace's keys.
  if (name === "WordsOf") {
    const [words, ...rest] = params;
    return words === undefined || rest.length > 0 ? undefined : typePrefix(words, types, depth + 1);
  }
  const isPlainName = type.typeName.type === "Identifier" && type.typeArguments === null;
  const alias = isPlainName && name !== undefined ? types.aliases.get(name) : undefined;
  return alias === undefined ? undefined : typePrefix(alias, types, depth + 1);
}

/**
 * The key prefix of an encoder's catalog type: `LookupPath<Catalog, "a.b">` is `"a.b"`,
 * `typeof en.a.b` is `"a.b"` (`typeof en` is the root), `Catalog["a"]["b"]` is `"a.b"`, and a type
 * alias declared in the file is followed. Anything else is `undefined`: not static.
 */
function typePrefix(type: TSType, types: TypeContext, depth: number): string | undefined {
  if (depth > MAX_TYPE_ALIAS_DEPTH) return undefined;
  if (type.type === "TSParenthesizedType") return typePrefix(type.typeAnnotation, types, depth);
  if (type.type === "TSTypeQuery") return typeQueryPrefix(type, types);
  if (type.type === "TSTypeReference") return typeReferencePrefix(type, types, depth);
  if (type.type !== "TSIndexedAccessType") return undefined;
  const segment = literalTypeText(type.indexType);
  if (segment === undefined || segment.length === 0) return undefined;
  const base = catalogTypePrefix(type.objectType, types, depth + 1);
  return base === undefined ? undefined : joinPrefix(base, segment);
}

/** `a.b.c` for an identifier / non-computed member chain, else `undefined`. */
function memberPath(expr: Expression): string | undefined {
  const node = unwrapExpr(expr);
  if (node.type === "Identifier") return node.name;
  if (node.type === "ThisExpression") return "this";
  if (node.type !== "MemberExpression" || node.computed) return undefined;
  const objectPath = memberPath(node.object);
  return objectPath === undefined ? undefined : `${objectPath}.${node.property.name}`;
}

type TranslatorBinding = Extract<Binding, { kind: "translator" }>;

/** The translator `expr` is, when it is a translation function (see {@link translatorBinding}). */
function calleeTranslator(expr: Expression, bindings: Bindings): TranslatorBinding | undefined {
  const binding = translatorBinding(expr, bindings);
  return binding?.kind === "translator" ? binding : undefined;
}

/** Key prefix when `expr` is a translation function (see {@link translatorBinding}). */
function resolveCalleePrefix(expr: Expression, bindings: Bindings): string | undefined {
  return calleeTranslator(expr, bindings)?.prefix;
}

function isAstNode(val: unknown): val is Node {
  return isObj(val) && typeof val["type"] === "string";
}

interface ScanState {
  readonly file: string;
  readonly source: string;
  readonly starts: readonly number[];
  readonly ignoreLines: IgnoreLines;
  readonly skipUiSinks: boolean;
  readonly allowedSet: ReadonlySet<string>;
  readonly ignoreComponents: ReadonlySet<string>;
  readonly references: ExtractedKeyRef[];
  readonly dynamicPrefixes: Set<string>;
  readonly dynamicPatterns: Set<string>;
  readonly dynamicKeys: DynamicKeyFinding[];
  /** Key arguments left to the type checker; `undefined` when the scan resolves all it can. */
  readonly typedKeys: TypedKeyRequest[] | undefined;
  readonly hardcodedTexts: HardcodedTextFinding[];
  readonly zodMessages: HardcodedTextFinding[];
  readonly zodCheckParams: ZodCheckParamsFinding[];
  readonly translatorEscapes: TranslatorEscapeFinding[];
  readonly spaceJoins: SpaceJoinFinding[];
  /**
   * Arguments of calls to typedintl's own form helpers (and the property values of the object
   * literals among them): a translator there is no escape.
   */
  readonly helperArguments: WeakSet<Node>;
  /** Names ever bound to a translator in this file: the cheap test before a scope lookup. */
  readonly translatorNames: Set<string>;
  readonly scopes: Map<string, Binding>[];
  readonly translationFunctions: ReadonlySet<string>;
  /** The configured hooks, and the names this file imports a hook as (`useTranslations as useT`). */
  readonly translationHooks: Set<string>;
  readonly moduleNames: ReadonlySet<string>;
  /** The file mentions `messagesOf`: only then are member reads checked for views. */
  readonly usesMessagesOf: boolean;
  /** The file may build zod schemas (and is not a test): only then are calls checked for messages. */
  readonly usesZod: boolean;
  /** Local names of the zod namespace: `z`, and what `import * as zod` or `{ z as v }` binds. */
  readonly zodNames: Set<string>;
  /** Functions imported by name from zod (`import { email } from "zod/mini"`), by local name. */
  readonly zodFunctions: Map<string, string>;
  /** Names ever bound to a zod schema (`const name = z.string()`), in any scope. */
  readonly zodSchemas: Set<string>;
  /** Names ever bound to an encoder or a named import: the cheap test before a scope lookup. */
  readonly encoderNames: Set<string>;
  /** `formErrors<…>()` calls bound to a name. */
  readonly encoderSites: Set<EncoderSite>;
  /** Calls through local encoders, recorded once the encoders' prefixes are read. */
  readonly encoderCalls: EncoderCall[];
  /** Default imports that are type-only (`import type checkout from …`), as namespace prefixes. */
  readonly typeNamespaces: Map<string, string>;
  /** Type aliases declared in the file (`type Form = LookupPath<Catalog, "form">`). */
  readonly typeAliases: Map<string, TSType>;
  /** Names the file exports without a `from` clause, with the local each one exports. */
  readonly exportedLocals: { readonly name: string; readonly local: string }[];
  readonly reExports: ModuleReExport[];
  readonly encoderCodes: EncoderCodeUse[];
  /** Start offsets of the functions bound to a name: their parameters may be handed encoders. */
  readonly namedFunctions: Set<number>;
  /**
   * The functions (by start offset) that define a configured translation hook: their own
   * `useTranslations(namespace)` forwards a parameter, and their callers' namespaces are checked.
   */
  readonly hookFunctions: Set<number>;
  /** Named functions that pass codes to a parameter, or pass a parameter on to a function. */
  readonly encoderFunctions: Set<number>;
  /** Encoders passed to functions, resolved once the file is walked. */
  readonly pendingArguments: PendingArgument[];
  /** Module specifiers of value imports, re-exports and `import("…")`, where they are written. */
  readonly imports: ImportSite[];
  /** Names ever bound by a default import: the cheap test before a scope lookup. */
  readonly defaultImports: Set<string>;
  readonly namespaceArguments: NamespaceArgument[];
  readonly importReads: ImportRead[];
  ignoredComponentDepth: number;
}

/**
 * An encoder passed to a function, as seen during the walk: a local encoder's prefix is read once
 * the file is walked, and a callee not bound yet may be a function declared below (`name`).
 */
interface PendingArgument {
  readonly callee: EncoderArgument["callee"] | { readonly kind: "name"; readonly name: string };
  readonly param: number;
  readonly encoder: EncoderRef | { readonly kind: "site"; readonly site: EncoderSite };
}

/** A call through a local encoder: its codes, kept until the encoder's prefix is known. */
interface EncoderCall {
  readonly site: EncoderSite;
  readonly call: CallExpression;
  readonly candidates: KeyCandidates;
  readonly params: readonly string[] | undefined;
}

interface KeyRefInput {
  readonly kind: KeyRefKind;
  readonly key: string;
  readonly offset: number;
  readonly matchValue?: string | undefined;
  readonly params?: readonly string[] | undefined;
}

function pushReference(state: ScanState, ref: KeyRefInput): void {
  const loc = offsetToLineCol(state.starts, ref.offset);
  state.references.push({
    kind: ref.kind,
    key: ref.key,
    ...(ref.matchValue === undefined ? {} : { matchValue: ref.matchValue }),
    ...(ref.params === undefined ? {} : { params: ref.params }),
    file: state.file,
    line: loc.line,
    column: loc.column,
  });
}

function pushHardcoded(state: ScanState, raw: string, offset: number): void {
  const text = isReportableStaticWording(raw, state.allowedSet);
  if (text === undefined || text.length === 0) return;
  const loc = offsetToLineCol(state.starts, offset);
  if (state.ignoreLines.has(loc.line)) return;
  state.hardcodedTexts.push({ text, file: state.file, line: loc.line, column: loc.column });
}

function pushStaticLiterals(state: ScanState, expr: Expression): void {
  const literals: Array<{ text: string; start: number }> = [];
  extractStaticLiterals(expr, literals);
  for (const lit of literals) pushHardcoded(state, lit.text, lit.start);
}

const MAX_EXPRESSION_LENGTH = 60;

/**
 * A call whose key cannot be resolved; `undefined` on a `typedintl-ignore-next-line` line. A call
 * over several lines is silenced by a comment above its first line or above its key's (`key`).
 * With `deferred` (a key the types may still resolve), such a line gives a `suppressed` finding
 * and the comment counts as used only if the key stays unresolved.
 */
function dynamicKeyFinding(
  state: ScanState,
  node: Node,
  reason: DynamicKeyFinding["reason"],
  { deferred = false, key }: { readonly deferred?: boolean; readonly key?: Node | undefined } = {},
): DynamicKeyFinding | undefined {
  const loc = offsetToLineCol(state.starts, node.start);
  const keyLine = key === undefined ? loc.line : offsetToLineCol(state.starts, key.start).line;
  const silenced = [loc.line, keyLine].find((line) => state.ignoreLines.peek(line));
  if (silenced !== undefined && !deferred) {
    state.ignoreLines.has(silenced);
    return undefined;
  }
  const source = state.source.slice(node.start, node.end).replaceAll(MULTI_WS_RE, " ");
  const expression =
    source.length > MAX_EXPRESSION_LENGTH
      ? `${source.slice(0, MAX_EXPRESSION_LENGTH - 1)}…`
      : source;
  const finding = { reason, expression, file: state.file, line: loc.line, column: loc.column };
  return silenced === undefined ? finding : { ...finding, suppressed: silenced };
}

/** Report a call whose key cannot be resolved (`typedintl-ignore-next-line` silences it). */
function pushDynamicKey(
  state: ScanState,
  node: Node,
  reason: DynamicKeyFinding["reason"],
  key?: Node,
): void {
  const finding = dynamicKeyFinding(state, node, reason, { key });
  if (finding !== undefined) state.dynamicKeys.push(finding);
}

/** Where a key argument is, and how to read it (see {@link resolveKeyArg}). */
interface KeyArgRef extends Pick<KeyRefInput, "kind" | "offset" | "matchValue"> {
  /**
   * `false` through a translator handed in as a parameter, whose namespace is the caller's: keys
   * built from variables are not left to the types. Default `true`.
   */
  readonly byType?: boolean | undefined;
}

/**
 * Static keys the first argument of `call` can be, joined to `prefix`. Dynamic prefixes are
 * recorded, and an argument with no static key or prefix is reported as a dynamic key.
 */
function resolveKeyArg(
  state: ScanState,
  call: CallExpression,
  prefix: string,
  ref: KeyArgRef,
): string[] {
  const arg0 = call.arguments[0];
  if (!arg0) return [];
  const candidates = keyCandidates(
    arg0,
    state,
    hasNamespaceToken(prefix),
    ref.byType !== false && state.typedKeys !== undefined,
  );
  if (candidates.typed !== undefined && candidates.typed.length > 0) {
    const loc = offsetToLineCol(state.starts, ref.offset);
    const finding = dynamicKeyFinding(state, call, "key", { deferred: true, key: arg0 });
    const asserted = isAsserted(arg0);
    for (const branch of candidates.typed) {
      state.typedKeys?.push({
        prefix,
        parts: branch.parts,
        patterns: branch.patterns,
        ref: {
          kind: ref.kind,
          ...(ref.matchValue === undefined ? {} : { matchValue: ref.matchValue }),
          file: state.file,
          line: loc.line,
          column: loc.column,
          ...(asserted ? { asserted: true } : {}),
        },
        ...(finding === undefined ? {} : { finding }),
      });
    }
  }
  for (const dynamicPrefix of candidates.dynamicPrefixes) {
    state.dynamicPrefixes.add(joinPrefix(prefix, dynamicPrefix));
  }
  for (const pattern of candidates.patterns ?? []) {
    state.dynamicPatterns.add(joinPrefix(prefix, pattern));
  }
  // Imported constants are followed for encoder codes only.
  if (candidates.unresolved || candidates.imports.length > 0) {
    pushDynamicKey(state, call, "key", arg0);
  }
  return candidates.staticKeys
    .filter((key) => key.length > 0)
    .map((key) => joinPrefix(prefix, key));
}

function isMsgCall(arg: Argument | undefined): boolean {
  if (!arg || arg.type === "SpreadElement") return false;
  const unwrapped = unwrapExpr(arg);
  if (unwrapped.type !== "CallExpression") return false;
  const innerCallee = unwrapExpr(unwrapped.callee);
  return innerCallee.type === "Identifier" && innerCallee.name === "msg";
}

function matchLiteralOf(arg: Argument | undefined): string | undefined {
  if (!arg || arg.type === "SpreadElement") return undefined;
  const unwrapped = unwrapExpr(arg);
  return unwrapped.type === "Literal" && typeof unwrapped.value === "string"
    ? unwrapped.value
    : undefined;
}

/** Keys of a plain object literal; `undefined` when a spread or computed key hides some. */
function objectLiteralKeys(expr: ObjectExpression): readonly string[] | undefined {
  const names: string[] = [];
  for (const prop of expr.properties) {
    if (prop.type !== "Property" || prop.computed) return undefined;
    const { key } = prop;
    if (key.type === "Identifier") names.push(key.name);
    else if (key.type === "Literal" && typeof key.value === "string") names.push(key.value);
    else return undefined;
  }
  return names;
}

/** Statically known param names of a params argument (`[]` when it is absent). */
function staticParamNames(arg: Argument | undefined): readonly string[] | undefined {
  if (!arg) return [];
  if (arg.type === "SpreadElement") return undefined;
  const expr = unwrapExpr(arg);
  return expr.type === "ObjectExpression" ? objectLiteralKeys(expr) : undefined;
}

/** `t(...)`, `scopedT(...)` or `t.scope("a")(...)`, through `translator`. */
function recordDirectCall(
  state: ScanState,
  node: CallExpression,
  translator: TranslatorBinding,
): void {
  const arg0 = node.arguments[0];
  // Avoid double-recording t(msg(...))
  if (isMsgCall(arg0)) return;
  const offset = (arg0 ?? node).start;
  const byType = translator.parameter !== true;
  const keys = resolveKeyArg(state, node, translator.prefix, { kind: "key", offset, byType });
  if (keys.length === 0) return;
  const params = node.arguments.length > 2 ? undefined : staticParamNames(node.arguments[1]);
  for (const key of keys) pushReference(state, { kind: "key", key, offset, params });
}

const MEMBER_KEY_METHODS = new Map<string, KeyRefKind>([
  ["list", "list"],
  ["map", "map"],
  ["match", "match"],
  ["scope", "scope"],
]);

/** `t.list(...)`, `t.map(...)`, `t.match(...)` and `t.scope(...)`. */
function recordMemberCall(
  state: ScanState,
  node: CallExpression,
  callee: Extract<Expression, { type: "MemberExpression" }>,
): void {
  if (callee.computed || callee.property.type !== "Identifier") return;
  const method = callee.property.name;
  const kind = MEMBER_KEY_METHODS.get(method);
  if (kind === undefined) return;
  const base = calleeTranslator(callee.object, state);
  if (base === undefined) return;
  // `t.scope(ns)` is a translator for an imported namespace (as `useTranslations(ns)`), no key.
  if (kind === "scope" && namespaceOf(node.arguments[0], state) !== undefined) return;
  const offset = (node.arguments[0] ?? node).start;
  const matchValue = kind === "match" ? matchLiteralOf(node.arguments[1]) : undefined;
  const ref = { kind, offset, matchValue, byType: base.parameter !== true };
  for (const key of resolveKeyArg(state, node, base.prefix, ref)) {
    pushReference(state, { kind, key, offset, matchValue });
  }
}

/** A `messagesOf()` view member chain: the view's prefix plus the static segments read. */
interface ViewPath {
  readonly key: string;
  /** A computed segment is dynamic (`m.errors[code]`): `key` is only a prefix. */
  readonly dynamic: boolean;
}

/** `m.a.b` (or `messagesOf(t).a.b`) when its root is a `messagesOf()` view. */
function viewPath(state: ScanState, expr: Expression): ViewPath | undefined {
  const walked = walkSelectorMembers(expr);
  if (!walked) return undefined;
  const { root } = walked;
  if (root.type !== "Identifier" && root.type !== "CallExpression") return undefined;
  const binding = translatorBinding(root, state);
  if (binding?.kind !== "messages") return undefined;
  return {
    key: [binding.prefix, ...walked.segments].filter((part) => part.length > 0).join("."),
    dynamic: walked.hasDynamicSegment,
  };
}

function recordDynamicViewPath(state: ScanState, node: Node, path: ViewPath): void {
  if (path.key.length > 0) state.dynamicPrefixes.add(`${path.key}.`);
  else pushDynamicKey(state, node, "key");
}

/**
 * The reference a view call makes. As in `messagesOf`: a string or number first argument is a
 * `t.match()` value, anything else is params for `t()`; an argument that may be either is a
 * `"message"` reference.
 */
function viewCallRef(call: CallExpression, key: string): KeyRefInput {
  const offset = call.start;
  const arg0 = call.arguments[0];
  if (!arg0) return { kind: "key", key, offset, params: [] };
  if (arg0.type !== "SpreadElement") {
    const expr = unwrapExpr(arg0);
    if (expr.type === "ObjectExpression") {
      return { kind: "key", key, offset, params: objectLiteralKeys(expr) };
    }
    if (
      expr.type === "Literal" &&
      (typeof expr.value === "string" || typeof expr.value === "number")
    ) {
      return { kind: "match", key, offset, matchValue: String(expr.value) };
    }
    // Only `t.match()` takes a second argument.
    if (call.arguments.length > 1) return { kind: "match", key, offset };
  }
  return { kind: "message", key, offset };
}

/** `m.home.title()`, `m.greeting({ name })`, `m.status(404)` on a `messagesOf()` view. */
function recordViewCall(
  state: ScanState,
  node: CallExpression,
  callee: Extract<Expression, { type: "MemberExpression" }>,
): boolean {
  const path = viewPath(state, callee);
  if (path === undefined) return false;
  if (path.dynamic) recordDynamicViewPath(state, node, path);
  else pushReference(state, viewCallRef(node, path.key));
  return true;
}

/** A view node read without a call (`<Menu labels={m.nav} />`): uses it and everything below. */
function recordViewRead(state: ScanState, node: Extract<Node, { type: "MemberExpression" }>): void {
  const path = viewPath(state, node);
  if (path === undefined) return;
  if (path.dynamic) recordDynamicViewPath(state, node, path);
  else pushReference(state, { kind: "message", key: path.key, offset: node.start });
}

/**
 * `useTranslations(ns)` / `getTranslations({ namespace })` with a namespace that is not static, or
 * an imported namespace with a subtree that is not (a dynamic key, not a dynamic namespace).
 */
function reportOpaqueHook(state: ScanState, node: CallExpression): void {
  if (hookBinding(node, state).kind !== "opaque") return;
  const imported = namespaceOf(node.arguments[0], state) !== undefined;
  pushDynamicKey(state, node, imported ? "key" : "namespace");
}

/**
 * What a namespace argument is (see {@link NamespaceArgument}); `undefined` for `undefined` and
 * for the namespace parameter a translation hook forwards.
 */
function classifyNamespace(
  state: ScanState,
  arg: Argument,
): Pick<NamespaceArgument, "kind" | "source"> | undefined {
  if (arg.type === "SpreadElement") return { kind: "other" };
  const node = unwrapExpr(arg);
  if (node.type === "Identifier") {
    if (node.name === "undefined") return undefined;
    const bound = lookupBinding(state, node.name);
    if (bound?.kind === "default-import") return { kind: "import", source: bound.source };
    // A translation hook forwarding its namespace parameter: its callers pass the namespace.
    if (bound?.kind === "param" && state.hookFunctions.has(bound.fn)) return undefined;
    if (bound?.kind === "param" || (bound?.kind === "shadow" && bound.parameter === true)) {
      return { kind: "parameter" };
    }
  }
  return staticString(node, state) === undefined ? { kind: "other" } : { kind: "string" };
}

/**
 * Record a namespace argument. A parameter forwarded to a call that only loads (`loadNamespace`,
 * `preload`) is left alone: no keys are read through it, and the caller picks the namespace.
 */
function pushNamespaceArgument(
  state: ScanState,
  arg: Argument | null | undefined,
  loads = false,
): void {
  if (!arg) return;
  const found = classifyNamespace(state, arg);
  if (found === undefined || (loads && found.kind === "parameter")) return;
  const at = dynamicKeyFinding(state, arg, "namespace");
  if (at === undefined) return;
  state.namespaceArguments.push({
    kind: found.kind,
    ...(found.source === undefined ? {} : { source: found.source }),
    expression: at.expression,
    file: at.file,
    line: at.line,
    column: at.column,
  });
}

/** The value of a static `namespace` property of an options object. */
function namespaceProperty(arg: Argument | undefined): Expression | undefined {
  if (!arg || arg.type === "SpreadElement") return undefined;
  const options = unwrapExpr(arg);
  if (options.type !== "ObjectExpression") return undefined;
  for (const prop of options.properties) {
    if (prop.type === "Property" && propertyName(prop) === "namespace") return prop.value;
  }
  return undefined;
}

/** The root of a member chain is a name an import binds (`locales.checkout`, a barrel). */
function isImportMember(state: ScanState, arg: Argument | undefined): boolean {
  if (!arg || arg.type === "SpreadElement") return false;
  let node = unwrapExpr(arg);
  if (node.type === "Identifier") return lookupBinding(state, node.name)?.kind === "import";
  while (node.type === "MemberExpression") node = unwrapExpr(node.object);
  if (node.type !== "Identifier") return false;
  const kind = lookupBinding(state, node.name)?.kind;
  return kind === "import" || kind === "default-import";
}

/** Functions that take a namespace first, besides the translation hooks. */
const NAMESPACE_FUNCTIONS: ReadonlySet<string> = new Set(["formErrors"]);

/**
 * The namespace of a hook call: its first argument, or the `namespace` of an options object; none
 * for `useTranslations(intl.loadNamespace(ns))`, whose call is recorded itself.
 */
function recordHookNamespace(state: ScanState, arg0: Argument | undefined): void {
  if (arg0 === undefined) return;
  if (arg0.type === "SpreadElement") {
    pushNamespaceArgument(state, arg0);
    return;
  }
  const value = unwrapExpr(arg0);
  if (isLoadNamespaceCall(value)) return;
  if (value.type === "ObjectExpression") pushNamespaceArgument(state, namespaceProperty(value));
  else pushNamespaceArgument(state, arg0);
}

/** `bindErrors(registry, { namespace })`: one namespace, or a list of them tried in order. */
function recordErrorNamespaces(state: ScanState, namespace: Expression | undefined): void {
  const value = namespace === undefined ? undefined : unwrapExpr(namespace);
  if (value?.type !== "ArrayExpression") {
    pushNamespaceArgument(state, namespace);
    return;
  }
  for (const element of value.elements) pushNamespaceArgument(state, element);
}

/** The namespace arguments of a call (see {@link NamespaceArgument}). */
function recordNamespaceArguments(
  state: ScanState,
  node: CallExpression,
  callee: Expression,
): void {
  const [arg0, arg1] = node.arguments;
  if (callee.type === "Identifier") {
    const { name } = callee;
    if (TRANSLATION_HOOKS.has(name) || state.translationHooks.has(name)) {
      recordHookNamespace(state, arg0);
    } else if (NAMESPACE_FUNCTIONS.has(name)) {
      pushNamespaceArgument(state, arg0);
    } else if (name === "bindErrors") {
      recordErrorNamespaces(state, namespaceProperty(arg1));
    } else if (name === "bundledWords") {
      pushNamespaceArgument(state, arg0);
      // It hands over every word as data: all of them are used.
      const namespace = namespaceOf(arg0, state);
      if (namespace !== undefined) state.dynamicPrefixes.add(`${namespace}.`);
    }
    return;
  }
  if (callee.type === "MemberExpression" && !callee.computed) {
    recordMethodNamespace(state, callee, arg0, arg1);
  }
}

/** `intl.loadNamespace(ns)`, `namespaces.preload(locale, [ns])` and `t.scope(ns)`. */
function recordMethodNamespace(
  state: ScanState,
  callee: Extract<Expression, { type: "MemberExpression" }>,
  arg0: Argument | undefined,
  arg1: Argument | undefined,
): void {
  if (callee.computed) return;
  const method = callee.property.name;
  if (method === "loadNamespace") pushNamespaceArgument(state, arg0, true);
  else if (method === "preload" && arg1?.type === "ArrayExpression") {
    for (const element of arg1.elements) pushNamespaceArgument(state, element, true);
  } else if (
    method === "scope" &&
    (namespaceOf(arg0, state) !== undefined || isImportMember(state, arg0)) &&
    resolveCalleePrefix(callee.object, state) !== undefined
  ) {
    pushNamespaceArgument(state, arg0);
  }
}

/** `checkout.title`: a property read off a default import (words read off a namespace, maybe). */
function recordImportRead(
  state: ScanState,
  node: Extract<Node, { type: "MemberExpression" }>,
  parent: Node | undefined,
): void {
  const object = unwrapExpr(node.object);
  if (object.type !== "Identifier" || !state.defaultImports.has(object.name)) return;
  // A method call (`i18n.t(…)` on a default-imported instance) reads no words.
  if (parent?.type === "CallExpression" && parent.callee === node) return;
  const bound = lookupBinding(state, object.name);
  if (bound?.kind !== "default-import") return;
  const at = dynamicKeyFinding(state, node, "key");
  if (at === undefined) return;
  const { expression, file, line, column } = at;
  state.importReads.push({ source: bound.source, expression, file, line, column });
}

/** Form error descriptors whose first argument, when a static string, is a full catalog key. */
const ERROR_DESCRIPTORS: ReadonlySet<string> = new Set(["tiError"]);

function recordErrorDescriptor(state: ScanState, node: CallExpression): void {
  const arg0 = node.arguments[0];
  if (!arg0 || arg0.type === "SpreadElement") return;
  const key = staticString(unwrapExpr(arg0), state);
  if (key !== undefined && key.length > 0) {
    pushReference(state, { kind: "key", key, offset: arg0.start });
  }
}

function recordKeyCall(state: ScanState, node: CallExpression): void {
  const callee = unwrapExpr(node.callee);
  if (state.encoderNames.size > 0) recordEncoderArguments(state, node, callee);
  recordNamespaceArguments(state, node, callee);

  if (callee.type === "Identifier") {
    // msg(...)
    if (callee.name === "msg") {
      const offset = (node.arguments[0] ?? node).start;
      for (const key of resolveKeyArg(state, node, "", { kind: "key", offset })) {
        pushReference(state, { kind: "key", key, offset });
      }
      return;
    }
    // tiError("key"): a full key. A registry call (`tiError(registry,
    // code)`) or a code that is not static is no catalog key, so it is left alone.
    if (ERROR_DESCRIPTORS.has(callee.name)) {
      recordErrorDescriptor(state, node);
      return;
    }
    if (TRANSLATION_HOOKS.has(callee.name)) {
      reportOpaqueHook(state, node);
      return;
    }
    if (state.encoderNames.has(callee.name) && recordEncoderCall(state, node, callee.name, true)) {
      return;
    }
  }

  const translator = calleeTranslator(callee, state);
  if (translator !== undefined) {
    recordDirectCall(state, node, translator);
    return;
  }
  if (callee.type !== "MemberExpression") return;
  if (state.usesMessagesOf && recordViewCall(state, node, callee)) return;
  if (recordEncoderMethodCall(state, node, callee)) return;
  recordMemberCall(state, node, callee);
}

/** Encoder methods whose first argument is a code: `error.rendered(code, shape)`, `error.raw(code, values)`. */
const ENCODER_METHODS: ReadonlySet<string> = new Set(["rendered", "raw"]);

/** `error.rendered("code", shape)` / `error.raw("code", values)` on an encoder or a named import. */
function recordEncoderMethodCall(
  state: ScanState,
  node: CallExpression,
  callee: Extract<Expression, { type: "MemberExpression" }>,
): boolean {
  if (callee.computed || !ENCODER_METHODS.has(callee.property.name)) return false;
  const object = unwrapExpr(callee.object);
  return (
    object.type === "Identifier" &&
    state.encoderNames.has(object.name) &&
    recordEncoderCall(state, node, object.name, false)
  );
}

/** A code an imported call may pass (`required`, `password.too_short`), or the lead of one. */
const ENCODER_CODE_RE = /^[\w$-]+(?:\.[\w$-]+)*$/u;
const ENCODER_CODE_LEAD_RE = /^[\w$.-]+$/u;

/**
 * A call through `name` when it is bound to an encoder (`direct`: `error(code, params)`, else a
 * `rendered` / `raw` method), a named import or a named function's parameter. A local encoder's
 * codes wait for its prefix; the code-shaped arguments of the others are kept for `check` to match
 * with the encoders other files export or pass to the function.
 */
function recordEncoderCall(
  state: ScanState,
  call: CallExpression,
  name: string,
  direct: boolean,
): boolean {
  const binding = lookupBinding(state, name);
  if (binding?.kind !== "encoder" && binding?.kind !== "import" && binding?.kind !== "param") {
    return false;
  }
  const arg0 = call.arguments[0];
  if (!arg0) return true;
  const candidates = keyCandidates(arg0, state);
  // A direct call passes the message's params; `rendered` and `raw` pass other values.
  const params =
    direct && call.arguments.length <= 2 ? staticParamNames(call.arguments[1]) : undefined;
  if (binding.kind === "encoder") {
    state.encoderCalls.push({ site: binding.site, call, candidates, params });
    return true;
  }
  const codes = deferredCodes(candidates, binding.kind === "param");
  if (codes.length === 0) return true;
  if (binding.kind === "param") state.encoderFunctions.add(binding.fn);
  pushEncoderCodes(state, call, { encoder: binding, codes, params });
  return true;
}

/**
 * The codes `candidates` hold for an encoder only `check` resolves: code-shaped static keys and
 * leads, imported constants, and (`withUnresolved`) an argument that resolves to none of them.
 * Through an import that is no encoder, such an argument is no code: only a parameter reports it,
 * once an encoder is passed to it.
 */
function deferredCodes(candidates: KeyCandidates, withUnresolved: boolean): EncoderCode[] {
  const codes: EncoderCode[] = [];
  for (const code of candidates.staticKeys) {
    if (ENCODER_CODE_RE.test(code)) codes.push({ kind: "static", code });
  }
  for (const code of candidates.dynamicPrefixes) {
    if (ENCODER_CODE_LEAD_RE.test(code)) codes.push({ kind: "lead", code });
  }
  for (const { source, imported } of candidates.imports) {
    codes.push({ kind: "const", source, imported });
  }
  if (withUnresolved && candidates.unresolved) codes.push({ kind: "unresolved" });
  return codes;
}

const mayStayUnresolved = (code: EncoderCode): boolean =>
  code.kind === "const" || code.kind === "unresolved";

/** Codes of one call, passed to an encoder only `check` resolves. */
interface DeferredCodes {
  readonly encoder: EncoderRef;
  readonly codes: readonly EncoderCode[];
  readonly params: readonly string[] | undefined;
}

/** Keep the codes of `call` for `check`, which resolves them once it knows the encoder. */
function pushEncoderCodes(
  state: ScanState,
  call: CallExpression,
  { encoder, codes, params }: DeferredCodes,
): void {
  const loc = offsetToLineCol(state.starts, (call.arguments[0] ?? call).start);
  const finding = codes.some((code) => mayStayUnresolved(code))
    ? dynamicKeyFinding(state, call, "key")
    : undefined;
  for (const code of codes) {
    const unresolved = mayStayUnresolved(code) ? finding : undefined;
    state.encoderCodes.push({
      encoder,
      code,
      ...(code.kind === "lead" || params === undefined ? {} : { params }),
      ...(unresolved === undefined ? {} : { unresolved }),
      file: state.file,
      ...loc,
    });
  }
}

/**
 * Encoders passed as plain arguments (`fields(error)`) to a named function of the file or a named
 * import: the codes that function passes to the matching parameter use the encoder.
 */
function recordEncoderArguments(state: ScanState, call: CallExpression, callee: Expression): void {
  let target: PendingArgument["callee"] | null | undefined;
  for (const [param, arg] of call.arguments.entries()) {
    if (arg.type !== "Identifier" || !state.encoderNames.has(arg.name)) continue;
    const bound = lookupBinding(state, arg.name);
    let encoder: PendingArgument["encoder"];
    if (bound?.kind === "encoder") encoder = { kind: "site", site: bound.site };
    else if (bound?.kind === "import" || bound?.kind === "param") encoder = bound;
    else continue;
    target ??= argumentCallee(state, callee);
    if (target === null) return;
    state.pendingArguments.push({ callee: target, param, encoder });
    // A function that passes its parameter on to another helper takes encoders too.
    if (encoder.kind === "param") state.encoderFunctions.add(encoder.fn);
  }
}

/** A callee that may take encoders: a named function, a named import, or a name not bound yet. */
function argumentCallee(state: ScanState, callee: Expression): PendingArgument["callee"] | null {
  if (callee.type !== "Identifier") return null;
  const bound = lookupBinding(state, callee.name);
  if (bound === undefined) return { kind: "name", name: callee.name };
  if (bound.kind === "function") return { kind: "local", fn: bound.fn };
  return bound.kind === "import"
    ? { kind: "import", source: bound.source, imported: bound.imported }
    : null;
}

function jsxAttr(node: JSXOpeningElement, name: string): JSXAttribute | undefined {
  for (const attr of node.attributes) {
    if (attr.type === "JSXAttribute" && getJSXAttrName(attr) === name) return attr;
  }
  return undefined;
}

function jsxStringValue(attr: JSXAttribute | undefined): string | undefined {
  const value = attr?.value;
  if (!value) return undefined;
  if (value.type === "Literal") return value.value;
  if (value.type !== "JSXExpressionContainer" || value.expression.type === "JSXEmptyExpression") {
    return undefined;
  }
  const expr = unwrapExpr(value.expression);
  return expr.type === "Literal" && typeof expr.value === "string" ? expr.value : undefined;
}

function jsxParamNames(node: JSXOpeningElement): readonly string[] | undefined {
  if (node.attributes.some((attr) => attr.type === "JSXSpreadAttribute")) return undefined;
  const attr = jsxAttr(node, "params");
  if (!attr) return [];
  const value = attr.value;
  if (value?.type !== "JSXExpressionContainer" || value.expression.type === "JSXEmptyExpression") {
    return undefined;
  }
  const expr = unwrapExpr(value.expression);
  return expr.type === "ObjectExpression" ? objectLiteralKeys(expr) : undefined;
}

/** `<T id="key" params={{ … }} />`. */
function recordTElement(state: ScanState, node: JSXOpeningElement): void {
  if (getJSXElementBaseName(node.name) !== "T") return;
  const idAttr = jsxAttr(node, "id");
  const key = jsxStringValue(idAttr);
  if (key === undefined || key.length === 0) return;
  const params = jsxParamNames(node);
  pushReference(state, { kind: "key", key, offset: (idAttr ?? node).start, params });
}

function scanJsxAttribute(state: ScanState, node: JSXAttribute): void {
  if (!ALLOWED_VISIBLE_PROPS.has(getJSXAttrName(node)) || !node.value) return;
  if (node.value.type === "Literal" && typeof node.value.value === "string") {
    pushHardcoded(state, node.value.value, node.value.start);
  } else if (
    node.value.type === "JSXExpressionContainer" &&
    node.value.expression.type !== "JSXEmptyExpression"
  ) {
    pushStaticLiterals(state, node.value.expression);
  }
}

/** Whether `parent`, the element a JSX child sits in, holds code rather than copy (`<code>`). */
const isRawTextElement = (parent: Node | undefined): boolean =>
  parent?.type === "JSXElement" &&
  parent.openingElement.name.type === "JSXIdentifier" &&
  RAW_TEXT_ELEMENTS.has(parent.openingElement.name.name);

function scanUiSink(state: ScanState, node: Node, parent: Node | undefined): void {
  const parentType = parent?.type;
  if (
    (node.type === "JSXText" || node.type === "JSXExpressionContainer") &&
    isRawTextElement(parent)
  )
    return;
  if (node.type === "JSXText") {
    const leadingWs = LEADING_WS_RE.exec(node.value)?.[0].length ?? 0;
    pushHardcoded(state, node.value, node.start + leadingWs);
  } else if (
    node.type === "JSXExpressionContainer" &&
    (parentType === "JSXElement" || parentType === "JSXFragment")
  ) {
    if (node.expression.type !== "JSXEmptyExpression") pushStaticLiterals(state, node.expression);
  } else if (node.type === "JSXAttribute") {
    scanJsxAttribute(state, node);
  }
}

/**
 * Zod methods whose last argument is a validation message (`.min(1, "Too short")`, or
 * `{ message }` / `{ error }`). Value-taking methods (`default`, `catch`, `transform`) and string
 * methods that share zod's names (`includes`, `startsWith`) are left out.
 */
const ZOD_MESSAGE_METHODS: ReadonlySet<string> = new Set([
  "min",
  "max",
  "length",
  "nonempty",
  "gt",
  "gte",
  "lt",
  "lte",
  "int",
  "positive",
  "negative",
  "nonnegative",
  "nonpositive",
  "multipleOf",
  "finite",
  "email",
  "url",
  "uuid",
  "cuid",
  "cuid2",
  "ulid",
  "regex",
  "datetime",
  "date",
  "time",
  "ip",
  "refine",
  "nonoptional",
]);
/** Object properties that hold a zod message. */
const ZOD_MESSAGE_PROPS: ReadonlySet<string> = new Set([
  "message",
  "error",
  "required_error",
  "invalid_type_error",
]);
/** A catalog key or error code (`errors.required`, `too_short`): translated by an error map. */
const MESSAGE_KEY_RE = /^[a-z0-9_-]+(?:\.[\w-]+)*$/u;
/** Two words, a capital first letter, or letters outside ASCII: text a person reads. */
const MESSAGE_TEXT_RE = /\p{L}\s+\p{L}|^\p{Lu}|[^\p{ASCII}\P{L}]/u;

/** Report `node` when it is a string literal (or plain template) that reads as a message. */
function pushZodLiteral(state: ScanState, node: Node): void {
  let text: string;
  if (node.type === "Literal" && typeof node.value === "string") text = node.value;
  else if (node.type === "TemplateLiteral" && node.expressions.length === 0 && node.quasis[0]) {
    text = quasiText(node.quasis[0]);
  } else return;
  const trimmed = text.trim();
  if (MESSAGE_KEY_RE.test(trimmed) || !MESSAGE_TEXT_RE.test(trimmed)) return;
  if (state.allowedSet.has(trimmed)) return;
  const loc = offsetToLineCol(state.starts, node.start);
  if (state.ignoreLines.has(loc.line)) return;
  state.zodMessages.push({ text: trimmed, file: state.file, line: loc.line, column: loc.column });
}

/** `arg` itself when `withString` and it is a literal, else its `message` / `error` properties. */
function pushZodMessages(state: ScanState, arg: Argument | undefined, withString: boolean): void {
  if (!arg) return;
  if (arg.type === "ObjectExpression") {
    for (const prop of arg.properties) {
      if (prop.type !== "Property" || prop.computed) continue;
      const name = propertyName(prop);
      if (name !== undefined && ZOD_MESSAGE_PROPS.has(name)) pushZodLiteral(state, prop.value);
    }
  } else if (withString) {
    pushZodLiteral(state, arg);
  }
}

/**
 * zod's built-in checks: chained (`.max(5, { params })`) they drop a `params` option, as do the
 * `z.*` schemas and checks (`z.string({ params })`, `z.email({ params })`, `z.maxLength(5, {
 * params })`). Only custom checks keep it: `.refine`, `.superRefine`, `.check`, `z.custom`,
 * `ctx.addIssue`.
 */
const ZOD_CHECK_METHODS: ReadonlySet<string> = new Set([
  ...[...ZOD_MESSAGE_METHODS].filter((method) => method !== "refine"),
  "startsWith",
  "endsWith",
  "includes",
  "lowercase",
  "uppercase",
  "step",
  "size",
]);
/** `z.*` functions that keep `params`: custom checks. */
const ZOD_PARAMS_KEEPERS: ReadonlySet<string> = new Set([
  "custom",
  "refine",
  "superRefine",
  "check",
]);

/**
 * `z.*` functions whose leading arguments are data, not options: a shape (`z.object({ params })`),
 * enum values, or a schema and its mask (`z.pick(schema, { params: true })`). Each maps to how
 * many leading arguments to skip before an options object can come.
 */
const ZOD_DATA_ARGS: ReadonlyMap<string, number> = new Map([
  ...[
    "object",
    "strictObject",
    "looseObject",
    "interface",
    "strictInterface",
    "looseInterface",
  ].map((name) => [name, 1] as const),
  ["enum", 1],
  ["nativeEnum", 1],
  ...["extend", "safeExtend", "merge", "pick", "omit", "partial", "required"].map(
    (name) => [name, Number.POSITIVE_INFINITY] as const,
  ),
  // Function forms of parse, encode and decode, and of a default or fallback: the later
  // arguments are the data or the value, never options.
  ...[
    "parse",
    "safeParse",
    "parseAsync",
    "safeParseAsync",
    "encode",
    "decode",
    "encodeAsync",
    "decodeAsync",
    "safeEncode",
    "safeDecode",
    "safeEncodeAsync",
    "safeDecodeAsync",
    "_default",
    "prefault",
    "catch",
  ].map((name) => [name, Number.POSITIVE_INFINITY] as const),
]);

/** The `params` property of an object-literal options argument, if any. */
function paramsProperty(args: CallExpression["arguments"], skip: number): Node | undefined {
  for (const arg of args.slice(skip)) {
    if (arg.type !== "ObjectExpression") continue;
    for (const prop of arg.properties) {
      if (prop.type === "Property" && !prop.computed && propertyName(prop) === "params") {
        return prop;
      }
    }
  }
  return undefined;
}

/** Whether `node` names the zod namespace (`z`, or an alias an import binds). */
const isZodNamespace = (state: ScanState, node: Node): boolean =>
  node.type === "Identifier" && state.zodNames.has(node.name);

/**
 * Whether `expr` is a zod schema: a call chain that starts at the zod namespace (`z.string().trim()`)
 * or a function imported from zod, a name bound to one, or a property read off one
 * (`form.shape.name`).
 */
function isZodSchema(state: ScanState, expr: Expression): boolean {
  const node = unwrapExpr(expr);
  if (node.type === "Identifier") return state.zodSchemas.has(node.name);
  if (node.type === "MemberExpression") return isZodSchema(state, node.object);
  if (node.type !== "CallExpression") return false;
  const callee = unwrapExpr(node.callee);
  if (callee.type === "Identifier") return state.zodFunctions.has(callee.name);
  if (callee.type !== "MemberExpression") return false;
  return isZodNamespace(state, callee.object) || isZodSchema(state, callee.object);
}

/**
 * A zod built-in check (or zod schema function, `onZ`) given `{ params }`, which zod drops.
 * `method` is the check's or function's name as zod exports it.
 */
function recordZodCheckParams(
  state: ScanState,
  call: CallExpression,
  method: string,
  onZ: boolean,
): void {
  if (onZ ? ZOD_PARAMS_KEEPERS.has(method) : !ZOD_CHECK_METHODS.has(method)) return;
  const prop = paramsProperty(call.arguments, onZ ? (ZOD_DATA_ARGS.get(method) ?? 0) : 0);
  if (prop === undefined) return;
  const loc = offsetToLineCol(state.starts, prop.start);
  if (state.ignoreLines.has(loc.line)) return;
  state.zodCheckParams.push({
    check: onZ ? `z.${method}` : method,
    file: state.file,
    line: loc.line,
    column: loc.column,
  });
}

/** `.min(1, "Required")`, `.refine(fn, { message: "…" })`, `ctx.addIssue({ message: "…" })`, `z.string({ error: "…" })`. */
function recordZodMessage(state: ScanState, call: CallExpression): void {
  const callee = call.callee;
  if (callee.type === "Identifier") {
    // `email({ params })` after `import { email } from "zod/mini"`.
    const imported = state.zodFunctions.get(callee.name);
    if (imported !== undefined) recordZodCheckParams(state, call, imported, true);
    return;
  }
  if (callee.type !== "MemberExpression" || callee.computed) return;
  if (callee.property.type !== "Identifier") return;
  const method = callee.property.name;
  const onZ = isZodNamespace(state, callee.object);
  // `api.max(10, { params })` is no zod check: only a call on a schema is.
  if (onZ || (ZOD_CHECK_METHODS.has(method) && isZodSchema(state, callee.object))) {
    recordZodCheckParams(state, call, method, onZ);
  }
  if (method === "addIssue") pushZodMessages(state, call.arguments[0], false);
  else if (ZOD_MESSAGE_METHODS.has(method)) pushZodMessages(state, call.arguments.at(-1), true);
  else if (isZodNamespace(state, callee.object)) {
    for (const arg of call.arguments) pushZodMessages(state, arg, false);
  }
}

/** React hooks whose last argument is a dependency array: a translator listed there is fine. */
const DEPENDENCY_HOOKS: ReadonlySet<string> = new Set([
  "useEffect",
  "useLayoutEffect",
  "useInsertionEffect",
  "useMemo",
  "useCallback",
  "useImperativeHandle",
]);

/** The called name: `f` in `f()`, `b` in `a.b()`. */
function calledName(callee: Expression): string | undefined {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && callee.property.type === "Identifier") {
    return callee.property.name;
  }
  return undefined;
}

function isDependencyArray(array: Node, call: Node | undefined): boolean {
  if (call?.type !== "CallExpression" || call.arguments.at(-1) !== array) return false;
  const name = calledName(unwrapExpr(call.callee));
  return name !== undefined && DEPENDENCY_HOOKS.has(name);
}

/** Parents that always hand a child expression on as a value. */
const VALUE_SINKS: ReadonlySet<string> = new Set([
  "JSXExpressionContainer",
  "ReturnStatement",
  "SpreadElement",
  "ExportDefaultDeclaration",
  "YieldExpression",
]);

/** `node` hands the translator on as a value (an argument, prop, return value or item). */
function escapesAsValue(node: Node, parent: Node, grandparent: Node | undefined): boolean {
  if (VALUE_SINKS.has(parent.type)) return true;
  if (parent.type === "CallExpression" || parent.type === "NewExpression") {
    return parent.callee !== node;
  }
  if (parent.type === "ArrowFunctionExpression") return parent.body === node;
  if (parent.type === "AssignmentExpression") return parent.right === node;
  if (parent.type === "ConditionalExpression") return parent.test !== node;
  // A shorthand `{ t }` has separate key and value nodes: report the value only.
  if (parent.type === "Property") {
    return parent.value === node && grandparent?.type === "ObjectExpression";
  }
  if (parent.type === "ArrayExpression") return !isDependencyArray(parent, grandparent);
  return false;
}

/**
 * Modules whose helpers take a translator and use it only for keys the check reads elsewhere: the
 * form helpers translate the codes of `formErrors<…>()` encoders (checked where they are raised)
 * and messages the schema already carries.
 */
const TRANSLATOR_HELPER_MODULES: ReadonlySet<string> = new Set(["@typedintl/core/forms"]);

/**
 * `createFormErrorFormatter(t, …)`, `createZodV4ErrorMap({ t })`: marks the arguments (and the
 * property values of object literal arguments) of a call to a helper imported from
 * {@link TRANSLATOR_HELPER_MODULES}, before the walk reaches them.
 */
function markHelperArguments(
  state: ScanState,
  call: Extract<Node, { type: "CallExpression" }>,
): void {
  const callee = unwrapExpr(call.callee);
  if (callee.type !== "Identifier" || !state.encoderNames.has(callee.name)) return;
  const bound = lookupBinding(state, callee.name);
  if (bound?.kind !== "import" || !TRANSLATOR_HELPER_MODULES.has(bound.source)) return;
  for (const arg of call.arguments) {
    if (arg.type === "SpreadElement") continue;
    state.helperArguments.add(arg);
    const value = unwrapExpr(arg);
    state.helperArguments.add(value);
    // `{ t }` options, and `[t, tShared]` translator lists.
    if (value.type === "ObjectExpression") {
      for (const prop of value.properties) {
        if (prop.type === "Property") state.helperArguments.add(prop.value);
      }
    } else if (value.type === "ArrayExpression") {
      for (const element of value.elements) if (element) state.helperArguments.add(element);
    }
  }
}

/** A translator binding used as a value: calls made through it elsewhere are not checked. */
function recordTranslatorEscape(
  state: ScanState,
  node: Extract<Node, { type: "Identifier" }>,
  parent: Node | undefined,
  grandparent: Node | undefined,
): void {
  if (!parent || !escapesAsValue(node, parent, grandparent)) return;
  if (state.helperArguments.has(node)) return;
  const kind = lookupBinding(state, node.name)?.kind;
  if (kind !== "translator" && kind !== "opaque") return;
  const loc = offsetToLineCol(state.starts, node.start);
  if (state.ignoreLines.has(loc.line)) return;
  state.translatorEscapes.push({
    name: node.name,
    file: state.file,
    line: loc.line,
    column: loc.column,
  });
}

/**
 * `const { t } = intl` / `const { t: translate } = useTranslation()`: the root translator, or the
 * hook's namespace for `const { t } = useTranslations("auth")`. From any other object
 * (`const { t } = props`) it is a translator handed in (see {@link translatorOfObject}). The other
 * names of a typedintl factory's result (`const { intl } = i18n`) hold root translators too.
 */
function bindDestructuredTranslators(
  state: ScanState,
  pattern: Extract<Node, { type: "ObjectPattern" }>,
  init: Expression,
): void {
  const binding = translatorOfObject(init, state);
  const rootObject = isRootObject(memberRoot(init), state);
  for (const prop of pattern.properties) {
    if (prop.type !== "Property" || prop.computed || prop.key.type !== "Identifier") continue;
    const target = prop.value.type === "AssignmentPattern" ? prop.value.left : prop.value;
    if (target.type !== "Identifier") continue;
    const name = prop.key.name;
    if (name === "t" || state.translationFunctions.has(name)) {
      state.scopes.at(-1)?.set(target.name, binding);
      state.translatorNames.add(target.name);
    } else if (rootObject) {
      // `const { intl } = i18n`: part of what a typedintl factory made.
      state.scopes.at(-1)?.set(target.name, ROOT_OBJECT);
    }
  }
}

/** A member chain's outermost node that is not called (`x.a.b` in `f(x.a.b)`, not in `x.a.b()`). */
function isUncalledChainEnd(node: Node, parent: Node | undefined): boolean {
  if (parent?.type === "MemberExpression") return parent.object !== node;
  return parent?.type !== "CallExpression" || parent.callee !== node;
}

/** A binding pattern: a declarator's or parameter's target. */
type PatternNode = Extract<Node, { type: "VariableDeclarator" }>["id"] | ParamPattern;

/** Every name `pattern` declares (`a`, `{ b, c: d }`, `[e = 1, ...f]`, `private g`). */
function patternNames(pattern: PatternNode, out: string[] = []): string[] {
  if (pattern.type === "Identifier") {
    out.push(pattern.name);
  } else if (pattern.type === "ObjectPattern") {
    for (const prop of pattern.properties) {
      patternNames(prop.type === "RestElement" ? prop.argument : prop.value, out);
    }
  } else if (pattern.type === "ArrayPattern") {
    for (const element of pattern.elements) {
      if (element !== null) patternNames(element, out);
    }
  } else if (pattern.type === "AssignmentPattern") {
    patternNames(pattern.left, out);
  } else if (pattern.type === "RestElement") {
    patternNames(pattern.argument, out);
  } else {
    patternNames(pattern.parameter, out);
  }
  return out;
}

const isTranslatorName = (state: ScanState, name: string): boolean =>
  name === "t" || state.translationFunctions.has(name);

const isTranslationHook = (state: ScanState, name: string): boolean =>
  TRANSLATION_HOOKS.has(name) || state.translationHooks.has(name);

/**
 * Bind the names of `pattern` that hold no translator in the innermost scope as shadows, when they
 * would otherwise resolve to something: the global `t`, a configured translation function or an
 * outer binding. `const t = (k) => k` is then not the outer translator.
 */
function shadowPattern(state: ScanState, pattern: PatternNode, scope = state.scopes.at(-1)): void {
  if (scope === undefined) return;
  const inner = scope !== state.scopes[0];
  for (const name of patternNames(pattern)) {
    if (scope.has(name)) continue;
    if (
      isTranslatorName(state, name) ||
      lookupBinding(state, name) !== undefined ||
      (inner && state.moduleNames.has(name))
    ) {
      scope.set(name, SHADOW);
    }
  }
}

/**
 * A function's parameters hide outer bindings. One named `t` (or a configured translation
 * function), such as a component's `{ t }` prop, is read as the root translator, as the global `t`
 * is, never as an outer namespaced translator of the same name; its keys are not read by type. A plain parameter of a named
 * function (`fn`) may be handed encoders; other names are shadows.
 */
function bindFunctionParams(
  state: ScanState,
  params: readonly ParamPattern[],
  fn: number | undefined,
): void {
  const scope = state.scopes.at(-1);
  if (scope === undefined) return;
  for (const [index, param] of params.entries()) {
    if (fn !== undefined && param.type === "Identifier" && !isTranslatorName(state, param.name)) {
      scope.set(param.name, { kind: "param", fn, param: index });
      state.encoderNames.add(param.name);
      continue;
    }
    for (const name of patternNames(param)) {
      if (scope.has(name)) continue;
      scope.set(name, isTranslatorName(state, name) ? PARAMETER_TRANSLATOR : PARAMETER);
    }
  }
}

/**
 * Bind `name` in the innermost scope (`scope`), noting translators, encoders and named functions
 * for the cheap name tests.
 */
function bindName(
  state: ScanState,
  name: string,
  binding: Binding,
  scope = state.scopes.at(-1),
): void {
  scope?.set(name, binding);
  if (binding.kind === "translator" || binding.kind === "opaque") {
    state.translatorNames.add(name);
  } else if (binding.kind === "encoder" || binding.kind === "import" || binding.kind === "param") {
    state.encoderNames.add(name);
    if (binding.kind === "encoder") state.encoderSites.add(binding.site);
  } else if (binding.kind === "function") {
    state.namedFunctions.add(binding.fn);
    if (state.translationHooks.has(name)) state.hookFunctions.add(binding.fn);
  }
}

/** `const x = …` binds translators, views, descriptors and `const` strings; `{ t } = …` translators. */
function bindDeclarator(
  state: ScanState,
  node: Extract<Node, { type: "VariableDeclarator" }>,
  parent: Node | undefined,
): void {
  // `let t;` is left alone: what it will hold is not known here.
  if (!node.init) return;
  if (node.id.type === "Identifier") {
    if (state.usesZod && isZodSchema(state, node.init)) state.zodSchemas.add(node.id.name);
    const isConst = parent?.type === "VariableDeclaration" && parent.kind === "const";
    const binding = bindingOfInit(node.init, state, isConst);
    if (binding === undefined) shadowPattern(state, node.id);
    else bindName(state, node.id.name, binding);
  } else if (node.id.type === "ObjectPattern") {
    bindDestructuredTranslators(state, node.id, node.init);
    shadowPattern(state, node.id);
  } else if (node.id.type === "ArrayPattern") {
    bindPromiseAll(state, node.id, node.init);
    shadowPattern(state, node.id);
  } else {
    shadowPattern(state, node.id);
  }
}

/**
 * `const [t, e] = await Promise.all([intl.loadNamespace(checkout), getTranslations(errors)])`:
 * each name is the translator its item resolves to.
 */
function bindPromiseAll(
  state: ScanState,
  pattern: Extract<PatternNode, { type: "ArrayPattern" }>,
  init: Expression,
): void {
  const awaited = unwrapExpr(init);
  if (awaited.type !== "AwaitExpression") return;
  const call = unwrapExpr(awaited.argument);
  if (call.type !== "CallExpression" || memberPath(unwrapExpr(call.callee)) !== "Promise.all") {
    return;
  }
  const [list] = call.arguments;
  if (list?.type !== "ArrayExpression") return;
  for (const [index, element] of pattern.elements.entries()) {
    const item = list.elements[index];
    if (element?.type !== "Identifier" || !item || item.type === "SpreadElement") continue;
    const binding = translatorBinding(item, state);
    if (binding !== undefined) bindName(state, element.name, binding);
  }
}

/**
 * A function's parameters, a `catch` parameter and a `for … of` / `for … in` variable, in the scope
 * the node opened: they hide outer bindings of the same names. A function declaration's own name
 * is bound in the enclosing scope.
 */
function bindParameters(state: ScanState, node: Node): void {
  if (node.type === "CatchClause") {
    if (node.param !== null) shadowPattern(state, node.param);
    return;
  }
  // `for (const t of fns)`: the loop variable holds each item, not a translator.
  if (
    (node.type === "ForOfStatement" || node.type === "ForInStatement") &&
    node.left.type === "VariableDeclaration"
  ) {
    for (const declarator of node.left.declarations) shadowPattern(state, declarator.id);
    return;
  }
  if (
    node.type !== "FunctionDeclaration" &&
    node.type !== "FunctionExpression" &&
    node.type !== "ArrowFunctionExpression"
  ) {
    return;
  }
  if (node.type === "FunctionDeclaration" && node.id !== null) {
    bindName(state, node.id.name, { kind: "function", fn: node.start }, state.scopes.at(-2));
  } else if (node.type === "FunctionExpression" && node.id !== null) {
    shadowPattern(state, node.id);
  }
  const named = state.namedFunctions.has(node.start);
  bindFunctionParams(state, node.params, named ? node.start : undefined);
}

function inspectNode(
  state: ScanState,
  node: Node,
  parent: Node | undefined,
  grandparent: Node | undefined,
): void {
  if (node.type === "VariableDeclarator") {
    bindDeclarator(state, node, parent);
  } else if (isBlockScopeNode(node)) {
    bindParameters(state, node);
  } else if (node.type === "CallExpression") {
    markHelperArguments(state, node);
    recordKeyCall(state, node);
    recordJoinCall(state, node);
    if (state.usesZod) recordZodMessage(state, node);
  } else if (node.type === "Identifier") {
    if (state.translatorNames.has(node.name) && !state.skipUiSinks) {
      recordTranslatorEscape(state, node, parent, grandparent);
    }
  } else if (node.type === "JSXOpeningElement") {
    recordTElement(state, node);
  } else if (node.type === "MemberExpression") {
    if (state.defaultImports.size > 0) recordImportRead(state, node, parent);
    if (state.usesMessagesOf && isUncalledChainEnd(node, parent)) recordViewRead(state, node);
  } else {
    inspectOtherNode(state, node, parent);
  }
}

/** A call of a translator, or of its `match`; in a `?:`, `&&`, `||` or `??` branch too. */
function isTranslationCall(state: ScanState, expr: Node | null | undefined): boolean {
  if (expr == null || !isAstNode(expr)) return false;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every expression node is a Node
  const node = unwrapExpr(expr as Expression);
  if (node.type === "ConditionalExpression") {
    return isTranslationCall(state, node.consequent) || isTranslationCall(state, node.alternate);
  }
  if (node.type === "LogicalExpression") {
    return isTranslationCall(state, node.left) || isTranslationCall(state, node.right);
  }
  if (node.type !== "CallExpression") return false;
  const callee = unwrapExpr(node.callee);
  if (resolveCalleePrefix(callee, state) !== undefined) return true;
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.name === "match" &&
    resolveCalleePrefix(callee.object, state) !== undefined
  );
}

/**
 * A name that holds prose: `note`, `description`, `errorMessage`, `props.hint`. Not `title`: a
 * record's title (`user.title`, `course.title`) is a name, not a sentence.
 */
const PROSE_NAME_RE =
  /(?:text|note|message|description|label|reason|hint|detail|summary|sentence|body|help|caption|subtitle|content|copy|notice|explanation|paragraph|tooltip|prompt)s?$/iu;
/** An object of class names or styles (`styles.title` is a class, not a title). */
const CLASS_OBJECT_RE = /^(?:styles?|classes|classNames?|css|cx|cn|tw|theme)$/iu;

/** The name an expression is read by: an identifier, a member's property, a call's callee. */
function nameOf(node: Expression): string | undefined {
  if (node.type === "Identifier") return node.name;
  if (node.type === "CallExpression") return nameOf(unwrapExpr(node.callee));
  if (node.type !== "MemberExpression" || node.computed) return undefined;
  const object = unwrapExpr(node.object);
  return object.type === "Identifier" && CLASS_OBJECT_RE.test(object.name)
    ? undefined
    : node.property.name;
}

/**
 * A translation, or text that reads as a sentence of its own: a name that holds prose
 * (`note`, `props.description`) or a literal phrase (`"Try again later."`). A value (`count`,
 * `name`), a class name (`styles.base`, `"flex"`) or a spread is none, so joining a translation to
 * it with a space is no sentence join.
 */
function isProse(state: ScanState, expr: Node | null | undefined): boolean {
  if (expr == null || !isAstNode(expr) || expr.type === "SpreadElement") return false;
  if (isTranslationCall(state, expr)) return true;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every expression node is a Node
  const node = unwrapExpr(expr as Expression);
  if (node.type === "ConditionalExpression") {
    return isProse(state, node.consequent) || isProse(state, node.alternate);
  }
  if (node.type === "LogicalExpression") return isProse(state, node.right);
  if (node.type === "Literal") {
    return (
      typeof node.value === "string" && /\p{L}/u.test(node.value) && /[\s.!?。]/u.test(node.value)
    );
  }
  const name = nameOf(node);
  return name !== undefined && PROSE_NAME_RE.test(name);
}

/** A translation on one side of a space and prose on the other. */
const isSentenceJoin = (state: ScanState, left: Node | undefined, right: Node | undefined) =>
  (isTranslationCall(state, left) && isProse(state, right)) ||
  (isProse(state, left) && isTranslationCall(state, right));

/** A typed space: `" "` or `` ` ` ``. */
function isSpaceLiteral(node: Node | null | undefined): boolean {
  if (node == null) return false;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every expression node is a Node
  const value = unwrapExpr(node as Expression);
  if (value.type === "Literal") return value.value === " ";
  return (
    value.type === "TemplateLiteral" &&
    value.expressions.length === 0 &&
    value.quasis[0] !== undefined &&
    quasiText(value.quasis[0]) === " "
  );
}

function pushSpaceJoin(state: ScanState, form: SpaceJoinFinding["form"], offset: number): void {
  // A test file's joins build fixtures, not text users read.
  if (state.skipUiSinks) return;
  const loc = offsetToLineCol(state.starts, offset);
  if (state.ignoreLines.has(loc.line)) return;
  state.spaceJoins.push({ form, file: state.file, line: loc.line, column: loc.column });
}

/** The operands of a `+` chain, left to right. */
function plusOperands(node: Node, out: Node[] = []): Node[] {
  if (node.type === "BinaryExpression" && node.operator === "+") {
    plusOperands(node.left, out);
    out.push(node.right);
  } else {
    out.push(node);
  }
  return out;
}

/** The array literal under `[…]`, `[…].filter(…)` or `[…].map(…)`. */
function sourceArray(node: Node): Extract<Node, { type: "ArrayExpression" }> | undefined {
  let current: Node = node;
  while (
    current.type === "CallExpression" &&
    current.callee.type === "MemberExpression" &&
    !current.callee.computed &&
    ["filter", "map", "flatMap"].includes(current.callee.property.name)
  ) {
    current = current.callee.object;
  }
  return current.type === "ArrayExpression" ? current : undefined;
}

/**
 * `space-joined-translations`: `t(a) + " " + t(b)`, or a translation and prose
 * (`t(a) + " " + note`). A `+` chain is read once, at its top.
 */
function recordPlusJoin(
  state: ScanState,
  node: Extract<Node, { type: "BinaryExpression" }>,
  parent: Node | undefined,
): void {
  if (node.operator !== "+") return;
  if (parent?.type === "BinaryExpression" && parent.operator === "+") return;
  const operands = plusOperands(node);
  for (let index = 1; index + 1 < operands.length; index++) {
    const space = operands[index];
    if (
      space !== undefined &&
      isSpaceLiteral(space) &&
      isSentenceJoin(state, operands[index - 1], operands[index + 1])
    ) {
      pushSpaceJoin(state, "plus", space.start);
    }
  }
}

/**
 * `space-joined-translations`: `` `${t(a)} ${t(b)}` `` (or a translation and prose, as with `+`),
 * and a template that starts with a space
 * before a translation (`` ` ${t(a)}` ``): it appends a sentence to text the scan cannot see.
 */
function recordTemplateJoin(
  state: ScanState,
  node: Extract<Node, { type: "TemplateLiteral" }>,
): void {
  const first = node.quasis[0];
  if (
    first !== undefined &&
    quasiText(first) === " " &&
    isTranslationCall(state, node.expressions[0])
  ) {
    pushSpaceJoin(state, "append", state.source.indexOf(" ", first.start));
  }
  for (let index = 0; index + 1 < node.expressions.length; index++) {
    const quasi = node.quasis[index + 1];
    if (
      quasi !== undefined &&
      quasiText(quasi) === " " &&
      isSentenceJoin(state, node.expressions[index], node.expressions[index + 1])
    ) {
      // A quasi's span may start at the `}` before it: point at the space.
      pushSpaceJoin(state, "template", state.source.indexOf(" ", quasi.start));
    }
  }
}

/**
 * `[t(a), t(b)].join(" ")`: an array literal that joins a translation and another sentence (a
 * translation or prose, as with `+`) with a space. An array with a spread is a list of tokens.
 */
function recordJoinCall(state: ScanState, node: CallExpression): void {
  const callee = unwrapExpr(node.callee);
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.name !== "join") {
    return;
  }
  const [separator, ...rest] = node.arguments;
  if (rest.length > 0 || separator === undefined || separator.type === "SpreadElement") return;
  if (!isSpaceLiteral(separator)) return;
  const array = sourceArray(unwrapExpr(callee.object));
  if (array === undefined) return;
  const elements = array.elements.filter((element) => element !== null);
  if (elements.some((element) => element.type === "SpreadElement")) return;
  const joined = elements.some(
    (element, at) =>
      isTranslationCall(state, element) &&
      elements.some((other, index) => index !== at && isProse(state, other)),
  );
  if (joined) pushSpaceJoin(state, "join", separator.start);
}

type JsxChild = Extract<Node, { type: "JSXElement" }>["children"][number];

/** JSX children `{t(a)} {t(b)}` or `{t(a)}{" "}{t(b)}`. */
function recordJsxSpaceJoins(state: ScanState, children: readonly JsxChild[]): void {
  const kept = children.filter(
    (child) =>
      !(child.type === "JSXText" && child.value.trim() === "" && child.value.includes("\n")),
  );
  const translated = (child: JsxChild | undefined): boolean =>
    child?.type === "JSXExpressionContainer" &&
    child.expression.type !== "JSXEmptyExpression" &&
    isTranslationCall(state, child.expression);
  for (let index = 1; index + 1 < kept.length; index++) {
    const separator = kept[index];
    if (separator === undefined) continue;
    const isSpace =
      (separator.type === "JSXText" && separator.value === " ") ||
      (separator.type === "JSXExpressionContainer" &&
        separator.expression.type !== "JSXEmptyExpression" &&
        isSpaceLiteral(separator.expression));
    if (isSpace && translated(kept[index - 1]) && translated(kept[index + 1])) {
      pushSpaceJoin(state, "jsx", separator.start);
    }
  }
}

/** Module statements (imports, exports, type aliases), else UI text sinks. */
function inspectOtherNode(state: ScanState, node: Node, parent: Node | undefined): void {
  if (node.type === "BinaryExpression") recordPlusJoin(state, node, parent);
  else if (node.type === "TemplateLiteral") recordTemplateJoin(state, node);
  else if (node.type === "JSXElement" || node.type === "JSXFragment") {
    recordJsxSpaceJoins(state, node.children);
  } else if (MODULE_NODES.has(node.type)) inspectModuleNode(state, node);
  else if (!state.skipUiSinks && state.ignoredComponentDepth === 0) {
    scanUiSink(state, node, parent);
  }
}

/** Imports, exports and type aliases: what form error encoders are bound to across files. */
const MODULE_NODES: ReadonlySet<string> = new Set([
  "ImportDeclaration",
  "ExportNamedDeclaration",
  "ExportAllDeclaration",
  "TSTypeAliasDeclaration",
  "ImportExpression",
]);

/** The name an import or export specifier names (`a`, or `"a"` as a string literal). */
function moduleExportName(name: Extract<Node, { type: "ExportSpecifier" }>["local"]): string {
  return name.type === "Literal" ? name.value : name.name;
}

/**
 * Value imports bind their names to the module they come from (except translator names, which
 * keep meaning the root translator, and aliases of them, which become it); exports and re-exports are listed; type aliases are kept to
 * read an encoder's catalog type.
 */
function inspectModuleNode(state: ScanState, node: Node): void {
  if (node.type === "TSTypeAliasDeclaration") {
    state.typeAliases.set(node.id.name, node.typeAnnotation);
  } else if (node.type === "ImportDeclaration") {
    if (node.importKind === "type") {
      bindTypeImports(state, node);
      return;
    }
    addImport(state, node.source);
    bindImports(state, node);
    if (ZOD_MODULE_RE.test(node.source.value)) bindZodImports(state, node);
  } else if (node.type === "ImportExpression") {
    recordDynamicImport(state, node);
  } else if (node.type === "ExportAllDeclaration") {
    if (node.exportKind === "type") return;
    addImport(state, node.source);
    // `export * as ns from` exports a namespace object, not the module's names.
    if (node.exported !== null) return;
    state.reExports.push({ source: node.source.value, imported: "*", name: "*" });
  } else if (node.type === "ExportNamedDeclaration" && node.exportKind !== "type") {
    if (node.source !== null) addImport(state, node.source);
    recordNamedExport(state, node);
  }
}

/** `import("#locales/checkout")`: a namespace loaded on demand is imported too. */
function recordDynamicImport(
  state: ScanState,
  node: Extract<Node, { type: "ImportExpression" }>,
): void {
  const source = unwrapExpr(node.source);
  if (source.type === "Literal" && typeof source.value === "string") addImport(state, source);
  else if (source.type === "TemplateLiteral" && source.expressions.length === 0) {
    const text = source.quasis[0]?.value.cooked;
    if (typeof text === "string") addImport(state, { value: text, start: source.start });
  }
}

/** `zod`, `zod/mini`, `zod/v4` and the other entries of the zod package. */
const ZOD_MODULE_RE = /^zod(?:\/|$)/u;

/** The names a zod import binds: the namespace (`* as zod`, `{ z as v }`) and named functions. */
function bindZodImports(
  state: ScanState,
  node: Extract<Node, { type: "ImportDeclaration" }>,
): void {
  for (const spec of node.specifiers) {
    if (spec.type === "ImportSpecifier") {
      if (spec.importKind === "type") continue;
      const imported = moduleExportName(spec.imported);
      if (imported === "z" || imported === "default") state.zodNames.add(spec.local.name);
      else state.zodFunctions.set(spec.local.name, imported);
    } else {
      state.zodNames.add(spec.local.name);
    }
  }
}

/** Record a module specifier where it is written. */
function addImport(
  state: ScanState,
  source: { readonly value: string; readonly start: number },
): void {
  const { line, column } = offsetToLineCol(state.starts, source.start);
  state.imports.push({ source: source.value, line, column });
}

/**
 * A value import's names: aliases of a translator name are translators, a default import may be a
 * namespace, others are imports.
 */
function bindImports(state: ScanState, node: Extract<Node, { type: "ImportDeclaration" }>): void {
  for (const spec of node.specifiers) {
    if (spec.type === "ImportDefaultSpecifier") {
      bindDefaultImport(state, spec.local.name, node.source.value);
      continue;
    }
    if (spec.type === "ImportNamespaceSpecifier") {
      // `import * as core from "@typedintl/core"`: `core.createIntl(…)` is a factory call.
      const name = spec.local.name;
      if (!isTranslatorName(state, name)) {
        state.scopes[0]?.set(name, { kind: "module-namespace", source: node.source.value });
      }
      continue;
    }
    if (spec.type !== "ImportSpecifier" || spec.importKind === "type") continue;
    const local = spec.local.name;
    const imported = moduleExportName(spec.imported);
    // `import { default as checkout }` is the default import.
    if (imported === "default") {
      bindDefaultImport(state, local, node.source.value);
      continue;
    }
    // `import { useTranslations as useT }`: the alias is the hook.
    if (imported !== local && isTranslationHook(state, imported)) {
      state.translationHooks.add(local);
      continue;
    }
    // `import { t as translate }`: the alias is the translator `t` is.
    if (imported !== local && isTranslatorName(state, imported)) {
      bindName(state, local, ROOT_TRANSLATOR, state.scopes[0]);
      continue;
    }
    if (isTranslatorName(state, local)) continue;
    state.scopes[0]?.set(local, { kind: "import", source: node.source.value, imported });
    state.encoderNames.add(local);
  }
}

/** `import type checkout from "#locales/checkout"`: `typeof checkout` types an encoder. */
function bindTypeImports(
  state: ScanState,
  node: Extract<Node, { type: "ImportDeclaration" }>,
): void {
  for (const spec of node.specifiers) {
    if (spec.type === "ImportDefaultSpecifier") {
      state.typeNamespaces.set(spec.local.name, namespaceToken(state.file, node.source.value));
    }
  }
}

/** `import checkout from "./en"`: a namespace when the module is a catalog (`check` resolves it). */
function bindDefaultImport(state: ScanState, local: string, source: string): void {
  // A default import named `t` keeps meaning the root translator, as a named one does.
  if (isTranslatorName(state, local)) return;
  state.scopes[0]?.set(local, {
    kind: "default-import",
    source,
    token: namespaceToken(state.file, source),
  });
  state.defaultImports.add(local);
}

/**
 * `export const a = …`, `export function a`, `export { a as b }` and `export { a as b } from "./m"`.
 */
function recordNamedExport(
  state: ScanState,
  node: Extract<Node, { type: "ExportNamedDeclaration" }>,
): void {
  const { declaration, source } = node;
  if (declaration?.type === "VariableDeclaration") {
    for (const declarator of declaration.declarations) {
      if (declarator.id.type === "Identifier") {
        state.exportedLocals.push({ name: declarator.id.name, local: declarator.id.name });
      }
    }
    return;
  }
  if (declaration?.type === "FunctionDeclaration" && declaration.id !== null) {
    state.exportedLocals.push({ name: declaration.id.name, local: declaration.id.name });
    return;
  }
  for (const spec of node.specifiers) {
    if (spec.exportKind === "type") continue;
    const local = moduleExportName(spec.local);
    const name = moduleExportName(spec.exported);
    if (source === null) state.exportedLocals.push({ name, local });
    else state.reExports.push({ source: source.value, imported: local, name });
  }
}

/** Each encoder's prefix, read once every type alias is known; one that is not static is reported. */
function readEncoderPrefixes(state: ScanState): Map<EncoderSite, string | undefined> {
  const prefixes = new Map<EncoderSite, string | undefined>();
  const types: TypeContext = {
    aliases: state.typeAliases,
    namespaceOf: (name) => {
      const bound = state.scopes[0]?.get(name);
      return bound?.kind === "default-import" ? bound.token : state.typeNamespaces.get(name);
    },
  };
  for (const site of state.encoderSites) {
    const typeArg = site.call.typeArguments?.params[0];
    const prefix =
      site.namespace ?? (typeArg === undefined ? undefined : typePrefix(typeArg, types, 0));
    prefixes.set(site, prefix);
    if (prefix === undefined) pushDynamicKey(state, site.call, "encoder");
  }
  return prefixes;
}

/** The codes of a call through an encoder with a static prefix, as keys and key prefixes. */
function recordEncoderCodes(state: ScanState, use: EncoderCall, prefix: string): void {
  const { call, candidates, params } = use;
  for (const lead of candidates.dynamicPrefixes) {
    state.dynamicPrefixes.add(joinPrefix(prefix, lead));
  }
  if (candidates.unresolved) pushDynamicKey(state, call, "key");
  const offset = (call.arguments[0] ?? call).start;
  for (const code of candidates.staticKeys) {
    if (code.length > 0) {
      pushReference(state, { kind: "key", key: joinPrefix(prefix, code), offset, params });
    }
  }
  // `error(REASON)` with `REASON` imported: `check` reads the string the module exports.
  if (candidates.imports.length === 0) return;
  const codes = candidates.imports.map(({ source, imported }): EncoderCode => ({
    kind: "const",
    source,
    imported,
  }));
  pushEncoderCodes(state, call, { encoder: { kind: "prefix", prefix }, codes, params });
}

/** What a file exports that other files follow, and the encoders it passes to functions. */
interface ModuleLinks {
  readonly exports: ModuleExport[];
  readonly encoderArguments: EncoderArgument[];
}

/**
 * Once the file is walked: record the codes of the calls through encoders whose prefix is static,
 * list the encoders, code strings and encoder-taking functions the file exports (an exported
 * import is a re-export), and the encoders it passes to functions that may take them.
 */
function finishEncoders(state: ScanState): ModuleLinks {
  const prefixes = readEncoderPrefixes(state);
  for (const use of state.encoderCalls) {
    const prefix = prefixes.get(use.site);
    if (prefix !== undefined) recordEncoderCodes(state, use, prefix);
  }
  return {
    exports: moduleExports(state, prefixes),
    encoderArguments: passedEncoders(state, prefixes),
  };
}

/** What the file exports that other files follow; an exported import is listed as a re-export. */
function moduleExports(
  state: ScanState,
  prefixes: ReadonlyMap<EncoderSite, string | undefined>,
): ModuleExport[] {
  const exports: ModuleExport[] = [];
  for (const { name, local } of state.exportedLocals) {
    const binding = state.scopes[0]?.get(local);
    if (binding?.kind === "encoder") {
      exports.push({ name, value: { kind: "encoder", prefix: prefixes.get(binding.site) } });
    } else if (binding?.kind === "import") {
      const { source, imported } = binding;
      state.reExports.push({ source, imported, name });
    } else if (binding?.kind === "literal" && ENCODER_CODE_RE.test(binding.value)) {
      exports.push({ name, value: { kind: "string", value: binding.value } });
    } else if (binding?.kind === "function" && state.encoderFunctions.has(binding.fn)) {
      exports.push({ name, value: { kind: "function", fn: binding.fn } });
    }
  }
  return exports;
}

/**
 * The encoders passed to functions that may take them: imports, and functions of the file that pass
 * codes to a parameter (one called before its declaration is looked up in the module scope).
 * Encoders whose prefix is not static are left out.
 */
function passedEncoders(
  state: ScanState,
  prefixes: ReadonlyMap<EncoderSite, string | undefined>,
): EncoderArgument[] {
  const out: EncoderArgument[] = [];
  for (const { callee, param, encoder } of state.pendingArguments) {
    const target = callee.kind === "name" ? hoistedFunction(state, callee.name) : callee;
    if (target === undefined) continue;
    if (target.kind === "local" && !state.encoderFunctions.has(target.fn)) continue;
    if (encoder.kind !== "site") {
      out.push({ callee: target, param, encoder });
      continue;
    }
    const prefix = prefixes.get(encoder.site);
    if (prefix !== undefined)
      out.push({ callee: target, param, encoder: { kind: "prefix", prefix } });
  }
  return out;
}

/** A function declared at the top of the module, below a call to it. */
function hoistedFunction(state: ScanState, name: string): EncoderArgument["callee"] | undefined {
  const bound = state.scopes[0]?.get(name);
  return bound?.kind === "function" ? { kind: "local", fn: bound.fn } : undefined;
}

/** Nodes that open a scope: blocks, functions, and the heads of `for`, `catch` and `switch`. */
const SCOPE_NODES: ReadonlySet<string> = new Set([
  "BlockStatement",
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "CatchClause",
  "SwitchStatement",
  "StaticBlock",
]);

function isBlockScopeNode(node: Node): boolean {
  return SCOPE_NODES.has(node.type);
}

/**
 * Keys holding only type-level nodes (annotations, type arguments and parameters, `implements`),
 * and declarations made of types only. Types never contain calls, bindings or JSX, so their
 * subtrees are not walked.
 */
const TYPE_ONLY_KEYS: ReadonlySet<string> = new Set([
  "typeAnnotation",
  "typeArguments",
  "typeParameters",
  "returnType",
  "superTypeArguments",
  "implements",
]);
const TYPE_ONLY_DECLARATIONS: ReadonlySet<string> = new Set([
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
]);
const childKeysByType = new Map<string, readonly string[]>();

/** `visitorKeys` of `type` minus the type-only keys, computed once per node type. */
function childKeysOf(type: string): readonly string[] {
  let keys = childKeysByType.get(type);
  if (keys === undefined) {
    keys = TYPE_ONLY_DECLARATIONS.has(type)
      ? []
      : (visitorKeys[type] ?? []).filter((key) => !TYPE_ONLY_KEYS.has(key));
    childKeysByType.set(type, keys);
  }
  return keys;
}

function visitChildren(state: ScanState, node: Node, parent: Node | undefined): void {
  for (const key of childKeysOf(node.type)) {
    // Direct property reads: copying every node into a Map dominated scan time.
    const child: unknown = Reflect.get(node, key);
    if (child == null) continue;
    if (isArr(child)) {
      for (const item of child) {
        if (isAstNode(item)) visit(state, item, node, parent);
      }
    } else if (isAstNode(child)) {
      visit(state, child, node, parent);
    }
  }
}

function visit(
  state: ScanState,
  node: Node | null | undefined,
  parent?: Node,
  grandparent?: Node,
): void {
  if (!node || typeof node !== "object") return;

  const isBlockScope = isBlockScopeNode(node);
  if (isBlockScope) state.scopes.push(new Map());

  const enteredIgnoredComponent =
    node.type === "JSXElement" &&
    state.ignoreComponents.has(getJSXElementBaseName(node.openingElement.name));
  if (enteredIgnoredComponent) state.ignoredComponentDepth++;

  inspectNode(state, node, parent, grandparent);
  visitChildren(state, node, parent);

  if (enteredIgnoredComponent) state.ignoredComponentDepth--;
  if (isBlockScope) state.scopes.pop();
}

/** oxc severities that are not syntax errors. */
const NOT_SYNTAX_ERRORS: ReadonlySet<string> = new Set(["Warning", "Advice"]);

/** oxc's errors (warnings and advice are not syntax errors). */
function parseErrorsOf(
  file: string,
  errors: ParseResult["errors"],
  starts: readonly number[],
): SourceParseError[] {
  const out: SourceParseError[] = [];
  for (const error of errors) {
    if (NOT_SYNTAX_ERRORS.has(error.severity)) continue;
    const loc = offsetToLineCol(starts, error.labels[0]?.start ?? 0);
    out.push({ message: error.message, file, line: loc.line, column: loc.column });
  }
  return out;
}

/** The names `program` declares at its top level, exported or not (see {@link isModuleObject}). */
function topLevelNames(program: Program): Set<string> {
  const names = new Set<string>();
  for (const statement of program.body) {
    const node =
      (statement.type === "ExportNamedDeclaration" ||
        statement.type === "ExportDefaultDeclaration") &&
      statement.declaration !== null
        ? statement.declaration
        : statement;
    if (node.type === "VariableDeclaration") {
      for (const declarator of node.declarations) {
        for (const name of patternNames(declarator.id)) names.add(name);
      }
    } else if (
      (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") &&
      node.id !== null
    ) {
      names.add(node.id.name);
    } else if (node.type === "ImportDeclaration") {
      for (const spec of node.specifiers) names.add(spec.local.name);
    }
  }
  return names;
}

/** Scan a single source file in one AST pass using `oxc-parser`. */
export function scanSourceFile(
  file: string,
  sourceText: string,
  options: ScanOptions = {},
): FileScanResult {
  const starts = buildLineStarts(sourceText);
  const parsed = parseModule(file, sourceText);
  const state: ScanState = {
    file,
    source: sourceText,
    starts,
    ignoreLines: new IgnoreLines(parsed.comments, starts),
    skipUiSinks: isTestFile(file),
    allowedSet: new Set(options.allowedStrings ?? []),
    ignoreComponents: new Set(options.ignoreComponents ?? Array.from(DEFAULT_IGNORE_COMPONENTS)),
    references: [],
    dynamicPrefixes: new Set(),
    dynamicPatterns: new Set(),
    dynamicKeys: [],
    typedKeys: options.deferKeyTypes === true ? [] : undefined,
    hardcodedTexts: [],
    zodMessages: [],
    zodCheckParams: [],
    translatorEscapes: [],
    spaceJoins: [],
    helperArguments: new WeakSet(),
    translatorNames: new Set(),
    scopes: [new Map<string, Binding>()],
    translationFunctions: new Set(options.translationFunctions ?? []),
    translationHooks: new Set(options.translationHooks ?? []),
    moduleNames: topLevelNames(parsed.program),
    usesMessagesOf: sourceText.includes(MESSAGES_OF),
    usesZod: !isTestFile(file) && ZOD_HINT_RE.test(sourceText),
    zodNames: new Set(["z"]),
    zodFunctions: new Map(),
    zodSchemas: new Set(),
    encoderNames: new Set(),
    encoderSites: new Set(),
    encoderCalls: [],
    typeAliases: new Map(),
    typeNamespaces: new Map(),
    exportedLocals: [],
    reExports: [],
    encoderCodes: [],
    namedFunctions: new Set(),
    hookFunctions: new Set(),
    encoderFunctions: new Set(),
    pendingArguments: [],
    imports: [],
    defaultImports: new Set(),
    namespaceArguments: [],
    importReads: [],
    ignoredComponentDepth: 0,
  };

  visit(state, parsed.program);
  return scanResultOf(state, parseErrorsOf(file, parsed.errors, starts));
}

/** What the scan of a file found, once its AST is walked. */
function scanResultOf(state: ScanState, parseErrors: SourceParseError[]): FileScanResult {
  const { file } = state;
  const { exports, encoderArguments } = finishEncoders(state);
  return {
    file,
    references: state.references,
    dynamicPrefixes: Array.from(state.dynamicPrefixes),
    dynamicPatterns: Array.from(state.dynamicPatterns),
    dynamicKeys: state.dynamicKeys,
    ...(state.typedKeys !== undefined && state.typedKeys.length > 0
      ? { typedKeys: state.typedKeys }
      : {}),
    hardcodedTexts: state.hardcodedTexts,
    zodMessages: state.zodMessages,
    zodCheckParams: state.zodCheckParams,
    translatorEscapes: state.translatorEscapes,
    parseErrors,
    exports,
    reExports: state.reExports,
    encoderCodes: state.encoderCodes,
    encoderArguments,
    imports: state.imports,
    namespaceArguments: state.namespaceArguments,
    importReads: state.importReads,
    suppressions: state.ignoreLines.comments(file),
    spaceJoins: state.spaceJoins,
  };
}
