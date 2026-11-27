import type { CheckResult, Diagnostic, DiagnosticFormat, DiagnosticFormatter } from "./types.js";
import { TYPEDINTL_CLI_VERSION } from "./version.js";

function escapeGithubProp(val: string): string {
  return val
    .replaceAll("%", "%25")
    .replaceAll("\r", "%0D")
    .replaceAll("\n", "%0A")
    .replaceAll(":", "%3A")
    .replaceAll(",", "%2C");
}

function escapeGithubMessage(val: string): string {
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

/** SARIF 2.1.0 log for GitHub code scanning and other SARIF consumers. */
export const sarifFormatter: DiagnosticFormatter = {
  format: "sarif",
  render(result) {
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
              rules: ruleIds.map((id) => ({ id })),
            },
          },
          results: result.diagnostics.map((diag) => ({
            ruleId: diag.rule,
            level: severityTo(diag.severity, "note"),
            message: { text: diag.message },
            ...(diag.file !== undefined && diag.file.length > 0
              ? {
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: diag.file },
                        ...(diag.line === undefined
                          ? {}
                          : {
                              region: {
                                startLine: diag.line,
                                ...(diag.column === undefined ? {} : { startColumn: diag.column }),
                              },
                            }),
                      },
                    },
                  ],
                }
              : {}),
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
): string {
  return FORMATTERS[format].render(result);
}
