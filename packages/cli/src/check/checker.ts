import { ICUSyntaxError, parseICU, type IRPart } from "@typedintl/core/syntax/icu";
import {
  type CatalogDuplicateKey,
  type CatalogLeaf,
  type CatalogParseCache,
  type CatalogLoadError,
  type CatalogPosition,
  jsonCatalogFiles,
  type LocaleCatalog,
  placeholdersOf,
} from "../catalog/catalog.js";
import { needsParse } from "../catalog/icu-fast-path.js";
import {
  errorContractSettings,
  getRuleSeverity,
  isRuleOff,
  jsonCatalogHint,
  parseCliConfig,
  type CliConfig,
  type CliConfigInput,
} from "../project/config.js";
import { compileGlobs, matchesAnyGlob } from "../project/source-provider.js";
import type {
  CheckResult,
  CheckRuleId,
  CustomRuleId,
  Diagnostic,
  RuleSeverity,
  SourceProvider,
} from "../types.js";
import {
  checkErrorMessages,
  loadErrorContract,
  type ErrorContract,
  type IcuArgUsage,
} from "./error-rules.js";
import {
  bareCountArgs,
  countedNames,
  coveredByExactCases,
  localePluralCategories,
  singularAfterNumbers,
  plainArgsBesideWord,
  type BareCount,
} from "./plural-categories.js";
import {
  loadProjectInputs,
  type CatalogIndex,
  type DynamicKeyFinding,
  type ExtractedKeyRef,
  type FileScanResult,
  type InputOptions,
  type InputRunOptions,
  type NamespaceFinding,
  type UnreadKeyTypes,
} from "./project-inputs.js";
import {
  createTextRules,
  reportSpaceJoins,
  reportSuppressions,
  type TextRuleInput,
  type TextRules,
} from "./text-rules.js";

const I18NEXT_PLURAL_SUFFIX_RE = /^(.+)_(zero|one|two|few|many|other)$/u;
const TAG_TRIM_RE = /^missing '|unexpected '|'$/gu;
const LIBRARY_PREFIX_RE = /^\[typedintl\]\s*/u;

/** Parser message of an ICU error, without the library's `[typedintl]` prefix. */
export function icuErrorReason(error: unknown): string {
  const message = error instanceof ICUSyntaxError ? error.message : String(error);
  return message.replace(LIBRARY_PREFIX_RE, "");
}

interface ParsedMessageMeta {
  readonly params: ReadonlySet<string>;
  /** How each ICU argument is formatted (ICU messages only). */
  readonly args?: readonly IcuArgUsage[] | undefined;
  readonly tags: ReadonlySet<string>;
  readonly pluralCases: readonly PluralNode[];
  /** Arguments printed as a plain number beside a word, with no plural (ICU messages only). */
  readonly bareCounts?: readonly BareCount[] | undefined;
  /** Arguments printed as a plain value next to a word (ICU messages only). */
  readonly besideWord?: ReadonlySet<string> | undefined;
  /** The parsed message (ICU messages only). */
  readonly parts?: readonly IRPart[] | undefined;
}

interface PluralNode {
  readonly name: string;
  readonly kind: "plural" | "selectordinal";
  readonly cases: ReadonlySet<string>;
  /** The `offset:` the categories are chosen after (exact `=N` cases match the raw count). */
  readonly offset: number;
}

function collectPluralNodes(parts: readonly IRPart[], out: PluralNode[]): void {
  for (const part of parts) {
    if (part.type === "match") {
      if (part.kind === "plural" || part.kind === "selectordinal") {
        out.push({
          name: part.name,
          kind: part.kind,
          cases: new Set(Object.keys(part.cases)),
          offset: part.offset ?? 0,
        });
      }
      for (const branch of Object.values(part.cases)) {
        collectPluralNodes(branch, out);
      }
    } else if (part.type === "tag") {
      collectPluralNodes(part.children, out);
    }
  }
}

/** Every ICU argument with how it is formatted, for `error-param-type-mismatch`. */
function collectArgs(parts: readonly IRPart[], out: IcuArgUsage[]): void {
  for (const part of parts) {
    if (part.type === "var") out.push({ name: part.name, kind: "plain" });
    else if (part.type === "format") out.push({ name: part.name, kind: part.kind });
    else if (part.type === "match") {
      out.push({ name: part.name, kind: part.kind, cases: Object.keys(part.cases) });
      for (const branch of Object.values(part.cases)) collectArgs(branch, out);
    } else if (part.type === "tag") collectArgs(part.children, out);
  }
}

function extractSimpleOrI18nextMeta(
  value: string,
  syntax: "simple" | "i18next",
): ParsedMessageMeta {
  const { params, tags } = placeholdersOf(value, syntax);
  return { params, tags, pluralCases: [] };
}

function setsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const item of left) {
    if (!right.has(item)) return false;
  }
  return true;
}

function formatDiff(expected: ReadonlySet<string>, actual: ReadonlySet<string>): string[] {
  const diffs: string[] = [];
  for (const item of expected) {
    if (!actual.has(item)) diffs.push(`missing '${item}'`);
  }
  for (const item of actual) {
    if (!expected.has(item)) diffs.push(`unexpected '${item}'`);
  }
  return diffs;
}

const I18NEXT_PLURAL_SUFFIXES = ["_zero", "_one", "_two", "_few", "_many", "_other"] as const;

function hasKeyOrPluralForm(
  base: LocaleCatalog,
  key: string,
  syntax: CliConfig["syntax"],
): boolean {
  if (base.leaves.has(key)) return true;
  if (syntax !== "i18next") return false;
  return I18NEXT_PLURAL_SUFFIXES.some((suffix) => base.leaves.has(`${key}${suffix}`));
}

function resolveUndefinedKey(
  ref: ExtractedKeyRef,
  base: LocaleCatalog,
  syntax: CliConfig["syntax"],
): boolean {
  switch (ref.kind) {
    case "key":
      return hasKeyOrPluralForm(base, ref.key, syntax);
    case "list":
      return base.listPaths.has(ref.key) || base.arrayMapPaths.has(ref.key);
    case "map":
      return (
        base.mapPaths.has(ref.key) ||
        base.arrayMapPaths.has(ref.key) ||
        base.listPaths.has(ref.key) ||
        base.containers.has(ref.key)
      );
    case "match":
      if (!base.mapPaths.has(ref.key) && !base.containers.has(ref.key)) return false;
      return ref.matchValue === undefined || base.leaves.has(`${ref.key}.${ref.matchValue}`);
    case "scope":
      return base.containers.has(ref.key);
    case "message":
      return hasKeyOrPluralForm(base, ref.key, syntax) || base.containers.has(ref.key);
    default:
      return false;
  }
}

/**
 * True when `key` sits under a used container or a dynamic prefix. Walks the key's
 * dot-ancestors against Sets so cost is O(key depth), not O(containers + prefixes).
 */
function isCoveredByUsage(
  key: string,
  usedContainers: ReadonlySet<string>,
  dotPrefixAncestors: ReadonlySet<string>,
  otherPrefixes: readonly string[],
): boolean {
  let end = key.lastIndexOf(".");
  while (end > 0) {
    const ancestor = key.slice(0, end);
    if (usedContainers.has(ancestor) || dotPrefixAncestors.has(ancestor)) return true;
    end = key.lastIndexOf(".", end - 1);
  }
  return otherPrefixes.some((prefix) => key.startsWith(prefix));
}

function isKeyIgnoredAsUnused(
  key: string,
  ignorePatterns: readonly string[],
  ignoreGlobs: readonly RegExp[],
): boolean {
  if (ignorePatterns.includes(key)) return true;
  for (const pat of ignorePatterns) {
    if (pat.endsWith(".") && key.startsWith(pat)) return true;
    if (pat.endsWith("*") && key.startsWith(pat.slice(0, -1))) return true;
  }
  return matchesAnyGlob(key, ignoreGlobs);
}

type Emit = (
  rule: CheckRuleId | CustomRuleId,
  defaultSeverity: RuleSeverity,
  diagnostic: Omit<Diagnostic, "rule" | "severity">,
) => void;

/** One parse of an ICU template: its metadata, or the syntax error reason. */
export type IcuOutcome = { readonly meta: ParsedMessageMeta } | { readonly reason: string };

