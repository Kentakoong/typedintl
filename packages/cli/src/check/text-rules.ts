import type {
  CheckFinding,
  CheckMessage,
  CheckMessageArg,
  CustomCheckRule,
} from "@typedintl/core/config";
import type { IRPart } from "@typedintl/core/syntax/icu";
import type { CatalogLeaf, LocaleCatalog } from "../catalog/catalog.js";
import { getRuleOptions, isRuleOff, type CliConfig } from "../project/config.js";
import type {
  CheckRuleId,
  CustomRuleId,
  Diagnostic,
  RuleSeverity,
  SourceProvider,
  SyntaxKind,
} from "../types.js";
import { loadCustomRules } from "./custom-rules.js";
import {
  badKeySegment,
  handFormattedValues,
  icuRuns,
  keyPatterns,
  languageOf,
  localeFallbacks,
  localeMatches,
  messageArgs,
  runsText,
  spacingFaults,
  type SpacingStyle,
  templateRuns,
  proseWordCount,
} from "./message-text.js";
import type { CatalogIndex } from "./project-inputs.js";
import type { FileScanResult, SpaceJoinFinding } from "./scanner.js";

/**
 * The rules that read a message's text rather than its structure (`untranslated`,
 * `hand-formatted-value`, `cjk-latin-spacing`, `key-case`, `namespace-size`), the
 * project's `customRules`, and the stale config entries they and `unused-key` leave behind.
 */

type Emit = (
  rule: CheckRuleId | CustomRuleId,
  defaultSeverity: RuleSeverity,
  diagnostic: Omit<Diagnostic, "rule" | "severity">,
) => void;

/** What the text rules read from a check. */
export interface TextRuleInput {
  readonly config: CliConfig;
  readonly emit: Emit;
  readonly modules: CatalogIndex;
  /** The default locale's catalog, when there is one. */
  readonly baseCatalog: LocaleCatalog | undefined;
  /** The project's custom rules, loaded and validated. */
  readonly customRules: readonly CustomCheckRule[];
}

/** One message as the text rules see it. */
export interface TextSite {
  readonly locale: string;
  readonly key: string;
  readonly leaf: CatalogLeaf;
  /** The parsed ICU parts; `undefined` for other syntaxes and for invalid ICU. */
  readonly parts: readonly IRPart[] | undefined;
}

/** The text rules of one check: call {@link TextRules.message} per message, then `finish`. */
export interface TextRules {
  readonly message: (site: TextSite) => void;
  readonly finish: () => void;
}

const LETTER_RE = /\p{L}/u;
const WHITESPACE_RE = /\s+/gu;
const EXCERPT_LENGTH = 60;

/** `text` on one line, cut to {@link EXCERPT_LENGTH} characters. */
function excerpt(text: string): string {
  const line = text.replaceAll(WHITESPACE_RE, " ");
  return line.length > EXCERPT_LENGTH ? `${line.slice(0, EXCERPT_LENGTH - 1)}…` : line;
}
const DEFAULT_MIN_WORDS = 2;
const DEFAULT_NAMESPACE_MAX = 300;
const DEFAULT_SPACING_LOCALES = ["ja", "zh"];
const DEFAULT_SPACING_STYLE = "words";
/** Lines of a thrown error's stack a finding shows. */
const STACK_LINES = 6;

const at = (leaf: CatalogLeaf): { file: string; line: number; column: number } => ({
  file: leaf.file,
  line: leaf.line,
  column: leaf.column,
});

/** A message's runs, text and arguments, computed once and only when a rule reads them. */
class MessageView {
  readonly #site: TextSite;
  readonly #syntax: SyntaxKind;
  #runs: readonly string[] | undefined;
  #args: readonly CheckMessageArg[] | undefined;
  #text: string | undefined;

  constructor(site: TextSite, syntax: SyntaxKind) {
    this.#site = site;
    this.#syntax = syntax;
  }

