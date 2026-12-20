import type {
  CheckFinding,
  CheckMessage,
  CheckMessageArg,
  CustomCheckRule,
} from "@typedintl/core/config";
import type { IRPart } from "@typedintl/core/syntax/icu";
import type { CatalogLeaf, ListedCatalogFile, LocaleCatalog } from "../catalog/catalog.js";
import { getRuleOptions, isRuleOff, type CliConfig } from "../project/config.js";
import type {
  CheckRuleId,
  CustomRuleId,
  Diagnostic,
  RuleSeverity,
  SourceProvider,
  SyntaxKind,
} from "../types.js";
import { pureCatalogFindings } from "./catalog-purity.js";
import {
  badKeySegment,
  handFormattedValues,
  icuRuns,
  keyPatterns,
  languageOf,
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
 * `hand-formatted-value`, `cjk-latin-spacing`, `key-case`, `namespace-size`, `non-nfc`), the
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
      const { message, severity } = item as { message: unknown; severity?: unknown };
      if (typeof message !== "string") return [];
      return [
        severity === "error" || severity === "warning" || severity === "info"
          ? { message, severity }
          : { message },
      ];
    }
    return [];
  });
}

/** One custom rule, ready to run: its filters and the allow entries it used. */
interface PreparedRule {
  readonly rule: CustomCheckRule;
  readonly severity: "error" | "warning" | "info";
  readonly keys: ReturnType<typeof keyPatterns> | undefined;
  readonly allow: ReturnType<typeof keyPatterns> | undefined;
}