interface CheckContext {
  readonly config: CliConfig;
  readonly catalogs: ReadonlyMap<string, LocaleCatalog>;
  readonly locales: readonly string[];
  readonly emit: Emit;
  /**
   * ICU outcomes by template text (and `count-without-plural` setting), so a message repeated
   * across keys, locales or packages parses once.
   */
  readonly icuCache: Map<string, IcuOutcome>;
  /** The catalog modules by file and by namespace and locale, and the locales' parents. */
  readonly modules: CatalogIndex;
  /** TypeScript types were read for the keys built from variables. */
  readonly keyTypesRead: boolean;
  /** The text rules and custom rules, unless all are off. */
  readonly textRules?: TextRules | undefined;
}

interface MessageSite {
  readonly locale: string;
  readonly key: string;
  readonly leaf: CatalogLeaf;
}

const positionOf = (leaf: CatalogLeaf): { file: string; line: number; column: number } => ({
  file: leaf.file,
  line: leaf.line,
  column: leaf.column,
});

/** `segment` of a path with the locale `from` (`en`, or `en.json` as a name) as `to`. */
function swapLocale(segment: string, from: string, to: string): string {
  if (segment === from) return to;
  return segment.startsWith(`${from}.`) ? `${to}${segment.slice(from.length)}` : segment;
}

/** `file` with its locale segment as `to`'s. */
const swapLocaleSegment = (file: string, from: string, to: string): string =>
  file
    .split("/")
    .map((segment) => swapLocale(segment, from, to))
    .join("/");

/**
 * Where a key the default locale has and `locale` lacks is reported: the locale's file of the
 * key's namespace, or the file it would have when it has none (`noFile`), so `overrides` for the
 * locale's files apply.
 */
function missingKeyAt(
  ctx: CheckContext,
  locale: string,
  targetFiles: readonly string[],
  baseLeaf: CatalogLeaf,
): { file: string; noFile?: string } {
  const namespace = ctx.modules.namespaceOf(baseLeaf.file);
  const file = namespace === undefined ? targetFiles[0] : ctx.modules.fileOf(namespace, locale);
  if (file !== undefined) return { file };
  return {
    file: swapLocaleSegment(baseLeaf.file, ctx.config.defaultLocale, locale),
    noFile: namespace !== undefined && namespace.length > 0 ? `namespace "${namespace}"` : "it",
  };
}

/** `, and in its parent locale "de"`: the parents that lack a key too. */
function parentsNote(parents: readonly string[]): string {
  if (parents.length === 0) return "";
  const quoted = parents.map((parent) => `"${parent}"`);
  return parents.length === 1
    ? `, and in its parent locale ${quoted.join("")}`
    : `, and in its parent locales ${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1) ?? ""}`;
}

const quoteList = (items: readonly string[]): string => items.map((item) => `'${item}'`).join(", ");

function createEmitter(config: CliConfig, diagnostics: Diagnostic[]): Emit {
  return (rule, defaultSeverity, diagnostic) => {
    const severity = getRuleSeverity(config, rule, defaultSeverity, diagnostic.file);
    if (severity === "off") return;
    diagnostics.push({ rule, severity, ...diagnostic });
  };
}

interface UsageInfo {
  readonly usedExactKeys: Set<string>;
  readonly usedContainers: Set<string>;
  readonly dynamicPrefixes: Set<string>;
  /** The prefixes among them that the source files give (not the config's `dynamicPrefixes`). */
  readonly scannedPrefixes: Set<string>;
  /** Templates read through an imported namespace (`checkout.steps.*.title`), compiled. */
  readonly dynamicPatterns: Map<string, RegExp>;
  /**
   * Prefixes and patterns of templates whose variables have finite types: a scan alone takes the
   * keys under them for used, so one the types do not give is `unused-dynamic-key`, not
   * `unused-key`.
   */
  readonly narrowedPrefixes: Set<string>;
  readonly narrowedPatterns: Map<string, RegExp>;
  readonly allRefs: ExtractedKeyRef[];
}

const PATTERN_SPECIAL_RE = /[.+?^${}()|[\]\\]/gu;

/** `a.*.b` as a regular expression: `*` stands for one key segment a template computes. */
const patternRegExp = (pattern: string): RegExp =>
  new RegExp(
    `^${pattern.replaceAll(PATTERN_SPECIAL_RE, String.raw`\$&`).replaceAll("*", "[^.]*")}$`,
    "u",
  );

function recordReference(
  usage: UsageInfo,
  ref: ExtractedKeyRef,
  syntax: CliConfig["syntax"],
): void {
  usage.allRefs.push(ref);
  markUsed(usage, ref, syntax);
}

/** Mark the keys a reference uses. */
function markUsed(usage: UsageInfo, ref: ExtractedKeyRef, syntax: CliConfig["syntax"]): void {
  if (ref.kind !== "key") {
    usage.usedContainers.add(ref.key);
    // A view node may be a message as well as a section.
    if (ref.kind !== "message") return;
  }
  usage.usedExactKeys.add(ref.key);
  if (syntax !== "i18next") return;
  for (const suffix of I18NEXT_PLURAL_SUFFIXES) usage.usedExactKeys.add(`${ref.key}${suffix}`);
}

const DYNAMIC_KEY_HINT =
  'list their prefix in "dynamicPrefixes" (or the keys in "ignoreUnused") so they are not reported as unused.';
/** For a key, when TypeScript types were read: a finite type would have resolved it. */
const TYPED_KEY_HINT = `type the variable as a union of keys, or ${DYNAMIC_KEY_HINT}`;

const DYNAMIC_KEY_WHAT: Readonly<
  Record<DynamicKeyFinding["reason"], (expression: string) => string>
> = {
  namespace: (expression) =>
    `The namespace of \`${expression}\` is not static: calls through this translator are not checked. Pass a string literal, or`,
  key: (expression) =>
    `The key of \`${expression}\` cannot be resolved statically, so it is not checked. If it uses catalog keys,`,
  encoder: (expression) =>
    `The catalog of the form error encoder \`${expression}\` cannot be resolved statically, so the codes passed to it are not checked. Type it with LookupPath<Catalog, "namespace"> (or a type alias of it in the same file), or`,
};

function reportDynamicKey(emit: Emit, finding: DynamicKeyFinding, typesRead: boolean): void {
  const hint = typesRead && finding.reason === "key" ? TYPED_KEY_HINT : DYNAMIC_KEY_HINT;
  emit("dynamic-key", "info", {
    file: finding.file,
    line: finding.line,
    column: finding.column,
    message: `${DYNAMIC_KEY_WHAT[finding.reason](finding.expression)} ${hint}`,
  });
}

/** Parse errors (the file's references are incomplete) and calls whose key is unresolvable. */
function reportScanProblems(emit: Emit, scan: FileScanResult, typesRead: boolean): void {
  for (const error of scan.parseErrors) {
    emit("source-parse-error", "error", {
      file: error.file,
      line: error.line,
      column: error.column,
      message: `Cannot parse ${error.file}: ${error.message}. Its translation calls were not (all) checked.`,
    });
  }
  for (const finding of scan.dynamicKeys) reportDynamicKey(emit, finding, typesRead);
}

/** Literal zod messages, and translators passed on as values. */
function reportZodAndEscapes(emit: Emit, scan: FileScanResult): void {
  for (const finding of scan.zodMessages) {
    emit("hardcoded-zod-message", "warning", {
      file: finding.file,
      line: finding.line,
      column: finding.column,
      message: `Hardcoded validation message "${finding.text}" should come from a translation catalog: pass msg("key"), or a key your zod error map translates.`,
    });
  }
  for (const finding of scan.zodCheckParams) {
    emit("zod-check-params", "warning", {
      file: finding.file,
      line: finding.line,
      column: finding.column,
      message: `zod drops the params option of ${finding.check.startsWith("z.") ? finding.check : `.${finding.check}`}(), so its message never sees them. Pass the values in the message (msg("key", values), an encoder's values), or use .refine() / .superRefine(), which keep params.`,
    });
  }
  for (const finding of scan.translatorEscapes) {
    emit("translator-escape", "info", {
      file: finding.file,
      line: finding.line,
      column: finding.column,
      message: `Translator \`${finding.name}\` is passed on as a value, so the keys used through it are not checked. Call it here and pass the strings (or msg() descriptors) instead.`,
    });
  }
}

