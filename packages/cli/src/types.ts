import type { CheckRuleId as ConfigCheckRuleId } from "@typedintl/core/config";

/** Severity attached to a reported {@link Diagnostic}. */
export type DiagnosticSeverity = "error" | "warning" | "info";

/** Configured severity for a rule; `"off"` disables it. */
export type RuleSeverity = DiagnosticSeverity | "off";

/** Every `typedintl check` rule ID (the valid keys of config `rules`). */
export const CHECK_RULE_IDS = [
  "missing-key",
  "extra-key",
  "undefined-key",
  "undefined-typed-key",
  "unused-key",
  "dynamic-key",
  "unused-dynamic-key",
  "redundant-dynamic-prefix",
  "key-types-unread",
  "indirect-namespace",
  "unused-namespace",
  "namespace-member-read",
  "locale-imports-entry",
  "dependency-locale-missing",
  "language-file-import",
  "language-file-form",
  "orphan-language-file",
  "duplicate-key",
  "icu-syntax",
  "icu-parity",
  "plural-completeness",
  "plural-invalid-category",
  "plural-parity",
  "count-without-plural",
  "empty-message",
  "untranslated",
  "hand-formatted-value",
  "cjk-latin-spacing",
  "key-case",
  "namespace-size",
  "duplicate-value",
  "hardcoded-text",
  "hardcoded-zod-message",
  "zod-check-params",
  "translator-escape",
  "space-joined-translations",
  "suppression-without-reason",
  "stale-suppression",
  "stale-config-entry",
  "missing-param",
  "unknown-param",
  "invalid-catalog",
  "source-parse-error",
  "no-files",
  "error-registry-invalid",
  "error-message-missing",
  "error-message-orphan",
  "error-param-undeclared",
  "error-param-optional-in-message",
  "error-param-type-mismatch",
  "error-enum-label-missing",
  "error-generic-missing",
  "error-title-has-params",
  "error-action-parity",
  "error-render-failed",
] as const;

/** Identifier of a `typedintl check` rule, as used in config `rules` and in diagnostics. */
export type CheckRuleId = (typeof CHECK_RULE_IDS)[number];

// `@typedintl/core/config` types `rules` keys with its own copy of the IDs; fail the build if they drift.
type SameRuleIds = [CheckRuleId] extends [ConfigCheckRuleId]
  ? [ConfigCheckRuleId] extends [CheckRuleId]
    ? true
    : false
  : false;
const sameRuleIds: SameRuleIds = true;
void sameRuleIds;

/** ID of a rule from config `customRules`: `scope/name`. */
export type CustomRuleId = `${string}/${string}`;

/** Message syntax the catalogs are written in. */
export type SyntaxKind = "icu" | "simple" | "i18next";

/** Output format for {@link CheckResult} reports. */
export type DiagnosticFormat = "pretty" | "json" | "github" | "sarif";

/** One finding reported by `typedintl check`. */
export interface Diagnostic {
  /** Rule that produced the finding: a built-in rule, or a custom rule's `scope/name`. */
  readonly rule: CheckRuleId | CustomRuleId;
  /** Effective severity after config overrides. */
  readonly severity: DiagnosticSeverity;
  /** Human-readable description. */
  readonly message: string;
  /** Source or catalog file, relative to the project root. */
  readonly file?: string | undefined;
  /** 1-based line in `file`. */
  readonly line?: number | undefined;
  /** 1-based column in `file`. */
  readonly column?: number | undefined;
  /** Locale the finding applies to, for catalog rules. */
  readonly locale?: string | undefined;
  /** Dotted message key the finding applies to. */
  readonly key?: string | undefined;
}

/** Counters describing what a check run looked at. */
export interface CheckStats {
  /** Number of source files scanned for key references. */
  readonly filesScanned: number;
  /** Locales discovered in the catalogs. */
  readonly locales: readonly string[];
  /** Number of keys in the reference (default-locale) catalog. */
  readonly totalKeys: number;
  /** Number of those keys referenced from source. */
  readonly usedKeys: number;
  /**
   * `true` when the check stopped at the project's JSON catalogs, its only catalogs, before
   * scanning code (so `filesScanned: 0` says nothing about the include patterns).
   */
  readonly stoppedAtJsonCatalogs?: true | undefined;
}