  get runs(): readonly string[] {
    if (this.#runs === undefined) {
      const { parts, leaf } = this.#site;
      if (parts !== undefined) this.#runs = icuRuns(parts);
      else if (this.#syntax === "icu") this.#runs = [];
      else this.#runs = templateRuns(leaf.value, this.#syntax);
    }
    return this.#runs;
  }

  get args(): readonly CheckMessageArg[] {
    this.#args ??= this.#site.parts === undefined ? [] : messageArgs(this.#site.parts);
    return this.#args;
  }

  get text(): string {
    this.#text ??= runsText(this.runs);
    return this.#text;
  }

  /** How each argument is formatted, by name. */
  argKinds(): Map<string, Set<string>> {
    const kinds = new Map<string, Set<string>>();
    for (const arg of this.args) {
      const set = kinds.get(arg.name) ?? new Set<string>();
      set.add(arg.kind);
      kinds.set(arg.name, set);
    }
    return kinds;
  }
}

/** A custom rule's findings, as the rule returned them. */
function findingsOf(result: unknown): CheckFinding[] {
  if (result === undefined || result === null) return [];
  const list: readonly unknown[] = Array.isArray(result) ? result : [result];
  return list.flatMap((item): CheckFinding[] => {
    if (typeof item === "string") return item.length > 0 ? [{ message: item }] : [];
    if (typeof item === "object" && item !== null && "message" in item) {
      const { message, severity, match } = item as {
        message: unknown;
        severity?: unknown;
        match?: unknown;
      };
      if (typeof message !== "string") return [];
      return [
        {
          message,
          ...(severity === "error" || severity === "warning" || severity === "info"
            ? { severity }
            : undefined),
          ...(typeof match === "string" ? { match } : undefined),
        },
      ];
    }
    return [];
  });
}

/** One key glob of a custom rule's `allow` entry, and whether it let a finding through. */
interface AllowGlob {
  readonly glob: string;
  readonly test: ReturnType<typeof keyPatterns>;
  used: boolean;
}

/** One custom rule in a check: its severity, and whether it stopped (it threw, or was async). */
interface PreparedRule {
  readonly rule: CustomCheckRule;
  readonly severity: "error" | "warning" | "info";
  readonly allow: readonly {
    readonly matches: readonly string[] | undefined;
    readonly globs: readonly AllowGlob[];
  }[];
  stopped: boolean;
}

function prepareCustomRules(config: CliConfig, rules: readonly CustomCheckRule[]): PreparedRule[] {
  return rules.flatMap((rule) => {
    const severity = rule.severity ?? "error";
    if (isRuleOff(config, rule.id, severity)) return [];
    const allow = (rule.allow ?? []).map((entry) => ({
      matches: entry.matches,
      globs: entry.keys.map((glob) => ({ glob, test: keyPatterns([glob]), used: false })),
    }));
    return [{ rule, severity, allow, stopped: false }];
  });
}

/**
 * Whether an `allow` entry lets `finding` at `key` through. Every key glob that does is marked
 * used, so each one is told apart from a stale one.
 */
function allowed(prepared: PreparedRule, key: string, finding: CheckFinding): boolean {
  let through = false;
  for (const { matches, globs } of prepared.allow) {
    if (matches !== undefined && (finding.match === undefined || !matches.includes(finding.match)))
      continue;
    for (const entry of globs) {
      if (entry.test.matches(key) === undefined) continue;
      entry.used = true;
      through = true;
    }
  }
  return through;
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") &&
  value !== null &&
  "then" in value &&
  typeof value.then === "function";

/** A thrown value as a finding shows it: its stack, cut to a few lines. */
function thrownText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return (error.stack ?? `${error.name}: ${error.message}`)
    .split("\n")
    .slice(0, STACK_LINES)
    .join("\n");
}

/** The message a custom rule's `check` receives. */
function checkMessage(
  site: TextSite,
  view: MessageView,
  input: TextRuleInput,
  namespace: string | undefined,
): CheckMessage {
  const { config, baseCatalog } = input;
  return {
    locale: site.locale,
    defaultLocale: config.defaultLocale,
    key: site.key,
    namespace,
    message: site.leaf.value,
    syntax: config.syntax,
    get text() {
      return view.text;
    },
    get args() {
      return view.args;
    },
    defaultMessage: baseCatalog?.leaves.get(site.key)?.value,
    ...at(site.leaf),
  };
}

/**
 * The spacing style of `locale`: from a `style` map (by the locale, then its shorter forms:
 * `zh-Hant-TW`, `zh-Hant`, `zh`), else the one style (`"words"` by default) of the listed
 * locales; `undefined` when the locale is not checked.
 */
function spacingStyleOf(
  locale: string,
  options: Options<"cjk-latin-spacing">,
): SpacingStyle | undefined {
  const { style } = options;
  if (typeof style === "object") {
    for (const candidate of localeFallbacks(locale)) {
      const found = style[candidate];
      if (found !== undefined) return found;
    }
  }
  const listed = options.locales ?? (typeof style === "object" ? [] : DEFAULT_SPACING_LOCALES);
  if (!localeMatches(locale, listed)) return undefined;
  return typeof style === "string" ? style : DEFAULT_SPACING_STYLE;
}

/** A key pattern list's test, when the list is given. */
const patternsOf = (
  patterns: readonly string[] | undefined,
): ReturnType<typeof keyPatterns> | undefined =>
  patterns === undefined ? undefined : keyPatterns(patterns);

const LOCALE_CODE_RE = /^[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/u;

const localKey = (key: string, namespace: string | undefined): string =>
  namespace !== undefined && namespace.length > 0 && key.startsWith(`${namespace}.`)
    ? key.slice(namespace.length + 1)
    : key;

type Options<TRule extends Parameters<typeof getRuleOptions>[1]> = ReturnType<
  typeof getRuleOptions<TRule>
>;

/** The text rules of one check, with what each reads from the config, read once. */
class TextRuleRunner implements TextRules {
  readonly #input: TextRuleInput;
  readonly #handFormatted: Options<"hand-formatted-value"> | undefined;
  readonly #handFormattedIgnore: ReturnType<typeof keyPatterns> | undefined;
  readonly #untranslated: Options<"untranslated"> | undefined;
  readonly #untranslatedKeys: ReturnType<typeof keyPatterns> | undefined;
  readonly #untranslatedAllow: ReadonlySet<string>;
  readonly #endonyms = new Map<string, ReadonlySet<string>>();
  readonly #spacing: Options<"cjk-latin-spacing"> | undefined;
  readonly #spacingIgnore: ReturnType<typeof keyPatterns> | undefined;
  readonly #keyCase: Options<"key-case"> | undefined;
  readonly #keyCaseIgnore: ReturnType<typeof keyPatterns> | undefined;
  readonly #namespaceSize: Options<"namespace-size"> | undefined;
  readonly #customRules: readonly PreparedRule[];
  readonly #staleEntries: boolean;
  readonly #reportedSegments = new Set<string>();
  readonly #namespaceCounts = new Map<string, { count: number; leaf: CatalogLeaf }>();
  readonly #defaultLanguage: string;

  constructor(input: TextRuleInput) {
    const { config } = input;
    const on = (rule: CheckRuleId, severity: RuleSeverity): boolean =>
      !isRuleOff(config, rule, severity);
    this.#input = input;
    this.#handFormatted = on("hand-formatted-value", "info")
      ? getRuleOptions(config, "hand-formatted-value")
      : undefined;
    this.#handFormattedIgnore = patternsOf(this.#handFormatted?.ignore);
    this.#untranslated = on("untranslated", "info")
      ? getRuleOptions(config, "untranslated")
      : undefined;
    const keys = this.#untranslated?.keys;
    this.#untranslatedKeys = keys === undefined ? undefined : keyPatterns(keys);
    this.#untranslatedAllow = new Set((this.#untranslated?.allow ?? []).map((text) => text.trim()));
    this.#spacing = on("cjk-latin-spacing", "off")
      ? getRuleOptions(config, "cjk-latin-spacing")
      : undefined;
    this.#spacingIgnore = patternsOf(this.#spacing?.ignore);
    this.#keyCase = on("key-case", "off") ? getRuleOptions(config, "key-case") : undefined;
    const ignore = this.#keyCase?.ignore;
    this.#keyCaseIgnore = ignore === undefined ? undefined : keyPatterns(ignore);
    this.#namespaceSize = on("namespace-size", "off")
      ? getRuleOptions(config, "namespace-size")
      : undefined;
    this.#customRules = prepareCustomRules(config, input.customRules);
    this.#staleEntries = on("stale-config-entry", "info");
    this.#defaultLanguage = languageOf(config.defaultLocale);
  }

  /** Whether any rule reads messages. */
  get readsMessages(): boolean {
    return (
      this.#handFormatted !== undefined ||
      this.#untranslated !== undefined ||
      this.#spacing !== undefined ||
      this.#keyCase !== undefined ||
      this.#namespaceSize !== undefined ||
      this.#customRules.length > 0
    );
  }

  /** Whether any rule runs at all. */
  get active(): boolean {
    return this.readsMessages || this.#staleEntries;
  }

  message(site: TextSite): void {
    if (!this.readsMessages) return;
    const view = new MessageView(site, this.#input.config.syntax);
    const namespace =
      this.#keyCase !== undefined ||
      this.#namespaceSize !== undefined ||
      this.#customRules.length > 0
        ? this.#input.modules.namespaceOf(site.leaf.file)
        : undefined;
    this.#checkUntranslated(site, view);
    this.#checkHandFormatted(site, view);
    this.#checkSpacing(site, view);
    this.#checkKeyCase(site, namespace);
    this.#countNamespace(site, namespace);
    if (this.#customRules.length > 0) this.#runCustomRules(site, view, namespace);
  }

  finish(): void {
    this.#reportNamespaceSizes();
    if (!this.#staleEntries) return;
    this.#reportStaleRuleEntries();
    this.#reportStaleAllowEntries();
    this.#reportStaleIgnoreUnused();
    this.#reportStaleDynamicPrefixes();
  }

  #emit(...args: Parameters<Emit>): void {
    this.#input.emit(...args);
  }

  #checkUntranslated(site: TextSite, view: MessageView): void {
    const options = this.#untranslated;
    const { config, baseCatalog } = this.#input;
    if (options === undefined || site.locale === config.defaultLocale) return;
    if (languageOf(site.locale) === this.#defaultLanguage) return;
    if (baseCatalog?.leaves.get(site.key)?.value !== site.leaf.value) return;
    const { text } = view;
    if (!LETTER_RE.test(text) || this.#untranslatedAllow.has(text.trim())) return;
    if (this.#isEndonym(text.trim(), site)) return;
    const languages = new Set([this.#defaultLanguage, languageOf(site.locale)]);
    const skipHan = languages.has("zh") && languages.has("ja");
    const words = proseWordCount(text, config.defaultLocale, skipHan);
    if (words < (options.minWords ?? DEFAULT_MIN_WORDS)) return;
    if (this.#untranslatedKeys?.matches(site.key) !== undefined) return;
    this.#emit("untranslated", "info", {
      locale: site.locale,
      key: site.key,
      ...at(site.leaf),
      message: `"${site.key}" in "${site.locale}" is the same as in "${config.defaultLocale}" ("${excerpt(text)}"): it reads in the default language. Translate it, or allow the text (a name or a code) in the rule's "allow" option.`,
    });
  }

  /**
   * A language's name in itself (`Deutsch`, `日本語`), as a language switcher lists it in every
   * locale: of a locale of the project, or of the locale code that ends the key.
   */
  #isEndonym(text: string, site: TextSite): boolean {
    const codes = [...(this.#input.config.locales ?? []), site.locale];
    const last = site.key.slice(site.key.lastIndexOf(".") + 1);
    if (LOCALE_CODE_RE.test(last)) codes.push(last);
    return codes.some((code) => this.#endonymsOf(code).has(text));
  }

  #endonymsOf(code: string): ReadonlySet<string> {
    let names = this.#endonyms.get(code);
    if (names !== undefined) return names;
    const found = new Set<string>();
    try {
      for (const languageDisplay of ["dialect", "standard"] as const) {
        const name = new Intl.DisplayNames([code], { type: "language", languageDisplay }).of(code);
        if (name !== undefined)
          found.add(name).add(name.charAt(0).toLocaleUpperCase(code) + name.slice(1));
      }
    } catch {
      // Not a locale code: no names.
    }
    names = found;
    this.#endonyms.set(code, names);
    return names;
  }

  #checkHandFormatted(site: TextSite, view: MessageView): void {
    const options = this.#handFormatted;
    if (options === undefined) return;
    // A translation copies its default message: the default locale's only, unless listed.
    const { locales } = options;
    if (
      locales === undefined
        ? site.locale !== this.#input.config.defaultLocale
        : !localeMatches(site.locale, locales)
    )
      return;
    if (this.#handFormattedIgnore?.matches(site.key) !== undefined) return;
    const found = handFormattedValues(
      view.runs,
      view.argKinds(),
      site.locale,
      options.pluralUnits === true,
    );
    for (const finding of found) {
      this.#emit("hand-formatted-value", "info", {
        locale: site.locale,
        key: site.key,
        ...at(site.leaf),
        message: `"${site.key}" (${site.locale}) has ${finding}.`,
      });
    }
  }

  #checkSpacing(site: TextSite, view: MessageView): void {
    const spacing = this.#spacing;
    if (spacing === undefined) return;
    const style = spacingStyleOf(site.locale, spacing);
    if (style === undefined) return;
    if (this.#spacingIgnore?.matches(site.key) !== undefined) return;
    const faults = spacingFaults(view.runs, style, spacing.allow ?? [], spacing.latinArgs ?? []);
    for (const fault of faults) {
      this.#emit("cjk-latin-spacing", "off", {
        locale: site.locale,
        key: site.key,
        ...at(site.leaf),
        message: `"${site.key}" (${site.locale}) has ${fault} (style "${style}").`,
      });
    }
  }

  #checkKeyCase(site: TextSite, namespace: string | undefined): void {
    const keyCase = this.#keyCase;
    if (keyCase === undefined || !this.#ownDefault(site)) return;
    if (this.#keyCaseIgnore?.matches(site.key) !== undefined) return;
    const style = keyCase.style ?? "camelCase";
    const bad = badKeySegment(localKey(site.key, namespace), style, this.#input.config.syntax);
    if (bad === undefined) return;
    const path = `${namespace ?? ""}\0${bad.path}`;
    if (this.#reportedSegments.has(path)) return;
    this.#reportedSegments.add(path);
    const where =
      namespace !== undefined && namespace.length > 0 ? ` of namespace "${namespace}"` : "";
    this.#emit("key-case", "off", {
      locale: site.locale,
      key: site.key,
      ...at(site.leaf),
      message: `The key segment "${bad.segment}" (in "${bad.path}"${where}) is not ${style}.`,
    });
  }

  /** A default-locale message of the project's own catalogs (a shared package reports its own). */
  #ownDefault(site: TextSite): boolean {
    return (
      site.locale === this.#input.config.defaultLocale &&
      this.#input.modules.foreignNamespaceOf(site.leaf.file) === undefined
    );
  }

  #countNamespace(site: TextSite, namespace: string | undefined): void {
    if (this.#namespaceSize === undefined || !this.#ownDefault(site)) return;
    const group = namespace !== undefined && namespace.length > 0 ? namespace : site.leaf.file;
    const entry = this.#namespaceCounts.get(group);
    if (entry === undefined) this.#namespaceCounts.set(group, { count: 1, leaf: site.leaf });
    else entry.count++;
  }

  #runCustomRules(site: TextSite, view: MessageView, namespace: string | undefined): void {
    let message: CheckMessage | undefined;
    for (const prepared of this.#customRules) {
      const { rule } = prepared;
      if (prepared.stopped) continue;
      if (rule.locales !== undefined && !localeMatches(site.locale, rule.locales)) continue;
      message ??= checkMessage(site, view, this.#input, namespace);
      const where = { locale: site.locale, key: site.key, ...at(site.leaf) };
      let result: unknown;
      try {
        result = rule.check(message);
      } catch (error) {
        prepared.stopped = true;
        this.#emit(rule.id, prepared.severity, {
          ...where,
          message: `The rule threw on "${site.key}" (${site.locale}) and does not run again in this check: ${thrownText(error)}`,
        });
        continue;
      }
      if (isThenable(result)) {
        prepared.stopped = true;
        // Its outcome is not read; a rejection must not surface as an unhandled one.
        Promise.resolve(result).catch(() => undefined);
        this.#emit(rule.id, prepared.severity, {
          ...where,
          message:
            "check must be synchronous: it returned a promise, so the rule does not run in this check.",
        });
        continue;
      }
      for (const finding of findingsOf(result)) {
        if (prepared.allow.length > 0 && allowed(prepared, site.key, finding)) continue;
        this.#emit(rule.id, finding.severity ?? prepared.severity, {
          ...where,
          message: `"${site.key}" (${site.locale}): ${finding.message}`,
        });
      }
    }
  }

  #reportNamespaceSizes(): void {
    const { config } = this.#input;
    const max = this.#namespaceSize?.max ?? DEFAULT_NAMESPACE_MAX;
    for (const [group, { count, leaf }] of this.#namespaceCounts) {
      if (count <= max) continue;
      const what = group === leaf.file ? `The catalog ${group}` : `Namespace "${group}"`;
      this.#emit("namespace-size", "off", {
        locale: config.defaultLocale,
        file: leaf.file,
        message: `${what} holds ${count} messages, more than ${max}: split it, so pages load only the words they use.`,
      });
    }
  }

  #stale(message: string): void {
    this.#emit("stale-config-entry", "info", { message });
  }

  /**
   * Key globs of rule options that match no key: `untranslated` keys, `hand-formatted-value` and
   * `cjk-latin-spacing` ignore.
   */
  #reportStaleRuleEntries(): void {
    const baseKeys = [...(this.#input.baseCatalog?.leaves.keys() ?? [])];
    const lists = [
      ["keys", "untranslated", this.#untranslated?.keys, this.#untranslatedKeys],
      ["ignore", "hand-formatted-value", this.#handFormatted?.ignore, this.#handFormattedIgnore],
      ["ignore", "cjk-latin-spacing", this.#spacing?.ignore, this.#spacingIgnore],
    ] as const;
    for (const [option, rule, patterns, seen] of lists) {
      for (const pattern of patterns ?? []) {
        if (seen?.used.has(pattern) === true) continue;
        const test = keyPatterns([pattern]);
        if (baseKeys.some((key) => test.matches(key) !== undefined)) continue;
        this.#stale(
          `The "${option}" entry "${pattern}" of rule "${rule}" matches no key: remove it.`,
        );
      }
    }
  }

  /** Custom rule `allow` key globs that let no finding through. */
  #reportStaleAllowEntries(): void {
    for (const prepared of this.#customRules) {
      // A rule that stopped did not read every message: its entries are not judged.
      if (prepared.stopped) continue;
      for (const { globs } of prepared.allow) {
        for (const { glob, used } of globs) {
          if (used) continue;
          this.#stale(
            `The "allow" entry "${glob}" of rule "${prepared.rule.id}" lets no finding through: remove it.`,
          );
        }
      }
    }
  }

  /** `ignoreUnused` entries no default-locale key matches, by its full or its project's name. */
  #reportStaleIgnoreUnused(): void {
    const { config, baseCatalog, modules } = this.#input;
    if (baseCatalog === undefined) return;
    const ignored = keyPatterns(config.ignoreUnused);
    for (const [key, leaf] of baseCatalog.leaves) {
      if (ignored.matches(key) !== undefined) continue;
      const foreign = modules.foreignNamespaceOf(leaf.file);
      if (foreign === undefined) continue;
      const colon = foreign.indexOf(":");
      ignored.matches(key.slice((colon === -1 ? foreign.length : colon) + 1));
    }
    for (const entry of config.ignoreUnused) {
      if (ignored.used.has(entry)) continue;
      this.#stale(
        `The "ignoreUnused" entry "${entry}" matches no key of the "${config.defaultLocale}" catalog: remove it.`,
      );
    }
  }

  /** `dynamicPrefixes` entries no default-locale key falls under. */
  #reportStaleDynamicPrefixes(): void {
    const { config, baseCatalog } = this.#input;
    if (baseCatalog === undefined) return;
    const keys = [...baseCatalog.leaves.keys()];
    for (const entry of config.dynamicPrefixes) {
      const prefix = entry.endsWith(".") ? entry : `${entry}.`;
      if (keys.some((key) => key.startsWith(prefix))) continue;
      this.#stale(
        `The "dynamicPrefixes" entry "${entry}" covers no key of the "${config.defaultLocale}" catalog: remove it.`,
      );
    }
  }
}

