import type { I18nConfig, LocaleOf, SyntaxName } from "../core/define-types.js";
import { mergeConfigs, missingRequiredLocales } from "./merge.js";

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
  | "key-types-unread"
  | "indirect-namespace"
  | "unused-namespace"
  | "namespace-member-read"
  | "locale-imports-entry"
  | "dependency-locale-missing"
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
  | "untranslated"
  | "hand-formatted-value"
  | "cjk-latin-spacing"
  | "key-case"
  | "namespace-size"
  | "duplicate-value"
  | "hardcoded-text"
  | "hardcoded-zod-message"
  | "zod-check-params"
  | "translator-escape"
  | "space-joined-translations"
  | "suppression-without-reason"
  | "stale-suppression"
  | "stale-config-entry"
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
 * The ID of a rule from `customRules`: a scope and a name (`"app/no-vendor-names"`), so it never
 * clashes with a built-in rule.
 */
export type CustomRuleId = `${string}/${string}`;

/** Options of `untranslated`. */
export interface UntranslatedOptions {
  /**
   * Texts that may stay the same in every locale: brand names, codes, numerals (`"Google Analytics"`,
   * `"PDF"`). Compared with the message's visible text, trimmed.
   */
  readonly allow?: readonly string[] | undefined;
  /** Key globs never reported (`"legal.*"`); each must match a key, or `stale-config-entry` reports it. */
  readonly ignore?: readonly string[] | undefined;
  /** Fewest words the visible text must have to be reported (single words are often cognates). @default 2 */
  readonly minWords?: number | undefined;
}

/** Options of `cjk-latin-spacing`. */
export interface CjkLatinSpacingOptions {
  /**
   * How CJK text meets Latin text. `"words"`: one space beside a Latin word, none beside a number
   * or a placeholder (`QR コード`, `3件`, `{name}さん`). `"space"`: one space beside each of them
   * (`QR 码`, `3 个`, `{name} 的`). `"none"`: no space beside any of them. A map from locale (or a
   * shorter form of it: `zh-Hant` for `zh-Hant-TW`, then `zh`) to style sets each locale's own.
   * @default "words"
   */
  readonly style?:
    | CjkLatinSpacingStyle
    | Readonly<Record<string, CjkLatinSpacingStyle>>
    | undefined;
  /**
   * Locales checked, by language (`"ja"` covers `ja-JP`). With a `style` map, the locales it
   * names are checked too, and a listed locale it does not name takes `"words"`.
   * @default ["ja", "zh"]
   */
  readonly locales?: readonly string[] | undefined;
  /** Substrings that are never reported (`"Wi-Fi接続"`, a fixed term). */
  readonly allow?: readonly string[] | undefined;
  /**
   * Arguments whose value is always a Latin word (a product name, a code, an address:
   * `"appName"`, `"currency"`, `"url"`): spaced like a Latin word, so under `"words"` they take
   * a space (`{appName} の`) where other arguments take none.
   */
  readonly latinArgs?: readonly string[] | undefined;
  /** Key globs never reported (`"legal.terms.*"`); each must match a key, or `stale-config-entry` reports it. */
  readonly ignore?: readonly string[] | undefined;
}

/** A spacing style of `cjk-latin-spacing`. */
export type CjkLatinSpacingStyle = "space" | "words" | "none";

/** Options of `key-case`. */
export interface KeyCaseOptions {
  /** The case every key segment is written in. @default "camelCase" */
  readonly style?: "camelCase" | "PascalCase" | "snake_case" | "kebab-case" | undefined;
  /** Key globs never reported. */
  readonly ignore?: readonly string[] | undefined;
}