/** Result of {@link checkProject}: diagnostics plus summary counts. */
export interface CheckResult {
  /** Every finding, in report order. */
  readonly diagnostics: readonly Diagnostic[];
  /** Number of `error` diagnostics. */
  readonly errors: number;
  /** Number of `warning` diagnostics. */
  readonly warnings: number;
  /** Number of `info` diagnostics. */
  readonly infos: number;
  /** `true` when there are no errors. */
  readonly passed: boolean;
  /** What the run scanned. */
  readonly stats: CheckStats;
}

/**
 * File access used by the CLI, so checks can run against disk or an in-memory file map.
 * Create one with `createDiskSourceProvider` or `createMemorySourceProvider`.
 */
export interface SourceProvider {
  /** Backing store kind. */
  readonly kind: "memory" | "disk";
  /** Absolute root directory for disk providers; lets workers read files themselves. */
  readonly root?: string | undefined;
  /**
   * Let the config and `errors.registry` point at files outside `root` (`--allow-outside-root`).
   * Off by default: the CLI imports and runs those modules.
   */
  readonly allowOutsideRoot?: boolean | undefined;
  /**
   * Lists files matching glob `patterns`, minus `ignore`.
   *
   * @param patterns - Glob patterns relative to the root.
   * @param ignore - Glob patterns to exclude.
   * @returns Matching paths relative to the root, sorted.
   */
  listFiles(patterns: readonly string[], ignore?: readonly string[]): Promise<readonly string[]>;
  /**
   * Reads a file as UTF-8.
   *
   * @param path - Path relative to the root.
   * @returns The file contents.
   */
  readFile(path: string): Promise<string>;
  /**
   * Writes a UTF-8 file, creating parent directories as needed.
   *
   * @param path - Path relative to the root.
   * @param content - New contents.
   */
  writeFile(path: string, content: string): Promise<void>;
  /**
   * Writes several UTF-8 files as one change: when one cannot be written, none is. Providers
   * without it write one by one.
   *
   * @param files - Paths relative to the root, and their contents.
   */
  writeFiles?(files: readonly { readonly path: string; readonly content: string }[]): Promise<void>;
  /**
   * Deletes a file; a missing one is not an error. Never outside the root (even when writes may
   * go there) and never through a symlink. Providers without it delete nothing (and say so where
   * a command would).
   *
   * @param path - Path relative to the root.
   */
  deleteFile?(path: string): Promise<void>;
}

/** Options for {@link DiagnosticFormatter.render}. */
export interface FormatOptions {
  /**
   * File used as the location of findings that have none (such as `no-files`), for formats that
   * require one (SARIF). The CLI passes the config file. @default "typedintl.config.json"
   */
  readonly fallbackFile?: string | undefined;
  /**
   * Directory prepended to every file path in `github` and `sarif` output, so paths are relative to
   * the repository root GitHub resolves them against (e.g. `"apps/web"` for `--cwd apps/web`).
   * Build it with `resolveReportPaths`. @default ""
   */
  readonly pathPrefix?: string | undefined;
  /**
   * Absolute directory the prefixed paths are relative to (the repository root); SARIF records it as
   * the `uri` of `%SRCROOT%`. Left out of the log when unset.
   */
  readonly sourceRoot?: string | undefined;
}

/** Renders a {@link CheckResult} in one {@link DiagnosticFormat}. */
export interface DiagnosticFormatter {
  /** Format this formatter produces. */
  readonly format: DiagnosticFormat;
  /**
   * Renders the result.
   *
   * @param result - Check result to render.
   * @param options - Rendering options.
   * @returns The report text.
   */
  render(result: CheckResult, options?: FormatOptions): string;
}
