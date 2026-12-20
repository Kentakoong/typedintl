import path from "node:path";
import { pathToFileURL } from "node:url";
import { escapeControls, trimEndOf } from "../terminal-text.js";

export { escapeControls };
import type {
  CheckResult,
  CheckRuleId,
  CustomRuleId,
  Diagnostic,
  DiagnosticFormat,
  DiagnosticFormatter,
  FormatOptions,
} from "../types.js";
import { TYPEDINTL_CLI_VERSION } from "../version.js";

/**
 * Escape a GitHub workflow-command property value (`file=`); other control and format characters
 * (ESC, bidi controls) become `\uXXXX`, as in {@link escapeGithubMessage}.
 */
export function escapeGithubProp(val: string): string {
  return escapeGithubMessage(val).replaceAll(":", "%3A").replaceAll(",", "%2C");
}

/**
 * Escape a GitHub workflow-command message: `%`, CR and LF percent-encoded as the runner expects,
 * and every other control or format character (ESC, bidi controls) as `\uXXXX`, so the log shows
 * no terminal sequences.
 */
export function escapeGithubMessage(val: string): string {
  return escapeControls(val.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A"));
}

const BACKSLASH_RE = /\\/gu;

/** `dir` as a forward-slash relative path without leading `./` or surrounding slashes. */
function normalizePrefix(dir: string): string {
  let posix = dir.replaceAll(BACKSLASH_RE, "/");
  // Loops, not `^(?:\.\/)+|^\/+|\/+$`: the end-anchored run backtracks quadratically.
  let start = 0;
  if (posix.startsWith("./")) while (posix.startsWith("./", start)) start += 2;
  else while (posix[start] === "/") start++;
  posix = trimEndOf(posix.slice(start), "/");
  return posix === "." ? "" : posix;
}

/** Inputs of {@link resolveReportPaths}. */
export interface ReportPathInputs {
  /** Absolute project root (`--cwd`), when the files are on disk. */
  readonly root?: string | undefined;
  /** `--path-prefix`: the project root relative to the repository root. */
  readonly pathPrefix?: string | undefined;
  /** `GITHUB_WORKSPACE`: the repository checkout in GitHub Actions. */
  readonly workspace?: string | undefined;
}

/** Result of {@link resolveReportPaths}. */
export interface ReportPaths {
  /** Prepended to project-relative paths (`""` for none). */
  readonly pathPrefix: string;
  /** Absolute repository root, when known. */
  readonly sourceRoot: string | undefined;
}

/** `--path-prefix` given: the repository root is the project root minus that suffix, if it ends so. */
function explicitReportPaths(pathPrefix: string, inputs: ReportPathInputs): ReportPaths {
  if (inputs.workspace !== undefined) return { pathPrefix, sourceRoot: inputs.workspace };
  const root = inputs.root?.replaceAll(BACKSLASH_RE, "/");
  if (root === undefined || pathPrefix.length === 0 || !root.endsWith(`/${pathPrefix}`)) {
    return { pathPrefix, sourceRoot: pathPrefix.length === 0 ? inputs.root : undefined };
  }
  return { pathPrefix, sourceRoot: root.slice(0, -pathPrefix.length - 1) };
}

/**
 * Where `github` / `sarif` report paths are anchored. Findings carry paths relative to the project
 * root (`--cwd`), but GitHub resolves annotation and SARIF paths against the repository root, so in
 * a monorepo they need the project's directory in front. An explicit `pathPrefix` wins; otherwise,
 * under GitHub Actions, the prefix is the project root relative to `GITHUB_WORKSPACE` (none when the
 * project is outside it). Shared by `check` and `contract check`.
 *
 * @param inputs - Project root, explicit prefix and workspace.
 * @returns The prefix and the repository root.
 */
export function resolveReportPaths(inputs: ReportPathInputs): ReportPaths {
  const workspace =
    inputs.workspace === undefined || inputs.workspace.length === 0 ? undefined : inputs.workspace;
  if (inputs.pathPrefix !== undefined) {
    return explicitReportPaths(normalizePrefix(inputs.pathPrefix), { ...inputs, workspace });
  }
  if (workspace === undefined || inputs.root === undefined) {
    return { pathPrefix: "", sourceRoot: inputs.root };
  }
  const relative = path.relative(workspace, inputs.root);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return { pathPrefix: "", sourceRoot: inputs.root };
  }
  return { pathPrefix: normalizePrefix(relative), sourceRoot: workspace };
}