/** Options of `hand-formatted-value`. */
export interface HandFormattedValueOptions {
  /**
   * Locales read, by language (`"th"` covers `th-TH`). A translation usually copies its default
   * message, so only the default locale is read unless a language with patterns of its own is
   * listed. @default [the default locale]
   */
  readonly locales?: readonly string[] | undefined;
  /**
   * Also report a unit or a relative time a plural branch spells out (`# minutes`, `# days ago`),
   * for a project that passes every duration and relative time formatted. @default false
   */
  readonly pluralUnits?: boolean | undefined;
  /** Key globs never reported; each must match a key, or `stale-config-entry` reports it. */
  readonly ignore?: readonly string[] | undefined;
}

/** Options of `namespace-size`. */
export interface NamespaceSizeOptions {
  /** Most messages a namespace (or, without namespaces, a catalog file) may hold. @default 300 */
  readonly max?: number | undefined;
}

/** Options of `language-file-form`. */
export interface LanguageFileFormOptions {
  /**
   * Hold only type imports, `defineMessages` from `@typedintl/core` and the words written inline in
   * the default export: no named `const`, spread, `as const`, other value import or other statement.
   * @default false
   */
  readonly wordsOnly?: boolean | undefined;
}

/** The options a built-in rule takes, as the second item of its `rules` entry. */
export interface CheckRuleOptions {
  readonly untranslated: UntranslatedOptions;
  readonly "hand-formatted-value": HandFormattedValueOptions;
  readonly "cjk-latin-spacing": CjkLatinSpacingOptions;
  readonly "key-case": KeyCaseOptions;
  readonly "namespace-size": NamespaceSizeOptions;
  readonly "language-file-form": LanguageFileFormOptions;
}

/** A `rules` entry: a severity, or for a rule with options `[severity, options]`. */
export type RuleSetting<TRule extends string = CheckRuleId> = TRule extends keyof CheckRuleOptions
  ? RuleSeverity | readonly [RuleSeverity, CheckRuleOptions[TRule]]
  : RuleSeverity;

/** Config `rules`: built-in rules by ID (with options where they take some), custom rules by ID. */
export type RulesConfig = {
  readonly [TRule in CheckRuleId]?: RuleSetting<TRule>;
} & { readonly [TRule in CustomRuleId]?: RuleSeverity };

/** `overrides` rules: a severity per rule; options are set once, in `rules`. */
export type OverrideRulesConfig = {
  readonly [TRule in CheckRuleId | CustomRuleId]?: RuleSeverity;
};

/** How an ICU argument is formatted, as a custom rule reads it. */
export interface CheckMessageArg {
  /** Argument name. */
  readonly name: string;
  /** `plain` for `{x}`; else the format or match type. */
  readonly kind: "plain" | "number" | "date" | "time" | "plural" | "selectordinal" | "select";
  /** The style or skeleton (`{n, number, percent}` has `percent`). */
  readonly style?: string | undefined;
}

/** One message of one locale, as a custom rule's `check` receives it. */
export interface CheckMessage {
  /** Locale of the message. */
  readonly locale: string;
  /** The project's default locale. */
  readonly defaultLocale: string;
  /** Full dotted key (with the namespace prefix). */
  readonly key: string;
  /** The namespace that holds the message (`""` without namespaces), when known. */
  readonly namespace: string | undefined;
  /** The message template as written. */
  readonly message: string;
  /** Message syntax of the project. */
  readonly syntax: "icu" | "simple" | "i18next";
  /**
   * The text a reader sees, without arguments or tags: every branch of a plural or select, joined
   * by a line break. For other syntaxes, the template with its placeholders removed.
   */
  readonly text: string;
  /** Every ICU argument with its formatting, in source order (repeats included). */
  readonly args: readonly CheckMessageArg[];
  /** The default locale's message for the same key, if it has one. */
  readonly defaultMessage: string | undefined;
  /** Catalog file, relative to the project root. */
  readonly file: string;
  /** 1-based line of the message. */
  readonly line: number;
  /** 1-based column of the message. */
  readonly column: number;
}