/** Collect code references & dynamic prefixes; Check 9: UI-sink hardcoded static wordings. */
/**
 * `scan` with each `typedintl-ignore-next-line` comment marked used when it silences a key the
 * types allow and the default catalog lacks (see {@link ExtractedKeyRef.silenced}).
 */
function withSilencedKeys(ctx: CheckContext, scan: FileScanResult): FileScanResult {
  if (scan.suppressions === undefined) return scan;
  const { config } = ctx;
  const base = ctx.catalogs.get(config.defaultLocale);
  const lines = new Set<number>();
  for (const ref of scan.references) {
    if (ref.silenced === undefined) continue;
    if (base === undefined || !resolveUndefinedKey(ref, base, config.syntax)) {
      lines.add(ref.silenced);
    }
  }
  if (lines.size === 0) return scan;
  return {
    ...scan,
    suppressions: scan.suppressions.map((comment) =>
      !comment.used && lines.has(comment.silences) ? { ...comment, used: true } : comment,
    ),
  };
}

function collectUsage(
  ctx: CheckContext,
  scanResults: readonly FileScanResult[],
  onReferences?: CheckRunOptions["onReferences"],
): UsageInfo {
  const { config, emit } = ctx;
  const usage: UsageInfo = {
    usedExactKeys: new Set(),
    usedContainers: new Set(),
    dynamicPrefixes: new Set(
      config.dynamicPrefixes.map((prefix) => (prefix.endsWith(".") ? prefix : `${prefix}.`)),
    ),
    scannedPrefixes: new Set(),
    dynamicPatterns: new Map(),
    narrowedPrefixes: new Set(),
    narrowedPatterns: new Map(),
    allRefs: [],
  };
  for (const scan of scanResults) {
    reportScanProblems(emit, scan, ctx.keyTypesRead);
    for (const prefix of scan.dynamicPrefixes) {
      usage.dynamicPrefixes.add(prefix);
      usage.scannedPrefixes.add(prefix);
    }
    for (const pattern of scan.dynamicPatterns) {
      if (!usage.dynamicPatterns.has(pattern)) {
        usage.dynamicPatterns.set(pattern, patternRegExp(pattern));
      }
    }
    for (const prefix of scan.narrowedPrefixes ?? []) usage.narrowedPrefixes.add(prefix);
    for (const pattern of scan.narrowedPatterns ?? []) {
      if (!usage.narrowedPatterns.has(pattern)) {
        usage.narrowedPatterns.set(pattern, patternRegExp(pattern));
      }
    }
    for (const ref of scan.references) recordReference(usage, ref, config.syntax);
    for (const finding of scan.hardcodedTexts) {
      emit("hardcoded-text", "warning", {
        file: finding.file,
        line: finding.line,
        column: finding.column,
        message: `Hardcoded UI text "${finding.text}" should be extracted to a translation catalog.`,
      });
    }
    reportZodAndEscapes(emit, scan);
    reportSuppressions(emit, withSilencedKeys(ctx, scan));
    reportSpaceJoins(emit, [...(config.locales ?? []), ...ctx.locales], scan);
  }
  onReferences?.(usage.allRefs.map(({ file, key }) => ({ file, key })));
  return usage;
}

/** Check 1 & 2: Missing & Extra keys across locales. */
function checkCrossLocaleKeys(ctx: CheckContext, baseCatalog: LocaleCatalog): void {
  const { config, emit } = ctx;
  for (const locale of ctx.locales) {
    if (locale === config.defaultLocale) continue;
    const target = ctx.catalogs.get(locale);
    if (!target) continue;

    // A regional locale is sparse: what its parents have, it has (as at run time).
    const parents = ctx.modules.parentsOf(locale).flatMap((parent) => {
      const catalog = ctx.catalogs.get(parent);
      return catalog === undefined ? [] : [{ parent, catalog }];
    });
    for (const [key, baseLeaf] of baseCatalog.leaves) {
      if (target.leaves.has(key)) continue;
      if (parents.some(({ catalog }) => catalog.leaves.has(key))) continue;
      // Another project's namespace has that project's locales.
      if (!ctx.modules.compares(baseLeaf.file, locale)) continue;
      const { file, noFile } = missingKeyAt(ctx, locale, target.files, baseLeaf);
      const absent = noFile === undefined ? "" : ` There is no "${locale}" file for ${noFile}.`;
      const inParents = parentsNote(parents.map(({ parent }) => parent));
      emit("missing-key", "error", {
        locale,
        key,
        file,
        message: `Missing key "${key}" in locale "${locale}" (present in "${config.defaultLocale}")${inParents}.${absent}`,
      });
    }

    for (const [key, targetLeaf] of target.leaves) {
      if (baseCatalog.leaves.has(key)) continue;
      emit("extra-key", "warning", {
        locale,
        key,
        ...positionOf(targetLeaf),
        message: `Orphaned key "${key}" in locale "${locale}" does not exist in "${config.defaultLocale}".`,
      });
    }
  }
}

/** Check 3: Undefined keys referenced in code. */
function checkUndefinedKeys(
  ctx: CheckContext,
  baseCatalog: LocaleCatalog,
  allRefs: readonly ExtractedKeyRef[],
): void {
  for (const ref of allRefs) {
    if (ref.silenced !== undefined || ref.asserted === true) continue;
    if (resolveUndefinedKey(ref, baseCatalog, ctx.config.syntax)) continue;
    const typed = ref.typed === true;
    ctx.emit(typed ? "undefined-typed-key" : "undefined-key", "error", {
      file: ref.file,
      line: ref.line,
      column: ref.column,
      key: ref.key,
      message: typed
        ? `Undefined translation key "${ref.key}" not found in "${ctx.config.defaultLocale}" catalog: the key is built from variables, and their types allow it.`
        : `Undefined translation key "${ref.key}" not found in "${ctx.config.defaultLocale}" catalog.`,
    });
  }
}

/**
 * Default-locale keys referenced from source, by name or through a container (`t.list("steps")`):
 * never more than the catalog holds, unlike the set of referenced names, which also holds
 * undefined keys and i18next plural suffixes.
 */
function countUsedKeys(baseCatalog: LocaleCatalog | undefined, usage: UsageInfo): number {
  if (baseCatalog === undefined) return 0;
  const none: ReadonlySet<string> = new Set();
  let used = 0;
  for (const key of baseCatalog.leaves.keys()) {
    if (usage.usedExactKeys.has(key) || isCoveredByUsage(key, usage.usedContainers, none, [])) {
      used++;
    }
  }
  return used;
}