/**
 * The text rules of a check, or `undefined` when every one of them is off.
 *
 * @param input - The check's config, emitter, catalog index and default catalog.
 * @param sources - The project, to load the `customRules` module from.
 * @param given - Custom rules passed in code, instead of the module.
 * @throws When the custom rules cannot be loaded or are invalid.
 */
export async function createTextRules(
  input: Omit<TextRuleInput, "customRules">,
  sources: SourceProvider,
  given?: readonly CustomCheckRule[],
): Promise<TextRules | undefined> {
  const customRules = await loadCustomRules(sources, input.config, given);
  const runner = new TextRuleRunner({ ...input, customRules });
  return runner.active ? runner : undefined;
}

// --- source findings ----------------------------------------------------------------------------

/** `suppression-without-reason` and `stale-suppression` for a file's ignore comments. */
export function reportSuppressions(emit: Emit, scan: FileScanResult): void {
  for (const comment of scan.suppressions ?? []) {
    const position = { file: comment.file, line: comment.line, column: comment.column };
    if (!comment.used) {
      emit("stale-suppression", "info", {
        ...position,
        message:
          "This typedintl-ignore-next-line silences nothing: no finding is reported on the next line. Remove it.",
      });
    } else if (comment.reason === undefined) {
      emit("suppression-without-reason", "info", {
        ...position,
        message:
          "This typedintl-ignore-next-line gives no reason. Say why after two dashes: // typedintl-ignore-next-line -- <reason>.",
      });
    }
  }
}