/** A finding of a custom rule: its text, and a severity that replaces the rule's own. */
export interface CheckFinding {
  readonly message: string;
  readonly severity?: "error" | "warning" | "info" | undefined;
  /** What the finding is about (`"Stripe"`): an `allow` entry with `matches` allows only these. */
  readonly match?: string | undefined;
}

/**
 * One entry of a custom rule's `allow` list: findings it lets through, and why. An entry whose key
 * glob lets no finding through any more is reported by `stale-config-entry`, so the list never
 * outlives the copy.
 */
export interface CustomRuleAllowance {
  /**
   * Keys the entry allows findings at, as `ignoreUnused` reads them: an exact key, a prefix ending
   * in `.` or `*`, or a glob.
   */
  readonly keys: readonly string[];
  /** The finding `match`es it allows (`["Stripe"]`); without it, every finding at those keys. */
  readonly matches?: readonly string[] | undefined;
  /** Why these findings are right; required. */
  readonly reason: string;
}

/** What a custom rule's `check` returns: no finding, one, or several. */
export type CheckResultOf =
  | string
  | CheckFinding
  | readonly (string | CheckFinding)[]
  | undefined
  | null
  | void;

/**
 * A project rule `typedintl check` runs over every catalog message: copy policy (vendor names,
 * formal address, banned words) as a matcher. Rules live in their own module, which only the CLI
 * loads (`customRules: "./typedintl.rules.ts"`), so they never reach the app's bundle. The module
 * default-exports a list of rules.
 *
 * @example
 * ```ts
 * // typedintl.rules.ts
 * import type { CustomCheckRule } from "@typedintl/core/config";
 *
 * export default [
 *   {
 *     id: "app/no-vendor-names",
 *     severity: "warning",
 *     locales: ["en", "de"],
 *     check: ({ key, text }) =>
 *       key !== "billing.poweredBy" && /\bStripe\b/u.test(text) ? "names a vendor" : undefined,
 *   },
 * ] satisfies CustomCheckRule[];
 * ```
 */
export interface CustomCheckRule {
  /** `scope/name`; `rules` and `overrides` set its severity by this ID. */
  readonly id: CustomRuleId;
  /** Severity of its findings unless `rules` sets one. @default "error" */
  readonly severity?: "error" | "warning" | "info" | undefined;
  /** Locales checked, by language (`"de"` covers `de-AT`); default every locale. */
  readonly locales?: readonly string[] | undefined;
  /** Findings let through, each with its keys and reason (see {@link CustomRuleAllowance}). */
  readonly allow?: readonly CustomRuleAllowance[] | undefined;
  /**
   * Reads one message and returns its findings, synchronously. A rule that throws is reported
   * once, at the first message it threw on, and does not run again in that check.
   */
  readonly check: (message: CheckMessage) => CheckResultOf;
}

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
   * Strict preset: `dynamic-key`, `key-types-unread`, `hardcoded-text`, `hardcoded-zod-message`
   * and `translator-escape` become errors (`rules` entries still win). Also `typedintl check --strict`.
   */
  readonly strict?: boolean | undefined;
  /**
   * Config files this one extends, read by the CLI: paths relative to this file
   * (`"../../typedintl.base.json"`) or a package specifier (`"@acme/i18n/typedintl.json"`). Later
   * entries win over earlier ones, and this file wins over all. Fields are replaced, except `rules`
   * and `errors` (merged key by key), `overrides` (appended, so this file's win) and
   * `requiredLocales` (united). A base from a package (or a path into `node_modules`) cannot set
   * `customRules` or an `errors` registry, the modules the CLI imports, nor extend a `.ts` or `.mjs`
   * config, which is imported to be read: name them in your own config.
   * The app's runtime never reads it: in a TypeScript config, combine the objects with
   * `extendConfig` instead.
   */
  readonly extends?: string | readonly string[] | undefined;
  /**
   * Locales every config that extends this one must keep in its `locales`: a workspace's floor. A
   * package may add locales but not drop one; a `locales` list that misses one is an error, in the
   * CLI and in `extendConfig`.
   */
  readonly requiredLocales?: readonly string[] | undefined;
  /** Exit non-zero on warnings. */
  readonly failOnWarnings?: boolean | undefined;
  /** Worker threads for scanning: `true` (auto), `false` or a count. */
  readonly workers?: boolean | number | undefined;
  /**
   * Per-rule severity overrides, keyed by rule ID. A rule with options takes `[severity, options]`
   * (`"untranslated": ["warning", { allow: ["PDF"] }]`); a custom rule is keyed by its ID.
   */
  readonly rules?: RulesConfig | undefined;
  /**
   * The module of the project's own check rules (see {@link CustomCheckRule}), relative to this
   * config: `"./typedintl.rules.ts"`. Only the CLI loads it (ESM or CommonJS), so the rules never
   * reach the app's bundle. A base from a package (an `extends` that is no `./` or `../` path, or
   * one into `node_modules`) cannot set it: set it in your own config. Extending a package's JSON
   * config then runs none of its code; a package's `.ts` or `.mjs` base runs only when this config
   * names it in `extends`.
   */
  readonly customRules?: string | undefined;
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
        readonly rules: OverrideRulesConfig;
      }[]
    | undefined;
}