/**
 * A project-relative `file` as a repository-relative path, for GitHub annotations and SARIF.
 *
 * @param file - Path relative to the project root.
 * @param pathPrefix - Prefix from {@link resolveReportPaths}.
 * @returns `pathPrefix/file` with forward slashes.
 */
export function toReportPath(file: string, pathPrefix: string | undefined): string {
  const posix = file.replaceAll(BACKSLASH_RE, "/");
  const prefix = pathPrefix === undefined ? "" : normalizePrefix(pathPrefix);
  return prefix.length > 0 ? `${prefix}/${posix}` : posix;
}

function formatLocation(diag: Diagnostic): string {
  if (diag.file === undefined || diag.file.length === 0) {
    return diag.locale !== undefined && diag.locale.length > 0
      ? `[${escapeControls(diag.locale)}]`
      : "<project>";
  }
  const file = escapeControls(diag.file);
  if (diag.line !== undefined && diag.column !== undefined) {
    return `${file}:${diag.line}:${diag.column}`;
  }
  if (diag.line !== undefined) return `${file}:${diag.line}`;
  return file;
}

const severityTo = (severity: Diagnostic["severity"], infoName: string): string =>
  severity === "info" ? infoName : severity;

/** Human-readable terminal report (catalog text and paths with controls escaped). */
export const prettyFormatter: DiagnosticFormatter = {
  format: "pretty",
  render(result) {
    const lines: string[] = [];
    for (const diag of result.diagnostics) {
      const tag = diag.severity.toUpperCase().padEnd(7);
      const loc = formatLocation(diag);
      lines.push(`${tag} ${loc} (${diag.rule}) ${escapeControls(diag.message)}`);
    }
    if (lines.length > 0) lines.push("");
    lines.push(
      `Checked ${result.stats.filesScanned} file(s), ${result.stats.locales.length} locale(s), ${result.stats.totalKeys} key(s): ${result.errors} error(s), ${result.warnings} warning(s), ${result.infos} info(s).`,
    );
    return lines.join("\n");
  },
};

/**
 * Version of the JSON report's shape (`schemaVersion`, its first field): raised when a field is
 * removed or changes meaning, so a consumer can refuse a report it does not understand.
 */
export const JSON_REPORT_SCHEMA_VERSION = 1;

/** The full {@link CheckResult} as indented JSON, led by `schemaVersion`. */
export const jsonFormatter: DiagnosticFormatter = {
  format: "json",
  render(result) {
    return JSON.stringify({ schemaVersion: JSON_REPORT_SCHEMA_VERSION, ...result }, null, 2);
  },
};

/** GitHub Actions workflow commands (`::error file=...::`), shown as PR annotations. */
export const githubFormatter: DiagnosticFormatter = {
  format: "github",
  render(result, options) {
    const lines: string[] = [];
    for (const diag of result.diagnostics) {
      const cmd = severityTo(diag.severity, "notice");
      const props: string[] = [];
      if (diag.file !== undefined && diag.file.length > 0) {
        props.push(`file=${escapeGithubProp(toReportPath(diag.file, options?.pathPrefix))}`);
      }
      if (diag.line !== undefined) props.push(`line=${diag.line}`);
      if (diag.column !== undefined) props.push(`col=${diag.column}`);
      const propPart = props.length > 0 ? ` ${props.join(",")}` : "";
      const msg = escapeGithubMessage(`[${diag.rule}] ${diag.message}`);
      lines.push(`::${cmd}${propPart}::${msg}`);
    }
    return lines.join("\n");
  },
};