/** Where a catalog key is written: a file relative to the project, and its line and column. */
interface KeyPosition {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

/**
 * A `dynamicPrefixes` entry the project's own reads leave needed, with the finding a workspace run
 * reports when the packages that import its keys read every one this project does not (`unread`).
 */
export interface PrefixCandidate {
  readonly diagnostic: Diagnostic;
  readonly unread: readonly KeyPosition[];
}

/**
 * Whether source reads a key (by name, through a container, or by a key the types of a variable
 * resolve), leaving out what `dynamicPrefixes` and `ignoreUnused` say.
 */
function readFromSource(usage: UsageInfo): (key: string) => boolean {
  const dotted = new Set<string>();
  const others: string[] = [];
  for (const prefix of usage.scannedPrefixes) {
    if (prefix.endsWith(".")) dotted.add(prefix.slice(0, -1));
    else others.push(prefix);
  }
  const patterns = [...usage.dynamicPatterns.values()];
  return (key) =>
    usage.usedExactKeys.has(key) ||
    isCoveredByUsage(key, usage.usedContainers, dotted, others) ||
    patterns.some((pattern) => pattern.test(key));
}

/**
 * Where the keys of other projects' files that this project reads from source are written
 * (relative to the project), for a run of the whole workspace to weigh against
 * their `dynamicPrefixes`. Empty in any other run.
 */
function foreignReads(
  ctx: CheckContext,
  baseCatalog: LocaleCatalog,
  usage: UsageInfo,
): KeyPosition[] {
  const reads: KeyPosition[] = [];
  if (!ctx.modules.reportsForeignUnused) return reads;
  const covered = readFromSource(usage);
  for (const [key, leaf] of baseCatalog.leaves) {
    if (ctx.modules.foreignNamespaceOf(leaf.file) === undefined || !covered(key)) continue;
    reads.push(positionOf(leaf));
  }
  return reads;
}

/**
 * `dynamicPrefixes` entries the check no longer needs: every key below one is read from source
 * anyway (by name, through a container, or by a key the types of a variable resolve). An entry
 * this project's reads leave needed is returned, for a workspace run to weigh the other packages'.
 */
function checkRedundantPrefixes(
  ctx: CheckContext,
  baseCatalog: LocaleCatalog,
  usage: UsageInfo,
): PrefixCandidate[] {
  const { config } = ctx;
  const candidates: PrefixCandidate[] = [];
  if (config.dynamicPrefixes.length === 0) return candidates;
  const covered = readFromSource(usage);
  for (const entry of new Set(config.dynamicPrefixes)) {
    const prefix = entry.endsWith(".") ? entry : `${entry}.`;
    let keys = 0;
    const unread: KeyPosition[] = [];
    for (const [key, leaf] of baseCatalog.leaves) {
      if (!key.startsWith(prefix)) continue;
      keys++;
      if (!covered(key)) unread.push(positionOf(leaf));
    }
    if (keys === 0) continue;
    if (unread.length === 0) {
      ctx.emit("redundant-dynamic-prefix", "info", {
        key: entry,
        message: `"dynamicPrefixes" entry "${entry}" is no longer needed: the ${keys} key(s) under it are all read from source without it. Remove it from the config.`,
      });
      continue;
    }
    const finding: Diagnostic[] = [];
    createEmitter(config, finding)("redundant-dynamic-prefix", "info", {
      key: entry,
      message: `"dynamicPrefixes" entry "${entry}" is no longer needed: the ${keys} key(s) under it are all read from source, here or by the packages that import them. Remove it from the config.`,
    });
    for (const diagnostic of finding) candidates.push({ diagnostic, unread });
  }
  return candidates;
}

/** Check 4: Unused / dead keys in defaultLocale. */
function checkUnusedKeys(ctx: CheckContext, baseCatalog: LocaleCatalog, usage: UsageInfo): void {
  const { config } = ctx;
  const ignoreGlobs = compileGlobs(config.ignoreUnused);
  const dynamicPrefixSet = new Set<string>();
  const dynamicPrefixesOther: string[] = [];
  for (const prefix of usage.dynamicPrefixes) {
    if (prefix.endsWith(".")) dynamicPrefixSet.add(prefix.slice(0, -1));
    else dynamicPrefixesOther.push(prefix);
  }
  const patterns = [...usage.dynamicPatterns.values()];
  const narrowedPatterns = [...usage.narrowedPatterns.values()];
  const narrowedPrefixes = [...usage.narrowedPrefixes];
  const none: ReadonlySet<string> = new Set();
  for (const [key, leaf] of baseCatalog.leaves) {
    if (usage.usedExactKeys.has(key)) continue;
    if (isCoveredByUsage(key, usage.usedContainers, dynamicPrefixSet, dynamicPrefixesOther)) {
      continue;
    }
    if (patterns.some((pattern) => pattern.test(key))) continue;
    if (isKeyIgnoredAsUnused(key, config.ignoreUnused, ignoreGlobs)) continue;
    const foreign = ctx.modules.foreignNamespaceOf(leaf.file);
    if (foreign !== undefined) {
      // Another project's key: other projects may read it, so only a run of all of them decides.
      if (!ctx.modules.reportsForeignUnused) continue;
      // `ignoreUnused` may name it as its project does (`button.ok` for `packages/ui:button.ok`).
      const colon = foreign.indexOf(":");
      const local = key.slice((colon === -1 ? foreign.length : colon) + 1);
      if (isKeyIgnoredAsUnused(local, config.ignoreUnused, ignoreGlobs)) continue;
    }

    if (
      isCoveredByUsage(key, none, none, narrowedPrefixes) ||
      narrowedPatterns.some((pattern) => pattern.test(key))
    ) {
      ctx.emit("unused-dynamic-key", "info", {
        locale: config.defaultLocale,
        key,
        ...positionOf(leaf),
        message: `Translation key "${key}" in "${config.defaultLocale}" catalog is not read: it is under a key built from variables, and their types never give it.`,
      });
      continue;
    }
    ctx.emit("unused-key", "warning", {
      locale: config.defaultLocale,
      key,
      ...positionOf(leaf),
      message: `Unused translation key "${key}" in "${config.defaultLocale}" catalog.`,
    });
  }
}

/** Check 8: Duplicate source values in defaultLocale. */
function checkDuplicateValues(ctx: CheckContext, baseCatalog: LocaleCatalog): void {
  const { config } = ctx;
  if (isRuleOff(config, "duplicate-value", "warning")) return;
  const valueGroups = new Map<string, Array<{ key: string; leaf: CatalogLeaf }>>();
  for (const [key, leaf] of baseCatalog.leaves) {
    if (leaf.value.length < config.duplicateMinLength) continue;
    const group = valueGroups.get(leaf.value) ?? [];
    group.push({ key, leaf });
    valueGroups.set(leaf.value, group);
  }

  for (const [value, entries] of valueGroups) {
    const first = entries[0];
    if (entries.length < 2 || !first) continue;
    const others = entries
      .slice(1)
      .map((entry) => `"${entry.key}"`)
      .join(", ");
    ctx.emit("duplicate-value", "warning", {
      locale: config.defaultLocale,
      key: first.key,
      ...positionOf(first.leaf),
      message: `Duplicate source value "${value}" shared by "${first.key}" and ${others}.`,
    });
  }
}

/** No defaultLocale catalog found: any code reference is undefined. */
function reportMissingBaseCatalog(ctx: CheckContext, allRefs: readonly ExtractedKeyRef[]): void {
  for (const ref of allRefs) {
    if (ref.silenced !== undefined) continue;
    ctx.emit(ref.typed === true ? "undefined-typed-key" : "undefined-key", "error", {
      file: ref.file,
      line: ref.line,
      column: ref.column,
      key: ref.key,
      message: `Undefined translation key "${ref.key}" (default locale "${ctx.config.defaultLocale}" catalog not found).`,
    });
  }
}

/**
 * A missing `other` breaks formatting (error); other missing CLDR categories (French `many`)
 * fall back to `other` at runtime, so they are a warning. `rules` overrides both.
 */
const pluralSeverity = (missing: readonly string[]): "error" | "warning" =>
  missing.includes("other") ? "error" : "warning";

/** Check 7: CLDR plural category completeness for one ICU plural node. */
function checkIcuPlural(ctx: CheckContext, site: MessageSite, plural: PluralNode): void {
  const type = plural.kind === "selectordinal" ? "ordinal" : "cardinal";
  const info = localePluralCategories(site.locale, type);
  const invalid = info.known
    ? [...plural.cases].filter((cat) => !cat.startsWith("=") && !info.categories.includes(cat))
    : [];
  if (invalid.length > 0) {
    // A dead branch never shows, but the text is no wrong output either, and the categories come
    // from the runtime's ICU data, which changes (Node 24 dropped Hebrew `many`): a warning.
    ctx.emit("plural-invalid-category", "warning", {
      locale: site.locale,
      key: site.key,
      ...positionOf(site.leaf),
      message: `Impossible ${type} plural ${invalid.length > 1 ? "categories" : "category"} ${quoteList(invalid)} for "${site.key}" (${plural.name}) in "${site.locale}": the locale only has ${quoteList(info.categories)}, so ${invalid.length > 1 ? "these branches are" : "this branch is"} never chosen. Use an exact \`=N\` branch for one number${type === "cardinal" ? ", or selectordinal for ranks" : ""}.`,
    });
  }
  const missing = info.categories.filter(
    (cat) => !plural.cases.has(cat) && !coveredByExactCases(info, cat, plural.cases, plural.offset),
  );
  if (missing.length === 0) return;
  ctx.emit("plural-completeness", pluralSeverity(missing), {
    locale: site.locale,
    key: site.key,
    ...positionOf(site.leaf),
    message: `Incomplete CLDR ${type} plural categories for "${site.key}" (${plural.name}) in "${site.locale}": missing ${quoteList(missing)}.`,
  });
}

/**
 * Parse an ICU template into the metadata the rules read (pure, so outcomes are cacheable). Plain
 * text (no `<{}'\\`) is what the runtime returns as-is: no parse, nothing to report.
 */
function parseIcuOutcome(value: string, withCounts: boolean): IcuOutcome {
  if (!needsParse(value)) {
    const parts: readonly IRPart[] = value.length === 0 ? [] : [{ type: "text", value }];
    return {
      meta: {
        params: new Set(),
        args: [],
        tags: new Set(),
        pluralCases: [],
        besideWord: new Set(),
        parts,
      },
    };
  }
  let parsed: ReturnType<typeof parseICU>;
  try {
    parsed = parseICU(value);
  } catch (error) {
    return { reason: icuErrorReason(error) };
  }
  const pluralCases: PluralNode[] = [];
  collectPluralNodes(parsed.ir.parts, pluralCases);
  const args: IcuArgUsage[] = [];
  collectArgs(parsed.ir.parts, args);
  const bareCounts = withCounts ? bareCountArgs(parsed.ir.parts) : [];
  return {
    meta: {
      params: new Set(parsed.params),
      args,
      tags: new Set(parsed.tags),
      pluralCases,
      bareCounts,
      besideWord: plainArgsBesideWord(parsed.ir.parts),
      parts: parsed.ir.parts,
    },
  };
}

/** Check 5 (ICU syntax) and Check 7 for one ICU message; records its metadata for parity. */
function analyzeIcuLeaf(
  ctx: CheckContext,
  site: MessageSite,
  localeMeta: Map<string, ParsedMessageMeta>,
): void {
  const { value } = site.leaf;
  const withCounts = !isRuleOff(ctx.config, "count-without-plural", "off");
  // By the rule's setting too: the packages of a workspace share the cache, in no fixed order.
  const key = withCounts ? value : `\0${value}`;
  let outcome = ctx.icuCache.get(key);
  if (outcome === undefined) {
    outcome = parseIcuOutcome(value, withCounts);
    ctx.icuCache.set(key, outcome);
  }
  if ("reason" in outcome) {
    ctx.emit("icu-syntax", "error", {
      locale: site.locale,
      key: site.key,
      ...positionOf(site.leaf),
      message: `Invalid ICU syntax in "${site.key}" (${site.locale}): ${outcome.reason}`,
    });
    return;
  }
  localeMeta.set(site.key, outcome.meta);
  for (const plural of outcome.meta.pluralCases) checkIcuPlural(ctx, site, plural);
}

/**
 * The counts a message of `locale` prints bare beside a noun. A translation follows its default
 * message (`base`): an argument the default pluralises is `plural-parity`'s, and a count that
 * reads as no noun there (`{count} selected`) is no noun in the translation either.
 */
function bareCountNames(
  meta: ParsedMessageMeta,
  locale: string,
  base: ParsedMessageMeta | undefined,
  defaultLocale: string,
): string[] {
  const names = [...countedNames(meta.bareCounts ?? [], locale)];
  if (base === undefined) return names;
  const pluralised = new Set(base.pluralCases.map((node) => node.name));
  const counted = countedNames(base.bareCounts ?? [], defaultLocale);
  return names.filter((name) => !pluralised.has(name) && counted.has(name));
}

/**
 * `count-without-plural`: a count printed as a plain number in a locale with several categories.
 * Off unless configured.
 */
function checkBareCounts(
  ctx: CheckContext,
  parsedByLocale: ReadonlyMap<string, ReadonlyMap<string, ParsedMessageMeta>>,
): void {
  if (isRuleOff(ctx.config, "count-without-plural", "off")) return;
  const { defaultLocale } = ctx.config;
  const base = parsedByLocale.get(defaultLocale);
  for (const locale of ctx.locales) {
    const info = localePluralCategories(locale, "cardinal");
    if (!info.known || info.categories.length < 2 || singularAfterNumbers(locale)) continue;
    for (const [key, meta] of parsedByLocale.get(locale) ?? []) {
      const baseMeta = locale === defaultLocale ? undefined : base?.get(key);
      const names = bareCountNames(meta, locale, baseMeta, defaultLocale);
      const leaf = ctx.catalogs.get(locale)?.leaves.get(key);
      if (names.length === 0 || leaf === undefined) continue;
      ctx.emit("count-without-plural", "off", {
        locale,
        key,
        ...positionOf(leaf),
        message: `"${key}" (${locale}) prints ${quoteList(names.map((name) => `{${name}}`))} as a plain number beside a word; "${locale}" has plural forms (${info.categories.join(", ")}), so the word cannot agree with it. Use {${names[0] ?? ""}, plural, ...}.`,
      });
    }
  }
}

interface I18nextPluralGroup {
  readonly categories: Set<string>;
  readonly firstLeaf: CatalogLeaf;
}

function trackI18nextPlural(
  groups: Map<string, I18nextPluralGroup>,
  key: string,
  leaf: CatalogLeaf,
): void {
  const pluralMatch = I18NEXT_PLURAL_SUFFIX_RE.exec(key);
  const baseKey = pluralMatch?.[1];
  const category = pluralMatch?.[2];
  if (baseKey === undefined || category === undefined) return;
  const group = groups.get(baseKey) ?? { categories: new Set<string>(), firstLeaf: leaf };
  groups.set(baseKey, group);
  group.categories.add(category);
}

function checkI18nextPlurals(
  ctx: CheckContext,
  locale: string,
  groups: ReadonlyMap<string, I18nextPluralGroup>,
): void {
  const required = localePluralCategories(locale, "cardinal").categories;
  for (const [baseKey, group] of groups) {
    const missing = required.filter((cat) => !group.categories.has(cat));
    if (missing.length === 0) continue;
    ctx.emit("plural-completeness", pluralSeverity(missing), {
      locale,
      key: baseKey,
      ...positionOf(group.firstLeaf),
      message: `Incomplete CLDR plural suffixes for "${baseKey}" in "${locale}": missing ${quoteList(missing)}.`,
    });
  }
}

function analyzeLocaleMessages(
  ctx: CheckContext,
  locale: string,
  catalog: LocaleCatalog,
): Map<string, ParsedMessageMeta> {
  const { syntax } = ctx.config;
  const localeMeta = new Map<string, ParsedMessageMeta>();
  const i18nextPluralGroups = new Map<string, I18nextPluralGroup>();

  for (const [key, leaf] of catalog.leaves) {
    if (leaf.value.trim() === "") {
      // A blank string can be meant (a suffix a locale leaves out): a warning, `rules` raises it.
      ctx.emit("empty-message", "warning", {
        locale,
        key,
        ...positionOf(leaf),
        message: `Empty translation for "${key}" in "${locale}": it would render as blank text.`,
      });
    }
    if (syntax === "icu") {
      analyzeIcuLeaf(ctx, { locale, key, leaf }, localeMeta);
      ctx.textRules?.message({ locale, key, leaf, parts: localeMeta.get(key)?.parts });
      continue;
    }
    localeMeta.set(key, extractSimpleOrI18nextMeta(leaf.value, syntax));
    ctx.textRules?.message({ locale, key, leaf, parts: undefined });
    if (syntax === "i18next") trackI18nextPlural(i18nextPluralGroups, key, leaf);
  }

  if (syntax === "i18next") checkI18nextPlurals(ctx, locale, i18nextPluralGroups);
  return localeMeta;
}

/** Checks 5, 7: ICU syntax and CLDR plural completeness; collects metadata for check 6. */
function analyzeMessages(ctx: CheckContext): Map<string, Map<string, ParsedMessageMeta>> {
  const parsedByLocale = new Map<string, Map<string, ParsedMessageMeta>>();
  for (const locale of ctx.locales) {
    const catalog = ctx.catalogs.get(locale);
    if (catalog) parsedByLocale.set(locale, analyzeLocaleMessages(ctx, locale, catalog));
  }
  return parsedByLocale;
}

/**
 * Param names `key` accepts in the default-locale catalog: arguments plus tag renderers, the first
 * segment of i18next `{{a.b}}` paths, and `count` across i18next plural forms. `undefined` when
 * the key has no parsed message (undefined keys are reported separately).
 */
function declaredParams(
  meta: ReadonlyMap<string, ParsedMessageMeta>,
  key: string,
  syntax: CliConfig["syntax"],
): ReadonlySet<string> | undefined {
  const forms: ParsedMessageMeta[] = [];
  const direct = meta.get(key);
  if (direct) forms.push(direct);
  else if (syntax === "i18next") {
    for (const suffix of I18NEXT_PLURAL_SUFFIXES) {
      const form = meta.get(`${key}${suffix}`);
      if (form) forms.push(form);
    }
  }
  if (forms.length === 0) return undefined;
  const names = new Set<string>(direct ? [] : ["count"]);
  for (const form of forms) {
    for (const param of form.params) names.add(param.split(".")[0] ?? param);
    for (const tag of form.tags) names.add(tag);
  }
  return names;
}

/** Check 10: call-site params vs the placeholders the default-locale message declares. */
function checkCallParams(
  ctx: CheckContext,
  baseMeta: ReadonlyMap<string, ParsedMessageMeta>,
  allRefs: readonly ExtractedKeyRef[],
): void {
  // Keys are referenced from many call sites: derive each key's declared params once.
  const declaredByKey = new Map<string, ReadonlySet<string> | undefined>();
  for (const ref of allRefs) {
    if (ref.kind !== "key" || ref.params === undefined) continue;
    let declared = declaredByKey.get(ref.key);
    if (!declaredByKey.has(ref.key)) {
      declared = declaredParams(baseMeta, ref.key, ctx.config.syntax);
      declaredByKey.set(ref.key, declared);
    }
    if (declared === undefined) continue;
    const provided = new Set(ref.params);
    const at = { file: ref.file, line: ref.line, column: ref.column, key: ref.key };
    const missing = [...declared].filter((name) => !provided.has(name));
    if (missing.length > 0) {
      ctx.emit("missing-param", "error", {
        ...at,
        message: `Missing param${missing.length > 1 ? "s" : ""} ${quoteList(missing)} for "${ref.key}".`,
      });
    }
    const unknown = ref.params.filter((name) => !declared.has(name));
    if (unknown.length > 0) {
      ctx.emit("unknown-param", "warning", {
        ...at,
        message: `Unknown param${unknown.length > 1 ? "s" : ""} ${quoteList(unknown)} for "${ref.key}" (not used by the "${ctx.config.defaultLocale}" message).`,
      });
    }
  }
}

/** The value type an ICU argument kind needs; `{x}` takes anything. */
const ARG_VALUE_TYPE: Readonly<Record<IcuArgUsage["kind"], string | undefined>> = {
  plain: undefined,
  number: "number",
  plural: "number",
  selectordinal: "number",
  date: "date",
  time: "date",
  select: "string",
};

/** Value types each argument needs, by name (`{d, date}` needs a date). */
function argValueTypes(meta: ParsedMessageMeta): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const arg of meta.args ?? []) {
    const type = ARG_VALUE_TYPE[arg.kind];
    if (type === undefined) continue;
    let types = out.get(arg.name);
    if (!types) {
      types = new Set();
      out.set(arg.name, types);
    }
    types.add(type);
  }
  return out;
}