/**
 * A config that names its bases in `extends`: any field may be left to them, `locales` too. Only
 * the CLI reads `extends`, so the app's runtime cannot take one that leaves out `locales`: a
 * config the app reads combines its base with `extendConfig`.
 */
export type ExtendingConfig = ConfigBase & {
  readonly extends: string | readonly string[];
};

/** `never` for each field of `TConfig` a config does not have: a misspelt one is a type error. */
type OnlyConfigFields<TConfig> = {
  readonly [TKey in Exclude<keyof TConfig, keyof TypedintlConfig>]: never;
};

/** The locales a config's `defaultLocale` may name: its own, or any when its base has them. */
type DefaultLocaleIn<TConfig> = TConfig extends {
  readonly locales: readonly (infer TLocale extends string)[];
}
  ? TLocale
  : string;

/**
 * Declare the project's i18n config once, for the app and the CLI. Literal locale types are kept
 * (`LocaleOf<typeof config>` is `"en" | "de"`), and `defaultLocale` must be one of `locales`. A
 * config with `extends` may leave `locales`, and any other field, to its bases (see
 * {@link ExtendingConfig}).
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
export function defineConfig<const TConfig extends ExtendingConfig>(
  config: TConfig &
    OnlyConfigFields<TConfig> & { readonly defaultLocale?: DefaultLocaleIn<TConfig> | undefined },
): TConfig;
export function defineConfig<const TConfig extends TypedintlConfig>(
  config: TConfig &
    OnlyConfigFields<TConfig> & {
      readonly defaultLocale?: TConfig["locales"][number] | undefined;
    },
): TConfig;
export function defineConfig(
  config: TypedintlConfig | ExtendingConfig,
): TypedintlConfig | ExtendingConfig {
  const { defaultLocale, locales } = config;
  // A config that leaves its locales to its bases cannot check its default here.
  if (defaultLocale !== undefined && locales !== undefined && !locales.includes(defaultLocale)) {
    throw new Error(
      `[typedintl] defaultLocale "${defaultLocale}" is not one of locales (${locales.join(", ")})`,
    );
  }
  return config;
}

/** A config that others extend: a whole `TypedintlConfig`, or only the part they share. */
export type ConfigBase = Partial<Omit<TypedintlConfig, "extends">>;

type FieldOf<TConfig, TKey extends string> = TKey extends keyof TConfig
  ? Exclude<TConfig[TKey], undefined>
  : never;
type ObjectOf<TValue> = [TValue] extends [never] ? unknown : TValue;
type ItemOf<TValue> = TValue extends readonly (infer TItem)[] ? TItem : never;
/** The fields `extendConfig` combines instead of replacing. */
type CombinedKey = "rules" | "errors" | "overrides" | "requiredLocales";

