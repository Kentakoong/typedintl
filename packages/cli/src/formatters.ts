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

function formatLocation(d: Diagnostic): string {
  if (d.file === undefined || d.file.length === 0) {
    return d.locale !== undefined && d.locale.length > 0 ? `[${d.locale}]` : "<project>";
  }
  if (d.line !== undefined && d.column !== undefined) return `${d.file}:${d.line}:${d.column}`;
  if (d.line !== undefined) return `${d.file}:${d.line}`;
  return d.file;
}

export const prettyFormatter: DiagnosticFormatter = {
  format: "pretty",
  render(result) {
    const lines: string[] = [];
    for (const d of result.diagnostics) {
      const tag = d.severity.toUpperCase().padEnd(7);
      const loc = formatLocation(d);
      lines.push(`${tag} ${loc} (${d.rule}) ${d.message}`);
    }
    if (lines.length > 0) lines.push("");
    lines.push(
      `Checked ${result.stats.filesScanned} file(s), ${result.stats.locales.length} locale(s), ${result.stats.totalKeys} key(s): ${result.errors} error(s), ${result.warnings} warning(s), ${result.infos} info(s).`,
    );
    return lines.join("\n");
  },
};

export const jsonFormatter: DiagnosticFormatter = {
  format: "json",
  render(result) {
    return JSON.stringify(result, null, 2);
  },
};

export const githubFormatter: DiagnosticFormatter = {
  format: "github",
  render(result) {
    const lines: string[] = [];
    for (const d of result.diagnostics) {
      const cmd =
        d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "notice";
      const props: string[] = [];
      if (d.file !== undefined && d.file.length > 0) props.push(`file=${escapeGithubProp(d.file)}`);
      if (d.line !== undefined) props.push(`line=${d.line}`);
      if (d.column !== undefined) props.push(`col=${d.column}`);
      const propPart = props.length > 0 ? ` ${props.join(",")}` : "";
      const msg = escapeGithubMessage(`[${d.rule}] ${d.message}`);
      lines.push(`::${cmd}${propPart}::${msg}`);
    }
    return lines.join("\n");
  },
};

export const sarifFormatter: DiagnosticFormatter = {
  format: "sarif",
  render(result) {
    const ruleIds = Array.from(new Set(result.diagnostics.map((d) => d.rule)));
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
          results: result.diagnostics.map((d) => ({
            ruleId: d.rule,
            level: d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "note",
            message: { text: d.message },
            ...(d.file !== undefined && d.file.length > 0
              ? {
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: d.file },
                        ...(d.line === undefined
                          ? {}
                          : {
                              region: {
                                startLine: d.line,
                                ...(d.column === undefined ? {} : { startColumn: d.column }),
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