/** Arguments both messages format as different value types (`{d, date}` vs `{d, number}`). */
function argTypeDiffs(expected: ParsedMessageMeta, actual: ParsedMessageMeta): string[] {
  const want = argValueTypes(expected);
  const diffs: string[] = [];
  for (const [name, types] of argValueTypes(actual)) {
    const wanted = want.get(name);
    if (wanted === undefined || setsEqual(wanted, types)) continue;
    diffs.push(`argument {${name}} as ${[...types].join("/")} (expected ${[...wanted].join("/")})`);
  }
  return diffs;
}

function parityDiffs(expected: ParsedMessageMeta, actual: ParsedMessageMeta): string[] {
  const diffs: string[] = argTypeDiffs(expected, actual);
  if (!setsEqual(expected.params, actual.params)) {
    for (const diff of formatDiff(expected.params, actual.params)) {
      diffs.push(`placeholder ${diff}`);
    }
  }
  if (!setsEqual(expected.tags, actual.tags)) {
    for (const diff of formatDiff(expected.tags, actual.tags)) {
      const state = diff.startsWith("missing") ? "missing" : "unexpected";
      diffs.push(`tag <${diff.replaceAll(TAG_TRIM_RE, "")}> (${state})`);
    }
  }
  return diffs;
}

interface ParityTarget {
  readonly locale: string;
  readonly catalog: LocaleCatalog;
  readonly meta: ReadonlyMap<string, ParsedMessageMeta>;
}

