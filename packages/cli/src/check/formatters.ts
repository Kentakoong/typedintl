import type {
  CheckResult,
  CheckRuleId,
  Diagnostic,
  DiagnosticFormat,
  DiagnosticFormatter,
  FormatOptions,
} from "../types.js";
import { TYPEDINTL_CLI_VERSION } from "../version.js";

/** Escape a GitHub workflow-command property value (`file=`). */
export function escapeGithubProp(val: string): string {
  return val
    .replaceAll("%", "%25")
    .replaceAll("\r", "%0D")
    .replaceAll("\n", "%0A")
    .replaceAll(":", "%3A")
    .replaceAll(",", "%2C");
}

/** Escape a GitHub workflow-command message. */
export function escapeGithubMessage(val: string): string {
  return val.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

function formatLocation(diag: Diagnostic): string {
  if (diag.file === undefined || diag.file.length === 0) {
    return diag.locale !== undefined && diag.locale.length > 0 ? `[${diag.locale}]` : "<project>";
  }
  if (diag.line !== undefined && diag.column !== undefined) {
    return `${diag.file}:${diag.line}:${diag.column}`;
  }
  if (diag.line !== undefined) return `${diag.file}:${diag.line}`;
  return diag.file;
}

const severityTo = (severity: Diagnostic["severity"], infoName: string): string =>
  severity === "info" ? infoName : severity;

/** Human-readable terminal report. */
export const prettyFormatter: DiagnosticFormatter = {
  format: "pretty",
  render(result) {
    const lines: string[] = [];
    for (const diag of result.diagnostics) {
      const tag = diag.severity.toUpperCase().padEnd(7);
      const loc = formatLocation(diag);
      lines.push(`${tag} ${loc} (${diag.rule}) ${diag.message}`);
    }
    if (lines.length > 0) lines.push("");
    lines.push(
      `Checked ${result.stats.filesScanned} file(s), ${result.stats.locales.length} locale(s), ${result.stats.totalKeys} key(s): ${result.errors} error(s), ${result.warnings} warning(s), ${result.infos} info(s).`,
    );
    return lines.join("\n");
  },
};

/** The full {@link CheckResult} as indented JSON. */
export const jsonFormatter: DiagnosticFormatter = {
  format: "json",
  render(result) {
    return JSON.stringify(result, null, 2);
  },
};

/** GitHub Actions workflow commands (`::error file=...::`), shown as PR annotations. */
export const githubFormatter: DiagnosticFormatter = {
  format: "github",
  render(result) {
    const lines: string[] = [];
    for (const diag of result.diagnostics) {
      const cmd = severityTo(diag.severity, "notice");
      const props: string[] = [];
      if (diag.file !== undefined && diag.file.length > 0)
        props.push(`file=${escapeGithubProp(diag.file)}`);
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
  "unused-key": "A default-locale key is not referenced from source code.",
  "dynamic-key":
    "A translation call's key (or its translator's namespace) cannot be resolved statically, so it is not checked; list its prefix in dynamicPrefixes or its keys in ignoreUnused. Info by default.",
  "duplicate-key":
    "A catalog defines the same key twice (a duplicate JSON key, a dotted key next to the nested one, or two files for one namespace); one message is lost.",
  "icu-syntax": "A message is not valid ICU MessageFormat.",
  "icu-parity": "A translation's placeholders or tags differ from the default locale.",
  "plural-completeness": "A plural message lacks CLDR categories the locale uses.",
  "duplicate-value": "Several default-locale keys share the same text.",
  "hardcoded-text": "User-visible text is written inline instead of through a catalog.",
  "missing-param": "A call does not pass a param the message uses.",
  "unknown-param": "A call passes a param the message does not use.",
  "invalid-catalog": "A catalog file could not be parsed.",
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
  "error-enum-label-missing": "A registry enum value has no label in a locale.",
  "error-generic-missing":
    "The generic error copy (generic.client/server/network, support) is missing.",
  "error-title-has-params":
    "An error title or action uses a placeholder (they render without params).",
  "error-action-parity": "An error action exists in some locales but not in the default locale.",
  "error-render-failed":
    "An error message failed to render with sample params (check --render-errors).",
};

/** Percent-encode a relative path for a SARIF `uri` (spaces, `#`, `%`), keeping `/`. */
function toSarifUri(file: string): string {
  return file
    .replaceAll("\\", "/")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function sarifLocation(diag: Diagnostic, fallbackFile: string) {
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
        uri: toSarifUri(hasFile ? (diag.file ?? fallbackFile) : fallbackFile),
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
                shortDescription: { text: RULE_DESCRIPTIONS[id] },
                helpUri: RULES_HELP_URI,
              })),
            },
          },
          originalUriBaseIds: {
            [SRCROOT]: { description: { text: "The project root typedintl ran in (--cwd)." } },
          },
          results: result.diagnostics.map((diag) => ({
            ruleId: diag.rule,
            level: severityTo(diag.severity, "note"),
            message: { text: diag.message },
            locations: [sarifLocation(diag, fallbackFile)],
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