/** Languages written without spaces between words or sentences. */
const NO_SPACE_LANGUAGES: ReadonlySet<string> = new Set([
  "ja",
  "zh",
  "yue",
  "th",
  "lo",
  "km",
  "my",
  "bo",
]);

const JOIN_FORMS: Readonly<Record<SpaceJoinFinding["form"], string>> = {
  plus: 't(a) + " " + t(b)',
  template: "`${t(a)} ${t(b)}`",
  join: '[t(a), b].join(" ")',
  jsx: "{t(a)} {t(b)}",
  append: "text + ` ${t(a)}`",
};

/**
 * `space-joined-translations` for a file, when the project has a locale written without spaces.
 *
 * @param locales - The project's locales (configured and found).
 */
export function reportSpaceJoins(
  emit: Emit,
  locales: readonly string[],
  scan: FileScanResult,
): void {
  const joins = scan.spaceJoins ?? [];
  if (joins.length === 0) return;
  const spaceless = [
    ...new Set(locales.filter((locale) => NO_SPACE_LANGUAGES.has(languageOf(locale)))),
  ];
  if (spaceless.length === 0) return;
  for (const join of joins) {
    emit("space-joined-translations", "info", {
      file: join.file,
      line: join.line,
      column: join.column,
      message: `A translation is joined to more text with a typed space (${JOIN_FORMS[join.form]}): ${spaceless.join(", ")} put no space between sentences. Make them one message (with a placeholder if a part varies), or join the sentences with joinSentences(locale, [...]) from @typedintl/core/intl.`,
    });
  }
}