/** The plural (or ordinal) nodes of `expected` that `actual` prints as something else. */
function checkPluralParity(
  ctx: CheckContext,
  key: string,
  expected: ParsedMessageMeta,
  target: { readonly locale: string; readonly leaf: CatalogLeaf; readonly meta: ParsedMessageMeta },
): void {
  const lost: string[] = [];
  for (const node of expected.pluralCases) {
    // Only reported while the argument is still used: a dropped placeholder is `icu-parity`'s.
    if (!target.meta.params.has(node.name)) continue;
    // `ru: "Элементов: {count}"` rephrases the noun away: only a value beside a word is lost.
    if (target.meta.besideWord?.has(node.name) !== true) continue;
    if (
      target.meta.pluralCases.some((other) => other.name === node.name && other.kind === node.kind)
    )
      continue;
    const type = node.kind === "selectordinal" ? "ordinal" : "cardinal";
    const info = localePluralCategories(target.locale, type);
    // A locale with only `other` (ja, zh, th, ko) has nothing to agree: a plain {count} is right.
    if (!info.known || info.categories.length < 2) continue;
    // So is one whose nouns stay singular after a number (tr "{count} dosya").
    if (type === "cardinal" && singularAfterNumbers(target.locale)) continue;
    lost.push(`{${node.name}, ${node.kind}}`);
  }
  if (lost.length === 0) return;
  // Some nouns have one form for every count (de "Fehler"): only a reader can tell, so a warning.
  ctx.emit("plural-parity", "warning", {
    locale: target.locale,
    key,
    ...positionOf(target.leaf),
    message: `Plural lost in "${key}" (${target.locale} vs ${ctx.config.defaultLocale}): the "${ctx.config.defaultLocale}" message uses ${[...new Set(lost)].join(", ")}, so "${target.locale}" must use it too; "${target.locale}" has plural forms that a plain value cannot agree with.`,
  });
}

function checkLocaleParity(
  ctx: CheckContext,
  baseMeta: ReadonlyMap<string, ParsedMessageMeta>,
  target: ParityTarget,
): void {
  for (const [key, expected] of baseMeta) {
    const actual = target.meta.get(key);
    const leaf = target.catalog.leaves.get(key);
    if (!actual || !leaf) continue;
    checkPluralParity(ctx, key, expected, { locale: target.locale, leaf, meta: actual });
    const diffs = parityDiffs(expected, actual);
    if (diffs.length === 0) continue;
    ctx.emit("icu-parity", "error", {
      locale: target.locale,
      key,
      ...positionOf(leaf),
      message: `Placeholder/tag mismatch in "${key}" (${target.locale} vs ${ctx.config.defaultLocale}): ${diffs.join(", ")}.`,
    });
  }
}

/** Check 6: Cross-locale ICU / simple placeholder & rich-text tag parity. */
function checkParity(
  ctx: CheckContext,
  baseMeta: ReadonlyMap<string, ParsedMessageMeta>,
  parsedByLocale: ReadonlyMap<string, ReadonlyMap<string, ParsedMessageMeta>>,
): void {
  for (const locale of ctx.locales) {
    if (locale === ctx.config.defaultLocale) continue;
    const catalog = ctx.catalogs.get(locale);
    const meta = parsedByLocale.get(locale);
    if (catalog && meta) checkLocaleParity(ctx, baseMeta, { locale, catalog, meta });
  }
}

function reportInvalidCatalogs(emit: Emit, errors: readonly CatalogLoadError[]): void {
  for (const error of errors) {
    emit("invalid-catalog", "error", {
      file: error.file,
      line: error.line,
      column: error.column,
      message: `Cannot parse catalog ${error.file}: ${error.message}. Its messages were skipped.`,
    });
  }
}

const formatPosition = (at: CatalogPosition): string => `${at.file}:${at.line}:${at.column}`;