const RULES_HELP_URI = "https://github.com/Kentakoong/typedintl/wiki/CLI-Reference#rules";
const SRCROOT = "%SRCROOT%";

const RULE_DESCRIPTIONS: Readonly<Record<CheckRuleId, string>> = {
  "missing-key": "A default-locale key is missing in another locale.",
  "extra-key": "A key exists in another locale but not in the default locale.",
  "undefined-key": "Source code uses a key the default-locale catalog does not define.",
  "undefined-typed-key":
    "A key built from variables (status.${status}, t(item.labelKey)) is one their TypeScript types allow and the default-locale catalog does not define.",
  "unused-key": "A default-locale key is not referenced from source code.",
  "dynamic-key":
    "A translation call's key (or its translator's namespace, or a form error encoder's catalog) cannot be resolved, by its syntax or by the TypeScript type of its variables, so it is not checked; type the variable as a union of keys, or list its prefix in dynamicPrefixes or its keys in ignoreUnused. Info by default.",
  "unused-dynamic-key":
    "A default-locale key is under a key built from variables (status.${status}) whose TypeScript types never give it. Without the types it counts as used, so this is not unused-key. Info by default.",
  "redundant-dynamic-prefix":
    "A dynamicPrefixes entry is no longer needed: every key under it is read from source without it, such as through a variable whose TypeScript type gives its keys. Under check --workspace, a shared package's entry counts the reads of the packages that import its keys. Info by default.",
  "key-types-unread":
    "The TypeScript types that keys built from variables need could not be read (a missing named tsconfig, a compiler that failed or exited), so those keys were resolved by their syntax alone. An error under strict.",
  "indirect-namespace":
    "A namespace argument (of useTranslations, getTranslations, t.scope, loadNamespace, formErrors, bindErrors or preload) is not the default import of a default-locale namespace module: a string, a re-export from a barrel, a variable or an expression. Projects with namespace modules only.",
  "unused-namespace":
    "A default-locale namespace module (one that default-exports defineMessages) is not imported by any checked source file.",
  "namespace-member-read":
    "Words are read off a namespace import (checkout.title): a namespace is a handle; read its words through a translator.",
  "locale-imports-entry":
    "A project with namespace modules lacks the package.json imports entry #locales/* that follows its catalogs pattern (or the entry points at another locale), or a workspace package whose namespaces another package imports lacks the matching exports entry ./locales/*.",
  "dependency-locale-missing":
    "A workspace package whose namespaces the project imports has no catalog for one of the project's locales (nor for a parent of it), so that locale reads the fallback language there. Reported as info; set it to a warning or error to enforce coverage.",
  "language-file-import":
    "A source file imports a language file by its path (./locales/en/checkout, @acme/ui/locales/en/button) instead of the namespace's name (#locales/checkout, @acme/ui/locales/button).",
  "language-file-form":
    "A language file departs from its role's form: the main language default-exports defineMessages({ ... }) with no check (and no options but a literal { bundled: true }), every other one default-exports plain words with satisfies TranslationOf<typeof ns> against its own namespace, imported as a type; or a default-locale catalog module mentions defineMessages but is not read as a namespace. Every language file holds its words and nothing that runs: no function, class or method (among the words too), let, destructuring const or other statement, side-effect import, value the check cannot read without running it (a call, also in a constant the words do not use, a computed key, a template with values, a constant that refers to itself) or key `__proto__`, `constructor` or `prototype`. With { wordsOnly: true } it holds only type imports, defineMessages from @typedintl/core and its words written inline in the default export, all strings: no named const, spread, as const, other value import, number, boolean or null.",
  "orphan-language-file":
    "A language file of another locale checks itself against its namespace (satisfies TranslationOf) but the namespace has no main-language file: nothing loads or checks its words.",
  "duplicate-key":
    "A catalog defines the same key twice (a dotted key next to the nested one, or two files for one namespace); one message is lost. Also a namespace's key that lies where a deeper namespace is (payment in checkout beside checkout.payment), whose words export and import cannot tell apart.",
  "icu-syntax": "A message is not valid ICU MessageFormat.",
  "icu-parity": "A translation's placeholders or tags differ from the default locale.",
  "plural-completeness": "A plural message lacks CLDR categories the locale uses.",
  "plural-invalid-category":
    "A plural uses a category the locale does not have (few in English), so that branch is never chosen.",
  "plural-parity":
    "The default locale's message uses plural (or selectordinal) on an argument and a translation prints it as a plain value, though its locale has plural forms.",
  "count-without-plural":
    "Off by default. A count (count, max, min, total, n, num, *Count) is printed as a plain number beside a word in a locale with plural forms, so the word cannot agree with it; a translation is reported only where its default-locale message is.",
  "empty-message": "A translation is empty or whitespace only, so it renders as blank text.",
  untranslated:
    "A translation's text is the same as the default locale's, so readers of that locale see the default language. Info; rule options allow texts (brand names, codes) and keys, and set the fewest words reported (2).",
  "hand-formatted-value":
    "A default-locale message writes a value by hand that a format argument should render for the locale: a range of two dates or times joined by a dash, a currency sign or common code beside an amount, a unit after a number, a relative time (days ago), a year after a copyright sign, a literal date, time or grouped number. Info; rule options read more locales, plural branches, and ignore keys.",
  "cjk-latin-spacing":
    "Japanese or Chinese text spaces Latin words, numbers or placeholders against the style set for its locale (words, the default: one space beside a Latin word only; space: beside each; none: no space). Off by default; latinArgs names the placeholders spaced like a Latin word.",
  "key-case":
    "A key segment is not in the configured case (camelCase by default); the namespace part of a key is not read. Off by default.",
  "namespace-size":
    "A namespace (or a catalog file, without namespaces) holds more messages than the configured maximum (300). Off by default.",
  "duplicate-value": "Several default-locale keys share the same text.",
  "hardcoded-text": "User-visible text is written inline instead of through a catalog.",
  "hardcoded-zod-message":
    "A zod validation message is written inline instead of coming from a catalog.",
  "zod-check-params":
    "A zod built-in check (.min, .max, .length, ...) is given a params option, which zod drops: its message never sees those values.",
  "translator-escape":
    "A translator is passed on as a value, so the calls made through it are not checked.",
  "space-joined-translations":
    "A translation is joined to another sentence with a typed space (another translation, or prose such as a note or description, with +, in a template, in an array joined by a space or between JSX children; or appended as ` ${t(x)}`), which is wrong where sentences take no space between them (Chinese, Japanese); join them with joinSentences from @typedintl/core/intl. Reported only when the project has such a locale, and not in test files. Info.",
  "suppression-without-reason":
    "A typedintl-ignore-next-line comment gives no reason (write it after two dashes: // typedintl-ignore-next-line -- why). Info.",
  "stale-suppression":
    "A typedintl-ignore-next-line comment silences no finding on its next line. Info.",
  "stale-config-entry":
    "A config entry matches nothing: an ignoreUnused or dynamicPrefixes entry no default-locale key falls under, a rule option's key glob (untranslated keys, an ignore list) that matches no key, or a custom rule's allow entry that lets no finding through. Info.",
  "missing-param": "A call does not pass a param the message uses.",
  "unknown-param": "A call passes a param the message does not use.",
  "invalid-catalog":
    "A catalog file could not be parsed, or is a JSON file (convert it with `typedintl migrate`).",
  "source-parse-error":
    "A source file has a syntax error, so its translation calls were not (all) checked.",
  "no-files": "No source files matched the include patterns.",
  "error-registry-invalid": "The configured error registry cannot be loaded or is invalid.",
  "error-message-missing": "An error code has no message in a locale.",
  "error-message-orphan": "An error message exists for a code that is not in the registry.",
  "error-param-undeclared": "An error message uses a param its code does not declare.",
  "error-param-optional-in-message": "An error message uses an optional param.",
  "error-param-type-mismatch":
    "An error message formats a param in a way its declared type does not allow.",
  "error-enum-label-missing":
    "A registry enum that a locale's error messages print has no label for one of its values there.",
  "error-generic-missing":
    "The generic error copy (generic.client/server/network.message, support) is missing.",
  "error-title-has-params":
    "An error title, action or generic copy uses a placeholder other than a context param.",
  "error-action-parity": "An error action exists in some locales but not in the default locale.",
  "error-render-failed":
    "An error message failed to render with sample params (check --render-errors).",
};