function prepareCustomRules(config: CliConfig): PreparedRule[] {
  return config.customRules.flatMap((rule) => {
    const severity = rule.severity ?? "error";
    if (isRuleOff(config, rule.id, severity)) return [];
    return [
      {
        rule,
        severity,
        keys: rule.keys === undefined ? undefined : keyPatterns(rule.keys),
        allow: rule.allow === undefined ? undefined : keyPatterns(Object.keys(rule.allow)),
      },
    ];
  });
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
    ast: site.parts,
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
 * The spacing style of `locale`: from a per-locale `style` map (by locale, then language), or the
 * one style of the listed locales; `undefined` when the locale is not checked.
 */
function spacingStyleOf(
  locale: string,
  options: Options<"cjk-latin-spacing">,
): SpacingStyle | undefined {
  const { style } = options;
  if (typeof style === "object") {
    return style[locale] ?? style[languageOf(locale)];
  }
  if (!localeMatches(locale, options.locales ?? DEFAULT_SPACING_LOCALES)) return undefined;
  return style ?? "space";
}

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
  readonly #nfc: boolean;
  readonly #handFormatted: boolean;
  readonly #untranslated: Options<"untranslated"> | undefined;
  readonly #untranslatedKeys: ReturnType<typeof keyPatterns> | undefined;
  readonly #untranslatedAllow: ReadonlySet<string>;
  readonly #endonyms = new Map<string, ReadonlySet<string>>();
  readonly #spacing: Options<"cjk-latin-spacing"> | undefined;
  readonly #keyCase: Options<"key-case"> | undefined;
  readonly #keyCaseIgnore: ReturnType<typeof keyPatterns> | undefined;
  readonly #namespaceSize: Options<"namespace-size"> | undefined;
  readonly #customRules: readonly PreparedRule[];
  readonly #staleEntries: boolean;
  readonly #reportedSegments = new Set<string>();
  readonly #namespaceCounts = new Map<string, { count: number; leaf: CatalogLeaf }>();
  readonly #nfcLocales = new Set<string>();
  readonly #defaultLanguage: string;

  constructor(input: TextRuleInput) {
    const { config } = input;
    const on = (rule: CheckRuleId, severity: RuleSeverity): boolean =>
      !isRuleOff(config, rule, severity);
    this.#input = input;
    this.#nfc = on("non-nfc", "warning");
    this.#handFormatted = on("hand-formatted-value", "warning");
    this.#untranslated = on("untranslated", "warning")
      ? getRuleOptions(config, "untranslated")
      : undefined;
    const keys = this.#untranslated?.keys;
    this.#untranslatedKeys = keys === undefined ? undefined : keyPatterns(keys);
    this.#untranslatedAllow = new Set((this.#untranslated?.allow ?? []).map((text) => text.trim()));
    this.#spacing = on("cjk-latin-spacing", "off")
      ? getRuleOptions(config, "cjk-latin-spacing")
      : undefined;
    this.#keyCase = on("key-case", "off") ? getRuleOptions(config, "key-case") : undefined;
    const ignore = this.#keyCase?.ignore;
    this.#keyCaseIgnore = ignore === undefined ? undefined : keyPatterns(ignore);
    this.#namespaceSize = on("namespace-size", "off")
      ? getRuleOptions(config, "namespace-size")
      : undefined;
    this.#customRules = prepareCustomRules(config);
    this.#staleEntries = on("stale-config-entry", "warning");
    this.#defaultLanguage = languageOf(config.defaultLocale);
  }

  /** Whether any rule reads messages. */
  get readsMessages(): boolean {
    return (
      this.#nfc ||
      this.#handFormatted ||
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
    if (this.#nfc) this.#checkNfc(site);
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
    this.#reportStaleIgnoreUnused();
    this.#reportStaleDynamicPrefixes();
  }

  #emit(...args: Parameters<Emit>): void {
    this.#input.emit(...args);
  }

  #checkNfc(site: TextSite): void {
    if (!this.#nfcLocales.has(site.locale)) {
      this.#nfcLocales.add(site.locale);
      if (site.locale.normalize("NFC") !== site.locale) {
        this.#emit("non-nfc", "warning", {
          locale: site.locale,
          file: site.leaf.file,
          message: `The locale code "${site.locale}" is not in Unicode NFC: a lookup by its composed form misses it. Rename it to "${site.locale.normalize("NFC")}".`,
        });
      }
    }
    if (site.key.normalize("NFC") === site.key) return;
    this.#emit("non-nfc", "warning", {
      locale: site.locale,
      key: site.key,
      ...at(site.leaf),
      message: `The key "${site.key}" (${site.locale}) is not in Unicode NFC: code that writes it composed ("${site.key.normalize("NFC")}") does not find it. Retype it composed.`,
    });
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
    const words = proseWordCount(text, config.defaultLocale);
    if (words < (options.minWords ?? DEFAULT_MIN_WORDS)) return;
    if (this.#untranslatedKeys?.matches(site.key) !== undefined) return;
    this.#emit("untranslated", "warning", {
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
    if (!this.#handFormatted) return;
    for (const finding of handFormattedValues(view.runs, view.argKinds())) {
      this.#emit("hand-formatted-value", "warning", {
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
    for (const fault of spacingFaults(view.runs, style, spacing.allow ?? [])) {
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
      if (rule.locales !== undefined && !localeMatches(site.locale, rule.locales)) continue;
      if (prepared.keys !== undefined && prepared.keys.matches(site.key) === undefined) continue;
      message ??= checkMessage(site, view, this.#input, namespace);
      const findings = runRule(rule, message);
      if (findings.length === 0) continue;
      if (prepared.allow?.matches(site.key) !== undefined) continue;
      for (const finding of findings) {
        this.#emit(rule.id, finding.severity ?? prepared.severity, {
          locale: site.locale,
          key: site.key,
          ...at(site.leaf),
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
    this.#emit("stale-config-entry", "warning", { message });
  }

  /** Custom rules' allow entries that dropped nothing; `untranslated` key globs that match no key. */
  #reportStaleRuleEntries(): void {
    for (const prepared of this.#customRules) {
      for (const key of Object.keys(prepared.rule.allow ?? {})) {
        if (prepared.allow?.used.has(key) === true) continue;
        this.#stale(
          `The "allow" entry "${key}" of custom rule "${prepared.rule.id}" drops no finding: remove it.`,
        );
      }
    }
    const keys = this.#untranslated?.keys ?? [];
    const baseKeys = [...(this.#input.baseCatalog?.leaves.keys() ?? [])];
    for (const pattern of keys) {
      if (this.#untranslatedKeys?.used.has(pattern) === true) continue;
      const test = keyPatterns([pattern]);
      if (baseKeys.some((key) => test.matches(key) !== undefined)) continue;
      this.#stale(
        `The "keys" entry "${pattern}" of rule "untranslated" matches no key: remove it.`,
      );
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

/** A custom rule's findings for one message; a throw is a finding. */
function runRule(rule: CustomCheckRule, message: CheckMessage): CheckFinding[] {
  try {
    return findingsOf(rule.check(message));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [{ message: `The rule threw: ${reason}`, severity: "error" }];
  }
}

/**
 * The text rules of a check, or `undefined` when every one of them is off.
 *
 * @param input - The check's config, emitter, catalog index and default catalog.
 */
export function createTextRules(input: TextRuleInput): TextRules | undefined {
  const runner = new TextRuleRunner(input);
  return runner.active ? runner : undefined;
}

// --- source findings ----------------------------------------------------------------------------

/** `suppression-without-reason` and `stale-suppression` for a file's ignore comments. */
export function reportSuppressions(emit: Emit, scan: FileScanResult): void {
  for (const comment of scan.suppressions ?? []) {
    const position = { file: comment.file, line: comment.line, column: comment.column };
    if (!comment.used) {
      emit("stale-suppression", "warning", {
        ...position,
        message:
          "This typedintl-ignore-next-line silences nothing: no finding is reported on the next line. Remove it.",
      });
    } else if (comment.reason === undefined) {
      emit("suppression-without-reason", "warning", {
        ...position,
        message:
          "This typedintl-ignore-next-line gives no reason. Say why after the directive: // typedintl-ignore-next-line -- <reason>.",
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
  join: '[t(a), t(b)].join(" ")',
  jsx: "{t(a)} {t(b)}",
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
    emit("space-joined-translations", "warning", {
      file: join.file,
      line: join.line,
      column: join.column,
      message: `Two translations are joined with a typed space (${JOIN_FORMS[join.form]}): ${spaceless.join(", ")} put no space there. Make them one message (with a placeholder if a part varies), or join them with a separator each locale gives.`,
    });
  }
}

/** `pure-catalog-module`, unless it is off. */
export async function reportCatalogPurity(
  emit: Emit,
  sources: SourceProvider,
  config: CliConfig,
  catalogs: { readonly modules: readonly ListedCatalogFile[]; readonly files: ReadonlySet<string> },
): Promise<void> {
  if (isRuleOff(config, "pure-catalog-module", "off")) return;
  const own = catalogs.modules.filter((module) => catalogs.files.has(module.file));
  for (const finding of await pureCatalogFindings(sources, config, own, catalogs.files)) {
    emit(finding.rule, finding.severity, finding.diagnostic);
  }
}