/** Keys defined twice for a locale, reported at both definitions. */
function reportDuplicateKeys(emit: Emit, duplicates: readonly CatalogDuplicateKey[]): void {
  for (const duplicate of duplicates) {
    const { key, locale, previous } = duplicate;
    if (duplicate.namespace !== undefined) {
      const where = `"${key}" in locale "${locale}" lies where the namespace "${duplicate.namespace}" (${previous.file}) is`;
      emit("duplicate-key", duplicate.collides === true ? "error" : "warning", {
        locale,
        key,
        file: duplicate.file,
        line: duplicate.line,
        column: duplicate.column,
        message:
          duplicate.collides === true
            ? `${where}, and one of them has a message where the other has words: the app merges both into one tree, so whichever loads last hides the other, and export and import cannot tell their words apart. Rename the key, or move it into that namespace.`
            : `${where}: both load, but export and import cannot tell their words apart. Rename the key, or move it into that namespace.`,
      });
      continue;
    }
    emit("duplicate-key", "error", {
      locale,
      key,
      file: duplicate.file,
      line: duplicate.line,
      column: duplicate.column,
      message: `Duplicate key "${key}" in locale "${locale}": this definition replaces the one at ${formatPosition(previous)}.`,
    });
    emit("duplicate-key", "error", {
      locale,
      key,
      ...previous,
      message: `Duplicate key "${key}" in locale "${locale}": this definition is ignored, ${formatPosition(duplicate)} replaces it.`,
    });
  }
}

/** Every `catalogs` glob, each with the locale it is declared for (per-locale maps). */
function catalogGlobsOf(config: CliConfig): readonly string[] {
  const { catalogs } = config;
  if (Array.isArray(catalogs)) return catalogs;
  return Object.values(catalogs).flatMap((patterns) =>
    Array.isArray(patterns) ? patterns : [patterns],
  );
}

/**
 * A `catalogs` pattern that matches no file, and a default locale without a catalog, fail the
 * check: either one (a path typo, a missing config) would otherwise check nothing and pass.
 */
function reportMissingCatalogs(
  ctx: CheckContext,
  catalogFiles: ReadonlySet<string>,
  baseCatalog: LocaleCatalog | undefined,
): void {
  const files = [...catalogFiles];
  for (const glob of catalogGlobsOf(ctx.config)) {
    const matchers = compileGlobs([glob]);
    if (files.some((file) => matchesAnyGlob(file, matchers))) continue;
    ctx.emit("invalid-catalog", "error", {
      message: `The catalogs pattern "${glob}" matched no file. Fix the path in the config's "catalogs".`,
    });
  }
  if (baseCatalog !== undefined && baseCatalog.files.length > 0) return;
  const found = ctx.locales.filter((locale) => (ctx.catalogs.get(locale)?.files.length ?? 0) > 0);
  ctx.emit("invalid-catalog", "error", {
    locale: ctx.config.defaultLocale,
    message: `No catalog for the default locale "${ctx.config.defaultLocale}"${found.length > 0 ? ` (found: ${found.join(", ")})` : ""}. Add it, or set "defaultLocale" (or --default-locale) to a locale that has one.`,
  });
}

/**
 * Without a default-locale catalog, keys are compared across the locales that have one: a key one
 * of them defines and another lacks is `missing-key` there.
 */
function checkCrossLocaleKeysWithoutBase(ctx: CheckContext): void {
  const present = ctx.locales.flatMap((locale) => {
    const catalog = ctx.catalogs.get(locale);
    return catalog !== undefined && catalog.files.length > 0 ? [catalog] : [];
  });
  const firstOwner = new Map<string, LocaleCatalog>();
  for (const catalog of present) {
    for (const key of catalog.leaves.keys()) if (!firstOwner.has(key)) firstOwner.set(key, catalog);
  }
  for (const catalog of present) {
    for (const [key, owner] of firstOwner) {
      if (catalog.leaves.has(key)) continue;
      ctx.emit("missing-key", "error", {
        locale: catalog.locale,
        key,
        file: catalog.files[0] ?? owner.files[0] ?? "",
        message: `Missing key "${key}" in locale "${catalog.locale}" (present in "${owner.locale}").`,
      });
    }
  }
}

/** One finding per unsupported extension, instead of a parse error per file. */
function reportUnsupportedSources(emit: Emit, files: readonly string[]): void {
  const byExtension = new Map<string, string[]>();
  for (const file of files) {
    const extension = file.slice(file.lastIndexOf("."));
    const list = byExtension.get(extension) ?? [];
    list.push(file);
    byExtension.set(extension, list);
  }
  for (const [extension, list] of byExtension) {
    const more = list.length > 1 ? ` and ${list.length - 1} more` : "";
    emit("source-parse-error", "error", {
      file: list[0],
      message: `${extension} files are not supported (${list[0]}${more}): typedintl check reads only JavaScript and TypeScript, so they were not checked. Remove "**/*${extension}" from "include", or move their translation calls into .ts/.tsx modules.`,
    });
  }
}

function reportNoFiles(emit: Emit, config: CliConfig, codeFiles: readonly string[]): void {
  if (codeFiles.length > 0) return;
  emit("no-files", "warning", {
    message: `No source files matched include patterns (${config.include.join(", ")}). Nothing was checked for code references.`,
  });
}

/**
 * Types that keys built from variables needed and that could not be read: those keys were resolved
 * by their syntax alone, so a key their types allow and the catalog lacks may have gone unreported.
 * Reported at the first such key of each file, so `--files` keeps it for a listed file.
 */
function reportUnreadKeyTypes(emit: Emit, unread: UnreadKeyTypes | undefined): void {
  if (unread === undefined) return;
  for (const at of unread.at) {
    emit("key-types-unread", "warning", {
      ...at,
      message: `TypeScript types were not read (${unread.reason}): the keys built from variables in this file were resolved by their syntax alone, so undefined-typed-key was not checked. Fix the cause, or set "keyTypes": false to check without types.`,
    });
  }
}

/** The `errors.registry` contracts that are configured and load. */
async function loadContracts(
  sources: SourceProvider,
  config: CliConfig,
  emit: Emit,
): Promise<ErrorContract[]> {
  const loaded = await Promise.all(
    errorContractSettings(config.errors).map((settings) =>
      loadErrorContract(sources, settings, emit),
    ),
  );
  return loaded.filter((contract) => contract !== undefined);
}

/** A key a source file reads (internal: the CLI's `--files` collects them): the file, relative to its project, and the full dotted key. */
export interface KeyReference {
  readonly file: string;
  readonly key: string;
  /** The workspace package's directory; absent for a single project. */
  readonly project?: string | undefined;
}

/** Runtime options for {@link checkProject} that are not part of the config file. */
export interface CheckOptions extends InputOptions {
  /**
   * Render every error code in every locale with sample params (`typedintl check --render-errors`);
   * needs `errors.registry`.
   */
  readonly renderErrors?: boolean | undefined;
}

/**
 * {@link CheckOptions} and what only the CLI and the tests use (internal, not exported from the
 * package).
 */
export interface CheckRunOptions extends CheckOptions, InputRunOptions {
  /**
   * Custom rules passed in code, used instead of the config's `customRules` module (which needs a
   * disk source).
   */
  readonly customRules?: TextRuleInput["customRules"] | undefined;
  /**
   * Called once with every key the sources reference (`check --files` relates a source file to the
   * catalogs it reads). Workspace runs add `project`.
   */
  readonly onReferences?: ((references: readonly KeyReference[]) => void) | undefined;
}

/**
 * What one check can reuse from an earlier one in the same run: parsed catalog files, by path and
 * content, and ICU parse outcomes, by message. Packages of a workspace that import one shared
 * catalog then parse it, and its messages, once. Internal: `checkWorkspace` holds one per run.
 */
export interface CheckCache {
  /** Parsed catalog files; unset, each check parses its own. */
  readonly catalogs?: CatalogParseCache | undefined;
  readonly icu: Map<string, IcuOutcome>;
}