/** A built-in rule's description; a custom rule (`scope/name`) is described as one. */
const ruleDescription = (id: CheckRuleId | CustomRuleId): string =>
  isBuiltInRule(id)
    ? RULE_DESCRIPTIONS[id]
    : `A custom rule from the project's config (customRules: ${id}).`;

const isBuiltInRule = (id: string): id is CheckRuleId => Object.hasOwn(RULE_DESCRIPTIONS, id);

/** Percent-encode a relative path for a SARIF `uri` (spaces, `#`, `%`), keeping `/`. */
function toSarifUri(file: string): string {
  return file
    .replaceAll("\\", "/")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/** A directory as a base URI (`file:` URL ending in a slash). */
function toDirectoryUri(dir: string): string {
  const href = pathToFileURL(dir).href;
  return href.endsWith("/") ? href : `${href}/`;
}

function sarifLocation(diag: Diagnostic, fallbackFile: string, pathPrefix: string | undefined) {
  const hasFile = diag.file !== undefined && diag.file.length > 0;
  const region =
    hasFile && diag.line !== undefined
      ? {
          region: {
            startLine: diag.line,
            ...(diag.column === undefined ? {} : { startColumn: diag.column }),
          },
        }
      : {};
  return {
    physicalLocation: {
      artifactLocation: {
        uri: toSarifUri(
          toReportPath(hasFile ? (diag.file ?? fallbackFile) : fallbackFile, pathPrefix),
        ),
        uriBaseId: SRCROOT,
      },
      ...region,
    },
  };
}

/** SARIF 2.1.0 log for GitHub code scanning and other SARIF consumers. */
export const sarifFormatter: DiagnosticFormatter = {
  format: "sarif",
  render(result, options) {
    const fallbackFile = options?.fallbackFile ?? "typedintl.config.json";
    const ruleIds = Array.from(new Set(result.diagnostics.map((diag) => diag.rule)));
    const sarif = {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [
        {
          tool: {
            driver: {
              name: "@typedintl/cli",
              version: TYPEDINTL_CLI_VERSION,
              informationUri: "https://github.com/Kentakoong/typedintl",
              rules: ruleIds.map((id) => ({
                id,
                shortDescription: { text: ruleDescription(id) },
                helpUri: RULES_HELP_URI,
              })),
            },
          },
          originalUriBaseIds: {
            [SRCROOT]: {
              ...(options?.sourceRoot === undefined
                ? {}
                : { uri: toDirectoryUri(options.sourceRoot) }),
              description: {
                text: "The repository root; result paths are relative to it (see --path-prefix).",
              },
            },
          },
          results: result.diagnostics.map((diag) => ({
            ruleId: diag.rule,
            level: severityTo(diag.severity, "note"),
            message: { text: escapeControls(diag.message) },
            locations: [sarifLocation(diag, fallbackFile, options?.pathPrefix)],
          })),
        },
      ],
    };
    return JSON.stringify(sarif, null, 2);
  },
};

const FORMATTERS: Readonly<Record<DiagnosticFormat, DiagnosticFormatter>> = {
  pretty: prettyFormatter,
  json: jsonFormatter,
  github: githubFormatter,
  sarif: sarifFormatter,
};

/** Retrieve a `DiagnosticFormatter` implementation by format name. */
export function getDiagnosticFormatter(format: DiagnosticFormat): DiagnosticFormatter {
  return FORMATTERS[format];
}

/** Format `CheckResult` diagnostics using the specified `DiagnosticFormatter`. */
export function formatDiagnostics(
  result: CheckResult,
  format: DiagnosticFormat = "pretty",
  options?: FormatOptions,
): string {
  return FORMATTERS[format].render(result, options);
}
