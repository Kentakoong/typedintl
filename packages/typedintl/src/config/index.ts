import type { I18nConfig, LocaleOf, SyntaxName } from "../core/define-types.js";

export type { LocaleOf, SyntaxName };

/** Severity of a `typedintl check` rule. */
export type RuleSeverity = "off" | "info" | "warning" | "error";

/** A `typedintl check` rule ID (kept equal to the CLI's `CHECK_RULE_IDS` by a type test there). */
export type CheckRuleId =
  | "missing-key"
  | "extra-key"
  | "undefined-key"
  | "undefined-typed-key"
  | "unused-key"
  | "dynamic-key"
  | "unused-dynamic-key"
  | "redundant-dynamic-prefix"
  | "indirect-namespace"
  | "unused-namespace"
  | "namespace-member-read"
  | "locale-imports-entry"
  | "language-file-import"
  | "language-file-form"
  | "orphan-language-file"
  | "duplicate-key"
  | "icu-syntax"
  | "icu-parity"
  | "plural-completeness"
  | "plural-invalid-category"
  | "plural-parity"
  | "count-without-plural"
  | "empty-message"
  | "duplicate-value"
  | "hardcoded-text"
  | "hardcoded-zod-message"
  | "translator-escape"
  | "missing-param"
  | "unknown-param"
  | "invalid-catalog"
  | "source-parse-error"
  | "no-files"
  | "error-registry-invalid"
  | "error-message-missing"
  | "error-message-orphan"
  | "error-param-undeclared"
  | "error-param-optional-in-message"
  | "error-param-type-mismatch"
  | "error-enum-label-missing"
  | "error-generic-missing"
  | "error-title-has-params"
  | "error-action-parity"
  | "error-render-failed";

/**
 * `typedintl.config.ts`: read by the app (`defineI18n({ config })`) and by the CLI. Use erasable
 * TypeScript only (no enums or namespaces): the CLI loads it with Node's type stripping.
 */
export interface TypedintlConfig extends I18nConfig {
  /** Supported locales, at least one. The first one is the default unless `defaultLocale` is set. */
  readonly locales: readonly [string, ...string[]];
  // CLI-only options (see the CLI reference); the app ignores them.
  /** Source globs the CLI scans for `t()` calls. */
  readonly include?: readonly string[] | undefined;
  /** Globs the CLI skips. */
  readonly exclude?: readonly string[] | undefined;
  /** Key prefixes built at runtime (never reported as unused). */
  readonly dynamicPrefixes?: readonly string[] | undefined;
  /**
   * Resolve keys built from variables by their TypeScript types (`t(item.labelKey)`,
   * `` t(`status.${status}`) ``), with the project's own `typescript`. @default true
   */
  readonly keyTypes?: boolean | undefined;
  /** The tsconfig `keyTypes` reads, relative to the root. Default: the nearest `tsconfig.json`. */
  readonly tsconfig?: string | undefined;
  /** Key globs never reported as unused. */
  readonly ignoreUnused?: readonly string[] | undefined;
  /** Literal strings allowed in JSX. */
  readonly allowedStrings?: readonly string[] | undefined;
  /** JSX components whose text is never reported as hardcoded. */
  readonly ignoreComponents?: readonly string[] | undefined;
  /** Extra translation function names the scanner follows. */
  readonly translationFunctions?: readonly string[] | undefined;
  /**
   * Extra hook names the scanner reads like `useTranslations(namespace)`: what they return, or its
   * `t` (`const { t } = getServerTranslations("auth", ctx)`), translates in that namespace.
   */
  readonly translationHooks?: readonly string[] | undefined;
  /** Minimum length for `duplicate-value`. */
  readonly duplicateMinLength?: number | undefined;
  /**
   * Strict preset: `dynamic-key`, `hardcoded-text`, `hardcoded-zod-message` and
   * `translator-escape` become errors (`rules` entries still win). Also `typedintl check --strict`.
   */
  readonly strict?: boolean | undefined;
  /** Exit non-zero on warnings. */
  readonly failOnWarnings?: boolean | undefined;
  /** Worker threads for scanning: `true` (auto), `false` or a count. */
  readonly workers?: boolean | number | undefined;
  /** Output path of `typedintl compile`. */
  readonly compileOut?: string | undefined;
  /** Per-rule severity overrides, keyed by rule ID. */
  readonly rules?: Readonly<Partial<Record<CheckRuleId, RuleSeverity>>> | undefined;
  /**
   * Rule severities for the findings in some files: `files` are globs relative to the root (as
   * `include`), matched against the file a finding is in, a source or a catalog file. The last
   * entry that matches and sets a rule wins over `rules` and `strict`.
   *
   * @example
   * ```ts
   * overrides: [{ files: ["src/admin/**"], rules: { "hardcoded-text": "off" } }]
   * ```
   */
  readonly overrides?:
    | readonly {
        readonly files: readonly string[];
        readonly rules: Readonly<Partial<Record<CheckRuleId, RuleSeverity>>>;
      }[]
    | undefined;
}

/**
 * Declare the project's i18n config once, for the app and the CLI. Literal locale types are kept
 * (`LocaleOf<typeof config>` is `"en" | "de"`), and `defaultLocale` must be one of `locales`.
 *
 * @param config - Locales, syntax, catalog pattern, lazy namespaces and CLI options.
 * @returns `config` unchanged.
 * @throws When `defaultLocale` is not one of `locales`.
 * @example
 * ```ts
 * // typedintl.config.ts
 * import { defineConfig } from "@typedintl/core/config";
 * export default defineConfig({
 *   locales: ["en", "de"],
 *   catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
 *   lazy: ["checkout"],
 * });
 * ```
 */
export function defineConfig<const TConfig extends TypedintlConfig>(
  config: TConfig & { readonly defaultLocale?: TConfig["locales"][number] | undefined },
): TConfig {
  const { defaultLocale, locales } = config;
  if (defaultLocale !== undefined && !locales.includes(defaultLocale)) {
    throw new Error(
      `[typedintl] defaultLocale "${defaultLocale}" is not one of locales (${locales.join(", ")})`,
    );
  }
  return config;
}