/**
 * Run the stateless `typedintl` project check: missing, extra, undefined and unused keys, ICU
 * syntax and parity, plural completeness, call-site params, duplicate values and hardcoded text,
 * plus the error-contract rules when `errors.registry` is configured.
 *
 * @param sources - Where catalogs and source files are read from.
 * @param rawConfig - CLI config (same shape as `typedintl.config.json`); defaults apply.
 * @param options - Runtime options such as a debug sink.
 * @returns Diagnostics and counts; `passed` is `false` when any error was reported.
 * @example
 * ```ts
 * const result = await checkProject(createDiskSourceProvider(), { defaultLocale: "en" });
 * process.stdout.write(prettyFormatter.render(result));
 * process.exitCode = result.passed ? 0 : 1;
 * ```
 */
export function checkProject(
  sources: SourceProvider,
  rawConfig?: CliConfigInput,
  options: CheckOptions = {},
): Promise<CheckResult> {
  return checkProjectCached(sources, rawConfig, options, { icu: new Map() }).then(
    ({ result }) => result,
  );
}

/** A {@link checkProjectCached} run: the result and the catalog files it read. */
export interface CachedCheck {
  readonly result: CheckResult;
  /**
   * Catalog files the `catalogs` patterns matched, and those of the namespaces the project imports
   * from other projects, relative to the project.
   */
  readonly catalogFiles: ReadonlySet<string>;
  /** `dynamicPrefixes` entries other packages' reads may make redundant (see {@link PrefixCandidate}). */
  readonly prefixCandidates: readonly PrefixCandidate[];
  /**
   * Where the keys of other projects' files the project reads from source are written (relative to
   * the project); filled only in a run of the whole workspace.
   */
  readonly foreignReads: readonly KeyPosition[];
}

/** The error rules of every registry, and with `render` each code rendered in every locale. */
async function checkErrorContracts(
  ctx: CheckContext,
  contracts: readonly ErrorContract[],
  parsedByLocale: Parameters<typeof checkErrorMessages>[2],
  render: boolean,
): Promise<void> {
  if (contracts.length === 0) return;
  const errorCtx = { ...ctx, defaultLocale: ctx.config.defaultLocale };
  checkErrorMessages(errorCtx, contracts, parsedByLocale);
  if (!render) return;
  // Loaded on demand: rendering pulls in the runtime and every syntax adapter.
  const { renderErrorMessages } = await import("./render-errors.js");
  for (const contract of contracts) {
    renderErrorMessages({ ctx: errorCtx, contract, syntax: ctx.config.syntax });
  }
}

/**
 * The key rules: against the default locale's catalog when there is one. Returns the
 * `dynamicPrefixes` entries a workspace run may find redundant.
 */
function checkKeys(
  ctx: CheckContext,
  baseCatalog: LocaleCatalog | undefined,
  usage: UsageInfo,
): Pick<CachedCheck, "prefixCandidates" | "foreignReads"> {
  if (!baseCatalog) {
    reportMissingBaseCatalog(ctx, usage.allRefs);
    checkCrossLocaleKeysWithoutBase(ctx);
    return { prefixCandidates: [], foreignReads: [] };
  }
  checkCrossLocaleKeys(ctx, baseCatalog);
  checkUndefinedKeys(ctx, baseCatalog, usage.allRefs);
  checkUnusedKeys(ctx, baseCatalog, usage);
  const prefixCandidates = checkRedundantPrefixes(ctx, baseCatalog, usage);
  checkDuplicateValues(ctx, baseCatalog);
  return { prefixCandidates, foreignReads: foreignReads(ctx, baseCatalog, usage) };
}

/** {@link checkProject}, reusing what `cache` holds from earlier checks of the same run. */
export async function checkProjectCached(
  sources: SourceProvider,
  rawConfig: CliConfigInput | undefined,
  options: CheckRunOptions,
  cache: CheckCache,
): Promise<CachedCheck> {
  const config = parseCliConfig(rawConfig ?? {});
  const json = await jsonCatalogFiles(sources, config);
  const inputs = await loadProjectInputs(sources, config, options, cache.catalogs);
  const { unsupported, catalogFiles, codeFiles, loaded, scans } = inputs;
  const { catalogs } = loaded;
  // Only JSON catalogs: every key would be undefined, so the check stops at them.
  if (json.length > 0 && loaded.modules.length === 0) {
    return {
      result: jsonCatalogsResult(config, json),
      catalogFiles: new Set(),
      prefixCandidates: [],
      foreignReads: [],
    };
  }

  const diagnostics: Diagnostic[] = jsonCatalogDiagnostics(config, json, "");
  const emit = createEmitter(config, diagnostics);
  reportInvalidCatalogs(emit, loaded.errors);
  reportDuplicateKeys(emit, loaded.duplicates);
  const modules = inputs.catalogIndex;
  const baseCatalog = catalogs.get(config.defaultLocale);
  const textInput = { config, emit, modules, baseCatalog };
  const textRules = await createTextRules(textInput, sources, options.customRules);
  const locales = Array.from(catalogs.keys()).toSorted();
  const ctx: CheckContext = {
    config,
    catalogs,
    locales,
    emit,
    icuCache: cache.icu,
    modules,
    keyTypesRead: inputs.keyTypesRead,
    textRules,
  };

  reportUnsupportedSources(emit, unsupported);
  reportNoFiles(emit, config, codeFiles);
  reportUnreadKeyTypes(emit, inputs.keyTypesUnread);
  const usage = collectUsage(ctx, scans, options.onReferences);
  reportNamespaceFindings(emit, inputs.namespaceFindings);
  const contracts = await loadContracts(sources, config, emit);
  // `message(problem)` looks error messages up by code: the error rules own those sections.
  for (const contract of contracts) {
    for (const namespace of contract.namespaces) usage.usedContainers.add(namespace);
  }

  reportMissingCatalogs(ctx, catalogFiles, baseCatalog);
  const keys = checkKeys(ctx, baseCatalog, usage);

  const parsedByLocale = analyzeMessages(ctx);
  checkBareCounts(ctx, parsedByLocale);
  textRules?.finish();
  const baseMeta = parsedByLocale.get(config.defaultLocale);
  if (baseCatalog && baseMeta) {
    checkParity(ctx, baseMeta, parsedByLocale);
    checkCallParams(ctx, baseMeta, usage.allRefs);
  }
  await checkErrorContracts(ctx, contracts, parsedByLocale, options.renderErrors === true);

  const { errors, warnings, infos } = countSeverities(diagnostics);
  const result: CheckResult = {
    diagnostics,
    errors,
    warnings,
    infos,
    passed: errors === 0 && (!config.failOnWarnings || warnings === 0),
    stats: {
      filesScanned: codeFiles.length,
      locales,
      totalKeys: baseCatalog ? baseCatalog.leaves.size : 0,
      usedKeys: countUsedKeys(baseCatalog, usage),
    },
  };
  return { result, catalogFiles: inputs.readCatalogFiles, ...keys };
}

function countSeverities(diagnostics: readonly Diagnostic[]): {
  errors: number;
  warnings: number;
  infos: number;
} {
  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === "error") errors++;
    else if (diagnostic.severity === "warning") warnings++;
    else infos++;
  }
  return { errors, warnings, infos };
}

/**
 * One `invalid-catalog` error per JSON catalog, whatever the rules say: its words are not loaded.
 */
function jsonCatalogDiagnostics(
  config: CliConfig,
  files: readonly string[],
  after: string,
): Diagnostic[] {
  if (files.length === 0) return [];
  const hint = jsonCatalogHint(config, files);
  return files.map((file) => ({
    rule: "invalid-catalog",
    severity: "error",
    file,
    message: `${file} is a JSON catalog, which typedintl no longer loads: its words are not checked or bundled. ${hint}.${after}`,
  }));
}

/**
 * The result for a project whose catalogs are all JSON files: one error each, and nothing else
 * checked (every key would be undefined without them).
 */
function jsonCatalogsResult(config: CliConfig, files: readonly string[]): CheckResult {
  const diagnostics = jsonCatalogDiagnostics(config, files, " Nothing else was checked.");
  return {
    diagnostics,
    errors: diagnostics.length,
    warnings: 0,
    infos: 0,
    passed: false,
    stats: {
      filesScanned: 0,
      locales: [],
      totalKeys: 0,
      usedKeys: 0,
      stoppedAtJsonCatalogs: true,
    },
  };
}

function reportNamespaceFindings(emit: Emit, findings: readonly NamespaceFinding[]): void {
  for (const finding of findings) emit(finding.rule, finding.severity, finding.diagnostic);
}