/** `rules` and `errors`: the base's keys, with the config's over them. */
type MergedMap<TBase, TConfig, TKey extends "rules" | "errors"> = [
  FieldOf<TBase, TKey> | FieldOf<TConfig, TKey>,
] extends [never]
  ? unknown
  : {
      readonly [Name in TKey]: Omit<
        ObjectOf<FieldOf<TBase, TKey>>,
        keyof ObjectOf<FieldOf<TConfig, TKey>>
      > &
        ObjectOf<FieldOf<TConfig, TKey>>;
    };

/** `overrides` and `requiredLocales`: the base's entries, then the config's. */
type JoinedList<TBase, TConfig, TKey extends "overrides" | "requiredLocales"> = [
  FieldOf<TBase, TKey> | FieldOf<TConfig, TKey>,
] extends [never]
  ? unknown
  : {
      readonly [Name in TKey]: readonly (
        | ItemOf<FieldOf<TBase, TKey>>
        | ItemOf<FieldOf<TConfig, TKey>>
      )[];
    };

/**
 * What `extendConfig(base, config)` returns: `config`'s fields over `base`'s, with `rules` and
 * `errors` merged key by key and `overrides` and `requiredLocales` joined, as at run time.
 */
export type ExtendedConfig<TBase, TConfig> = Omit<TBase, keyof TConfig | CombinedKey> &
  Omit<TConfig, CombinedKey> &
  MergedMap<TBase, TConfig, "rules"> &
  MergedMap<TBase, TConfig, "errors"> &
  JoinedList<TBase, TConfig, "overrides"> &
  JoinedList<TBase, TConfig, "requiredLocales">;

/**
 * Declare a config that extends a base: a workspace shares one base, and each package adds its own
 * `include`, `catalogs` or locales. The result is a plain config for `defineI18n({ config })` and
 * the CLI (see {@link mergeConfigs} for what is replaced and what is merged). A base's
 * `requiredLocales` are a floor: the package may add locales but not drop one, and `locales` may
 * be left out to take the base's. Not part of `defineConfig`, so an app that does not extend
 * ships no merge code.
 *
 * @param base - The shared config, a `defineConfig` or `extendConfig` result.
 * @param config - This package's fields, which win over the base's.
 * @returns The combined config.
 * @throws When `locales` drops a locale the base requires, or `defaultLocale` is not one of them.
 * @example
 * ```ts
 * // packages/web/typedintl.config.ts
 * import { extendConfig } from "@typedintl/core/config";
 * import base from "../../typedintl.base.ts"; // locales: ["en", "de"], requiredLocales: ["en", "de"]
 * export default extendConfig(base, { locales: ["en", "de", "fr"], include: ["src/**\/*.tsx"] });
 * ```
 */
export function extendConfig<const TBase extends ConfigBase, const TConfig extends ConfigBase>(
  base: TBase,
  config: TConfig,
): ExtendedConfig<TBase, TConfig> {
  const combined = mergeConfigs(base, config);
  const { locales, defaultLocale, requiredLocales } = combined as ConfigBase;
  const missing = missingRequiredLocales({ locales, requiredLocales });
  if (missing.length > 0) {
    throw new Error(
      `[typedintl] locales omits ${missing.map((locale) => `"${locale}"`).join(", ")}, which requiredLocales lists (${(requiredLocales ?? []).join(", ")}): add ${missing.length > 1 ? "them" : "it"} to locales, or leave locales out to take the base's`,
    );
  }
  if (defaultLocale !== undefined && locales !== undefined && !locales.includes(defaultLocale)) {
    throw new Error(
      `[typedintl] defaultLocale "${defaultLocale}" is not one of locales (${locales.join(", ")})`,
    );
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the combined config has the fields of both
  return combined as ExtendedConfig<TBase, TConfig>;
}
