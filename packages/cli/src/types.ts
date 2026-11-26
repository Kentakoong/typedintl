export type DiagnosticSeverity = "error" | "warning" | "info";

export type RuleSeverity = DiagnosticSeverity | "off";

export type CheckRuleId =
  | "missing-key"
  | "extra-key"
  | "undefined-key"
  | "unused-key"
  | "icu-syntax"
  | "icu-parity"
  | "plural-completeness"
  | "duplicate-value"
  | "hardcoded-text";

export type SyntaxKind = "icu" | "simple" | "i18next";

export type DiagnosticFormat = "pretty" | "json" | "github" | "sarif";

export interface Diagnostic {
  readonly rule: CheckRuleId;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly locale?: string | undefined;
  readonly key?: string | undefined;
}

export interface CheckStats {
  readonly filesScanned: number;
  readonly locales: readonly string[];
  readonly totalKeys: number;
  readonly usedKeys: number;
}

export interface CheckResult {
  readonly diagnostics: readonly Diagnostic[];
  readonly errors: number;
  readonly warnings: number;
  readonly infos: number;
  readonly passed: boolean;
  readonly stats: CheckStats;
}

export interface SourceProvider {
  readonly kind: "memory" | "disk";
  listFiles(patterns: readonly string[], ignore?: readonly string[]): Promise<readonly string[]>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
}

export interface DiagnosticFormatter {
  readonly format: DiagnosticFormat;
  render(result: CheckResult): string;
}
