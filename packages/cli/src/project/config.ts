import { readFile, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { CheckMessage, CheckResultOf } from "@typedintl/core/config";
import { mergeConfigs, missingRequiredLocales } from "@typedintl/core/internal";
import { isObj } from "@typedintl/shared";
import * as zod from "zod/mini";
import { compileCatalogPattern, type CompiledCatalogPattern } from "../catalog/patterns.js";
import {
  CHECK_RULE_IDS,
  type CheckRuleId,
  type CustomRuleId,
  type RuleSeverity,
  type SourceProvider,
} from "../types.js";
import { importProjectModule, resolveProjectFile } from "./project-path.js";
// oxlint-disable-next-line import/max-dependencies -- the core runtime the CLI shares sits on `/internal`
import { compileGlobs, matchesAnyGlob } from "./source-provider.js";

const RuleSeveritySchema = zod.enum(["off", "info", "warning", "error"]);
const SyntaxKindSchema = zod.enum(["icu", "simple", "i18next"]);

/** Where catalogs are looked for without a `catalogs` setting: TypeScript and JavaScript modules. */
export const DEFAULT_CATALOGS_GLOB = "locales/**/*.{ts,mts,js,mjs}";

const LOCALE_TOKEN = "{locale}";
const NAMESPACE_TOKEN = "{namespace}";

/**
 * A `catalogs` pattern string: `{locale}/{namespace}` or namespace first, `{namespace}/{locale}`.
 * Without `{locale}` it is a glob (the locale is then inferred from paths).
 */
const CatalogPatternSchema = zod.string().check(
  zod.refine((pattern) => !pattern.includes(NAMESPACE_TOKEN) || pattern.includes(LOCALE_TOKEN), {
    message: "a catalogs pattern with {namespace} needs {locale}",
  }),
);

/**
 * `{ pattern }`: one of several catalog layouts. Strict, so an unknown key is an error. A shared
 * package's catalogs are listed by its own config, and the app imports them like its own.
 */
const CatalogPatternEntrySchema = zod.strictObject({
  pattern: zod.string().check(
    zod.refine((pattern) => pattern.includes(LOCALE_TOKEN), {
      message: "a catalogs pattern needs {locale}",
    }),
  ),
});

const CatalogsSchema = zod.union([
  CatalogPatternSchema,
  zod.array(zod.string()),
  zod.array(CatalogPatternEntrySchema),
  zod.record(zod.string(), zod.union([zod.string(), zod.array(zod.string())])),
]);

const StringListSchema = zod.array(zod.string());

/** The options of the rules that take some, as the second item of `[severity, options]`. */
const RULE_OPTION_SHAPES = {
  untranslated: {
    allow: zod.optional(StringListSchema),
    ignore: zod.optional(StringListSchema),
    minWords: zod.optional(zod.number()),
  },
  "cjk-latin-spacing": {
    style: zod.optional(
      zod.union([
        zod.enum(["space", "words", "none"]),
        zod.record(zod.string(), zod.enum(["space", "words", "none"])),
      ]),
    ),
    locales: zod.optional(StringListSchema),
    allow: zod.optional(StringListSchema),
    latinArgs: zod.optional(StringListSchema),
    ignore: zod.optional(StringListSchema),
  },
  "hand-formatted-value": {
    locales: zod.optional(StringListSchema),
    pluralUnits: zod.optional(zod.boolean()),
    ignore: zod.optional(StringListSchema),
  },
  "key-case": {
    style: zod.optional(zod.enum(["camelCase", "PascalCase", "snake_case", "kebab-case"])),
    ignore: zod.optional(StringListSchema),
  },
  "namespace-size": { max: zod.optional(zod.number()) },
  "language-file-form": { wordsOnly: zod.optional(zod.boolean()) },
} as const satisfies Partial<Record<CheckRuleId, zod.core.$ZodLooseShape>>;

type RuleWithOptions = keyof typeof RULE_OPTION_SHAPES;

const hasOptions = (rule: string): rule is RuleWithOptions =>
  Object.hasOwn(RULE_OPTION_SHAPES, rule);

/** A custom rule's ID: `scope/name`. */
const isCustomRuleId = (rule: string): rule is CustomRuleId => rule.includes("/");

const RuleKeySchema = zod.union([
  zod.enum(CHECK_RULE_IDS),
  zod.templateLiteral([zod.string(), "/", zod.string()]),
]);

/**
 * Config `rules`: keyed by rule ID, so a typo (`"missing-keys"`) is an error. A rule with options
 * takes `[severity, options]`, checked against that rule's options; `overrides` take a severity
 * only. A custom rule's `scope/name` takes a severity; whether such a rule exists is checked when
 * the `customRules` module loads.
 */
const rulesSchema = (where: "rules" | "overrides") =>
  zod
    .partialRecord(
      RuleKeySchema,
      zod.union([
        RuleSeveritySchema,
        zod.tuple([RuleSeveritySchema, zod.record(zod.string(), zod.unknown())]),
      ]),
    )
    .check(
      zod.superRefine((rules, ctx) => {
        for (const [rule, setting] of Object.entries(rules)) {
          if (!Array.isArray(setting)) continue;
          const problem = tupleProblem(where, rule);
          if (problem !== undefined) {
            ctx.addIssue({ code: "custom", path: [rule], input: setting, message: problem });
            continue;
          }
          optionIssues(rule, setting[1], ctx);
        }
      }),
    );

/** Why `[severity, options]` is wrong for `rule` here, if it is. */
function tupleProblem(where: "rules" | "overrides", rule: string): string | undefined {
  if (where === "overrides") {
    return `overrides set a severity only: set the options of "${rule}" in rules`;
  }
  return hasOptions(rule) ? undefined : `"${rule}" takes no options: set a severity`;
}

/** The issues of a rule's options, as `[rule, 1, ...field]` paths. */
function optionIssues(
  rule: string,
  value: unknown,
  ctx: Parameters<Parameters<typeof zod.superRefine>[0]>[1],
): void {
  if (!hasOptions(rule)) return;
  const options = RULE_OPTION_SHAPES[rule];
  const parsed = zod.strictObject(options).safeParse(value);
  for (const issue of parsed.error?.issues ?? []) {
    ctx.addIssue({
      code: "custom",
      path: [rule, 1, ...issue.path],
      input: value,
      message:
        issue.code === "unrecognized_keys"
          ? `unknown option${issue.keys.length > 1 ? "s" : ""} ${issue.keys.map((key) => `"${key}"${suggestion(key, Object.keys(options))}`).join(", ")}; valid options: ${Object.keys(options).join(", ")}`
          : describeIssue(issue),
    });
  }
}

const RulesSchema = rulesSchema("rules");

const isFunction = (value: unknown): value is (...args: never[]) => unknown =>
  typeof value === "function";

/** One rule of a `customRules` module. */
export const CustomRuleSchema = zod.strictObject({
  id: zod.custom<CustomRuleId>(
    (id) =>
      typeof id === "string" && isCustomRuleId(id) && !id.startsWith("/") && !id.endsWith("/"),
    { message: 'expected a custom rule ID "scope/name"' },
  ),
  severity: zod.optional(zod.enum(["info", "warning", "error"])),
  locales: zod.optional(StringListSchema),
  allow: zod.optional(
    zod.array(
      zod.strictObject({
        keys: StringListSchema.check(zod.minLength(1, "list at least one key")),
        matches: zod.optional(StringListSchema),
        reason: zod
          .string()
          .check(
            zod.refine(
              (reason) => reason.trim().length > 0,
              "say why the entry allows its findings",
            ),
          ),
      }),
    ),
  ),
  check: zod.custom<(message: CheckMessage) => CheckResultOf>(isFunction, {
    message: "expected a function",
  }),
});

/** One `overrides` entry: rule severities for the findings in `files` (globs relative to the root). */
const OverrideSchema = zod.strictObject({
  files: zod.array(zod.string()),
  rules: rulesSchema("overrides"),
});

/**
 * Fields of the CLI config. JSON configs default to syntax `"icu"` and defaultLocale `"en"`; a
 * TypeScript/JavaScript config (`defineI18n`) defaults to `"simple"` and its first locale, like the
 * runtime (see `loadConfigModule`). The difference is deliberate.
 */
const configShape = {
  /** Editor schema reference; ignored. */
  $schema: zod.optional(zod.string()),
  defaultLocale: zod.prefault(zod.string(), "en"),
  locales: zod.optional(zod.array(zod.string())),
  requiredLocales: zod.optional(zod.array(zod.string())),
  catalogs: zod.prefault(CatalogsSchema, [DEFAULT_CATALOGS_GLOB]),
  include: zod.prefault(zod.array(zod.string()), ["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"]),
  exclude: zod.prefault(zod.array(zod.string()), [
    "**/node_modules/**",
    "**/dist/**",
    "**/.tsbuild/**",
    "**/*.d.ts",
  ]),
  syntax: zod.prefault(SyntaxKindSchema, "icu"),
  dynamicPrefixes: zod.prefault(zod.array(zod.string()), []),
  keyTypes: zod.prefault(zod.boolean(), true),
  tsconfig: zod.optional(zod.string()),
  ignoreUnused: zod.prefault(zod.array(zod.string()), []),
  allowedStrings: zod.prefault(zod.array(zod.string()), []),
  ignoreComponents: zod.prefault(zod.array(zod.string()), ["Code", "Pre", "Icon", "Svg"]),
  translationFunctions: zod.prefault(zod.array(zod.string()), []),
  translationHooks: zod.prefault(zod.array(zod.string()), []),
  duplicateMinLength: zod.prefault(zod.number(), 4),
  strict: zod.prefault(zod.boolean(), false),
  failOnWarnings: zod.prefault(zod.boolean(), false),
  workers: zod.prefault(zod.union([zod.boolean(), zod.number()]), true),
  rules: zod.optional(RulesSchema),
  overrides: zod.prefault(zod.array(OverrideSchema), []),
  /** The module of the project's custom rules, relative to the root once loaded from a file. */
  customRules: zod.optional(zod.string().check(zod.minLength(1))),
};

/** One error namespace, or a non-empty list read in order. */
const ErrorNamespaceSchema = zod.union([
  zod.string(),
  zod.array(zod.string()).check(zod.minLength(1, "must name at least one namespace")),
]);

const errorsShape = {
  registry: zod.optional(zod.string()),
  namespace: zod.prefault(ErrorNamespaceSchema, "errors"),
};

/** One registry of a config that checks several: its `registry` is required. */
const errorsEntryShape = {
  registry: zod.string(),
  namespace: zod.prefault(ErrorNamespaceSchema, "errors"),
};

/**
 * `zod/mini` schema for `typedintl.config.json` / `.typedintlrc.json`, with defaults. Unknown keys
 * are errors (a typo such as `ignoreUnsed` would otherwise be dropped silently).
 */
export const CliConfigSchema = zod.strictObject({
  ...configShape,
  errors: zod.optional(
    zod.union([zod.strictObject(errorsShape), zod.array(zod.strictObject(errorsEntryShape))]),
  ),
});

/**
 * Schema for the default export of a TypeScript/JavaScript config: the same fields, but keys the
 * CLI does not read are dropped, since `defineI18n` configs also carry runtime options (messages,
 * loaders, persistence) and TypeScript already checks their names.
 */
const ModuleConfigSchema = zod.object({
  ...configShape,
  errors: zod.optional(
    zod.union([zod.object(errorsShape), zod.array(zod.object(errorsEntryShape))]),
  ),
});

/** One error registry the CLI checks, with the namespaces its messages are read from, in order. */
export interface ErrorContractSettings {
  /** Registry file, relative to the project root. */
  readonly registry: string;
  /** Catalog namespaces of its messages, in lookup order (at least one). */
  readonly namespaces: readonly string[];
}

/** `namespace` (a name or a list) as a non-empty list. */
const namespaceList = (namespace: string | readonly string[] | undefined): readonly string[] => {
  const list = namespace === undefined ? [] : [namespace].flat();
  return list.length > 0 ? list : ["errors"];
};

/**
 * The error registries a config checks: `errors` as one `{ registry, namespace }` or a list of
 * them, each with its namespaces as a list. Entries without a `registry` are left out.
 *
 * @param errors - The config's `errors` setting.
 * @returns One entry per registry.
 */
export function errorContractSettings(
  errors: CliConfigInput["errors"] | CliConfig["errors"],
): readonly ErrorContractSettings[] {
  const entries = [errors ?? []].flat();
  return entries.flatMap(
    (entry: {
      registry?: string | undefined;
      namespace?: string | readonly string[] | undefined;
    }) =>
      entry.registry === undefined
        ? []
        : [{ registry: entry.registry, namespaces: namespaceList(entry.namespace) }],
  );
}

type ParsedCliConfig = zod.infer<typeof CliConfigSchema>;

/**
 * Fully-resolved CLI config (every default applied). A `catalogs` pattern string is expanded to
 * globs, so `catalogs` is always a glob list or a per-locale map here.
 */
export type CliConfig = Omit<ParsedCliConfig, "catalogs"> & {
  catalogs: string[] | Record<string, string | string[]>;
  /**
   * Compiled pattern forms of `catalogs` (a pattern string or `{ pattern }` entries): files are assigned a locale
   * and namespace by matching them, not by their folders. Absent for globs and per-locale maps.
   */
  catalogPatterns?: readonly CompiledCatalogPattern[] | undefined;
};
/** CLI config as written by users; every field is optional. */
export type CliConfigInput = zod.input<typeof CliConfigSchema>;

/**
 * Expand the pattern forms of `catalogs` (a `{locale}`/`{namespace}` pattern string, or a list of
 * `{ pattern }`) into globs, excluding `index` barrels in the namespace position, and keep
 * the compiled patterns so files are matched by them. A string without `{locale}` is one glob.
 */
function expandCatalogs(config: ParsedCliConfig): CliConfig {
  const { catalogs } = config;
  let inputs: readonly (string | { pattern: string })[];
  if (typeof catalogs === "string") {
    if (!catalogs.includes(LOCALE_TOKEN)) return { ...config, catalogs: [catalogs] };
    inputs = [catalogs];
  } else if (
    Array.isArray(catalogs) &&
    catalogs.length > 0 &&
    catalogs.every((entry) => typeof entry === "object")
  ) {
    inputs = catalogs;
  } else {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the remaining union members: globs or a per-locale map
    return { ...config, catalogs: catalogs as string[] | Record<string, string | string[]> };
  }
  const catalogPatterns = inputs.map((input) => compileCatalogPattern(input));
  const barrels = catalogPatterns.flatMap((pattern) =>
    pattern.barrels === undefined ? [] : [pattern.barrels],
  );
  return {
    ...config,
    catalogs: catalogPatterns.map((pattern) => pattern.glob),
    exclude: [...config.exclude, ...barrels],
    catalogPatterns,
  };
}

const isCompiledPattern = (value: unknown): value is CompiledCatalogPattern =>
  isObj(value) && value["regex"] instanceof RegExp && typeof value["glob"] === "string";

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/**
 * Parse and validate a CLI configuration object using `zod/mini`. An already parsed config parses
 * again to itself: its compiled `catalogPatterns` are kept with the globs they expanded to.
 */
export function parseCliConfig(input: unknown = {}): CliConfig {
  if (isObj(input) && Array.isArray(input["catalogPatterns"])) {
    const { catalogPatterns, ...rest } = input;
    const parsed = CliConfigSchema.parse(rest);
    const catalogs = isStringList(parsed.catalogs) ? parsed.catalogs : [];
    return {
      ...parsed,
      catalogs,
      catalogPatterns: catalogPatterns.filter((entry) => isCompiledPattern(entry)),
    };
  }
  return expandCatalogs(CliConfigSchema.parse(input ?? {}));
}

/**
 * Problems with custom rule IDs the schema cannot see: a `rules` (or `overrides`) entry for a
 * `scope/name` no custom rule declares. Without `declared`, only a config with no `customRules`
 * module is read (the module's rules are known once it loads). Each is `<field path>: <problem>`.
 */
export function customRuleIdProblems(
  config: Pick<ParsedCliConfig, "rules" | "overrides" | "customRules">,
  declared?: ReadonlySet<string>,
): string[] {
  if (declared === undefined && config.customRules !== undefined) return [];
  const known = declared ?? new Set<string>();
  const module = config.customRules ?? "the customRules module";
  let where = "no customRules module is set";
  if (declared !== undefined) {
    where =
      known.size === 0
        ? `${module} declares no rules`
        : `not in ${module}; declared: ${[...known].join(", ")}`;
  }
  const problems: string[] = [];
  const unknownIn = (rules: Record<string, unknown> | undefined, at: string): void => {
    for (const key of Object.keys(rules ?? {})) {
      if (isCustomRuleId(key) && !known.has(key)) {
        problems.push(
          `${at}: unknown custom rule "${key}"${suggestion(key, [...known])}: ${where}`,
        );
      }
    }
  };
  unknownIn(config.rules, "rules");
  for (const [index, override] of config.overrides.entries()) {
    unknownIn(override.rules, `overrides.${index}.rules`);
  }
  return problems;
}

/** `config`, or an error listing its {@link customRuleIdProblems}. */
function checkCustomRuleIds<TConfig extends ParsedCliConfig>(
  config: TConfig,
  file?: string,
): TConfig {
  const problems = customRuleIdProblems(config);
  if (problems.length === 0) return config;
  const lead = file === undefined ? "Invalid config" : `Invalid config ${file}`;
  throw new Error(problems.map((problem) => `${lead}: ${problem}`).join("\n"));
}

type SafeParseResult =
  | { readonly success: true; readonly data: CliConfig; readonly error?: undefined }
  | { readonly success: false; readonly data?: undefined; readonly error: zod.core.$ZodError };

/** Safely validate a CLI configuration object without throwing. */
export function safeParseCliConfig(input: unknown = {}): SafeParseResult {
  return toSafeResult(CliConfigSchema.safeParse(input ?? {}));
}

function toSafeResult(
  result:
    | ReturnType<typeof CliConfigSchema.safeParse>
    | ReturnType<typeof ModuleConfigSchema.safeParse>,
): SafeParseResult {
  return result.success
    ? { success: true, data: expandCatalogs(result.data) }
    : { success: false, error: result.error };
}

/** Rules the `strict` preset turns into errors. */
export const STRICT_RULES: ReadonlySet<string> = new Set<CheckRuleId>([
  "dynamic-key",
  "key-types-unread",
  "hardcoded-text",
  "hardcoded-zod-message",
  "translator-escape",
]);

const overrideMatchers = new WeakMap<object, readonly RegExp[]>();

/** Whether `file` (relative to the root) matches an `overrides` entry's `files`. */
function overrideMatches(override: CliConfig["overrides"][number], file: string): boolean {
  let matchers = overrideMatchers.get(override);
  if (matchers === undefined) {
    matchers = compileGlobs(override.files);
    overrideMatchers.set(override, matchers);
  }
  return matchesAnyGlob(file, matchers);
}

/**
 * Resolve the effective severity for a rule: the last `overrides` entry whose `files` match
 * `file` and that sets the rule, else a `rules` entry, else `error` under `strict` for
 * {@link STRICT_RULES}, else the rule's default.
 *
 * @param config - Resolved config.
 * @param rule - Rule ID.
 * @param defaultSeverity - The rule's own severity.
 * @param file - The finding's file, relative to the root; without it `overrides` are not read.
 * @returns The severity to report the finding with.
 */
export function getRuleSeverity(
  config: CliConfig,
  rule: CheckRuleId | CustomRuleId,
  defaultSeverity: RuleSeverity,
  file?: string,
): RuleSeverity {
  if (file !== undefined) {
    for (const override of config.overrides.toReversed()) {
      const severity = severityOf(override.rules[rule]);
      if (severity !== undefined && overrideMatches(override, file)) return severity;
    }
  }
  const configured = severityOf(config.rules?.[rule]);
  if (configured !== undefined) return configured;
  if (config.strict && STRICT_RULES.has(rule)) return "error";
  return defaultSeverity;
}

/** The severity of a `rules` entry: itself, or the first item of `[severity, options]`. */
const severityOf = (setting: RuleSeverity | readonly [RuleSeverity, unknown] | undefined) =>
  typeof setting === "object" ? setting[0] : setting;

/** Options of each rule that takes some (see `CheckRuleOptions` in `@typedintl/core/config`). */
export type RuleOptionsOf<TRule extends RuleWithOptions> = zod.infer<
  zod.ZodMiniObject<(typeof RULE_OPTION_SHAPES)[TRule]>
>;

/**
 * The options a `rules` entry gives a rule (`[severity, options]`), else `{}`. Only `rules` gives
 * options; an `overrides` entry sets the severity.
 */
export function getRuleOptions<TRule extends RuleWithOptions>(
  config: CliConfig,
  rule: TRule,
): RuleOptionsOf<TRule> {
  const setting = config.rules?.[rule];
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the schema gave this rule's entry these options
  return (typeof setting === "object" ? setting[1] : {}) as RuleOptionsOf<TRule>;
}

/**
 * Whether `rule` is off for every file: in `rules` (or by default) and in each `overrides` entry
 * that names it. A check may then skip its work.
 */
export function isRuleOff(
  config: CliConfig,
  rule: CheckRuleId | CustomRuleId,
  defaultSeverity: RuleSeverity,
): boolean {
  return (
    getRuleSeverity(config, rule, defaultSeverity) === "off" &&
    config.overrides.every((override) => (severityOf(override.rules[rule]) ?? "off") === "off")
  );
}

/** Config files `loadCliConfig` looks for, in priority order (relative to the project root). */
export const DEFAULT_CONFIG_PATHS = [
  "typedintl.config.ts",
  "typedintl.config.mts",
  "typedintl.config.json",
  ".typedintlrc.json",
] as const;
const MODULE_CONFIG_RE = /\.(?:[cm]?ts|[cm]?js)$/u;
const TS_CONFIG_RE = /\.[cm]?ts$/u;

type ConfigIssue = zod.core.$ZodIssue;

const CONFIG_KEYS: readonly string[] = [...Object.keys(configShape), "errors"];

/** Edit distance, for "did you mean" hints on misspelt keys. */
function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 0; row < left.length; row++) {
    const current = [row + 1];
    for (let col = 0; col < right.length; col++) {
      current.push(
        Math.min(
          (previous[col + 1] ?? 0) + 1,
          (current[col] ?? 0) + 1,
          (previous[col] ?? 0) + (left[row] === right[col] ? 0 : 1),
        ),
      );
    }
    previous = current;
  }
  return previous[right.length] ?? 0;
}

function suggestion(name: string, candidates: readonly string[]): string {
  let best: string | undefined;
  let bestDistance = 3;
  for (const candidate of candidates) {
    const distance = editDistance(name.toLowerCase(), candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best === undefined ? "" : ` (did you mean "${best}"?)`;
}

/** The keys an object at `path` of the config may have. */
function keysAt(at: readonly PropertyKey[]): readonly string[] {
  if (at.length === 0) return CONFIG_KEYS;
  return Object.keys(at[0] === "overrides" ? OverrideSchema.shape : errorsShape);
}

/** Top-level keys an earlier release accepted, with what to do instead. */
const REMOVED_KEYS: Readonly<Record<string, string>> = {
  compileOut:
    '"compileOut" was removed in 0.6.0 with "typedintl compile": delete it. The runtime ICU parser formats as fast, and the Vite and Next.js plugins precompile catalogs at build time',
};

function describeUnknownKeys(keys: readonly string[], at: readonly PropertyKey[]): string {
  if (at.at(-1) === "rules") {
    const plural = keys.length > 1 ? "s" : "";
    const described = keys.map((key) => `"${key}"${suggestion(key, CHECK_RULE_IDS)}`).join(", ");
    return `unknown rule${plural} ${described}; valid rules: ${CHECK_RULE_IDS.join(", ")}`;
  }
  const removed = at.length === 0 ? keys.filter((key) => Object.hasOwn(REMOVED_KEYS, key)) : [];
  const unknown = keys.filter((key) => !removed.includes(key));
  const parts = removed.map((key) => REMOVED_KEYS[key] ?? key);
  if (unknown.length > 0) {
    const plural = unknown.length > 1 ? "s" : "";
    const candidates = keysAt(at);
    const described = unknown.map((key) => `"${key}"${suggestion(key, candidates)}`).join(", ");
    parts.push(`unknown key${plural} ${described}; valid keys: ${candidates.join(", ")}`);
  }
  return parts.join("; ");
}

/** `zod/mini` ships without locale messages ("Invalid input"), so describe the common issues here. */
export function describeIssue(issue: ConfigIssue): string {
  if (issue.code === "unrecognized_keys") return describeUnknownKeys(issue.keys, issue.path);
  if (issue.code === "invalid_value") {
    return `expected one of ${issue.values.map((value) => JSON.stringify(value)).join(" | ")}`;
  }
  if (issue.code === "invalid_type") return `expected ${issue.expected}`;
  if (issue.code === "invalid_union") {
    const expected = issue.errors
      .flat()
      .flatMap((inner) => (inner.code === "invalid_type" ? [inner.expected] : []));
    if (expected.length > 0) return `expected ${expected.join(" or ")}`;
  }
  return issue.message;
}

/** A `rules` key that is no rule ID, as the unknown key of `rules` (zod reports the key itself). */
function unknownRuleIssue(issue: ConfigIssue): ConfigIssue {
  const key = issue.path.at(-1);
  if (issue.code !== "invalid_key" || issue.path.at(-2) !== "rules" || typeof key !== "string") {
    return issue;
  }
  return {
    code: "unrecognized_keys",
    keys: [key],
    path: issue.path.slice(0, -1),
    input: {},
    message: issue.message,
  };
}

/** Validate a parsed config, with errors naming the file and each invalid field. */
function validateConfig(file: string, parsed: unknown, isModule = false): CliConfig {
  const result = isModule
    ? toSafeResult(ModuleConfigSchema.safeParse(parsed ?? {}))
    : safeParseCliConfig(parsed);
  if (result.success) return checkLocaleFloor(file, checkCustomRuleIds(result.data, file));
  const lines = result.error.issues.map((raw) => {
    const issue = unknownRuleIssue(raw);
    const fieldPath = issue.path.map(String).join(".");
    return `Invalid config ${file}: ${fieldPath.length > 0 ? fieldPath : "(root)"}: ${describeIssue(issue)}`;
  });
  throw new Error(lines.join("\n"));
}

/** A config whose `locales` drop one of its `requiredLocales` (a workspace's floor) is invalid. */
function checkLocaleFloor(file: string, config: CliConfig): CliConfig {
  if (config.locales === undefined) return config;
  const missing = missingRequiredLocales(config);
  if (missing.length > 0) {
    throw new Error(
      `Invalid config ${file}: locales omits ${missing.map((locale) => `"${locale}"`).join(", ")}, which requiredLocales lists (${(config.requiredLocales ?? []).join(", ")}). ` +
        "Add " +
        (missing.length > 1 ? "them" : "it") +
        " to locales, or leave locales out to take the base's.",
    );
  }
  return config;
}

/** Parse one JSON config file's text. */
function parseConfigText(file: string, raw: string): unknown {
  try {
    return JSON.parse(raw.startsWith("\uFEFF") ? raw.slice(1) : raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid config ${file}: ${reason}`, { cause: error });
  }
}

const errorCode = (error: unknown): unknown =>
  typeof error === "object" && error !== null && "code" in error ? error.code : undefined;

/** The `[typedintl] ` that opens an error of typedintl's own (`extendConfig`): the CLI adds its own. */
const OWN_PREFIX_RE = /^\[typedintl\] /u;

/** Explain a failed `import()` of a config module. */
function importError(file: string, error: unknown): Error {
  const code = errorCode(error);
  const reason = (error instanceof Error ? error.message : String(error)).replace(
    OWN_PREFIX_RE,
    "",
  );
  if (TS_CONFIG_RE.test(file) && code === "ERR_UNKNOWN_FILE_EXTENSION") {
    return new Error(
      `Cannot load ${file}: Node.js ${process.version} cannot import TypeScript. Use Node.js >= 22.18 ` +
        "(type stripping is on by default), run with --experimental-strip-types, or switch to " +
        "typedintl.config.json.",
      { cause: error },
    );
  }
  if (code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX") {
    return new Error(
      `Invalid config ${file}: use erasable TypeScript only (no enums, namespaces or parameter properties): ${reason}`,
      { cause: error },
    );
  }
  return new Error(`Invalid config ${file}: ${reason}`, { cause: error });
}

/** Import a config module (TypeScript through Node's built-in type stripping): its default export. */
async function readConfigModule(sources: SourceProvider, file: string): Promise<unknown> {
  if (sources.root === undefined) {
    throw new Error(
      `Invalid config ${file}: TypeScript and JavaScript configs need a disk source.`,
    );
  }
  const resolved = await resolveProjectFile(sources, file, "Config");
  try {
    const module = await importProjectModule(resolved, file);
    return typeof module === "object" && module !== null && "default" in module
      ? module.default
      : module;
  } catch (error) {
    throw importError(file, error);
  }
}

/**
 * Validate the default export of a config module, as {@link loadCliConfig} does: its first locale
 * is the default unless `defaultLocale` is set, and its syntax is `"simple"` unless `syntax` is.
 *
 * @param file - The config file, for error messages.
 * @param exported - The module's default export.
 * @returns The validated config.
 * @throws When it fails schema validation.
 */
export function configFromModuleExport(file: string, exported: unknown): CliConfig {
  if (typeof exported !== "object" || exported === null)
    return validateConfig(file, exported, true);
  const locales = "locales" in exported ? exported.locales : undefined;
  const first: unknown = Array.isArray(locales) ? locales[0] : undefined;
  const withDefault =
    "defaultLocale" in exported || first === undefined
      ? exported
      : { ...exported, defaultLocale: first };
  return validateConfig(
    file,
    "syntax" in exported ? withDefault : { ...withDefault, syntax: "simple" },
    true,
  );
}

/** Longest `extends` chain: a deeper one is a mistake (or a cycle through two spellings of a path). */
const MAX_EXTENDS_DEPTH = 8;

/** A config file's raw content: the parsed JSON, or the default export of the module. */
async function readRawConfig(
  sources: SourceProvider,
  file: string,
  isBase = false,
): Promise<unknown> {
  if (MODULE_CONFIG_RE.test(file))
    return rulesFromRoot(await readConfigModule(sources, file), file);
  // A base may sit above the project (a workspace root's), or be a symlink: the root check decides.
  const text =
    isBase && sources.root !== undefined
      ? await readFile(await resolveProjectFile(sources, file, "Config"), "utf8").catch(
          (error: unknown) => {
            throw new Error(
              `Invalid config ${file}: ${error instanceof Error ? error.message : String(error)}`,
              { cause: error },
            );
          },
        )
      : await sources.readFile(file);
  return rulesFromRoot(parseConfigText(file, text), file);
}

/** `customRules` is written relative to the config file: make it relative to the root. */
function rulesFromRoot(raw: unknown, file: string): unknown {
  const rules = isObj(raw) ? raw["customRules"] : undefined;
  if (!isObj(raw) || typeof rules !== "string" || path.isAbsolute(rules)) return raw;
  const dir = path.posix.dirname(file.replaceAll("\\", "/"));
  return dir === "." ? raw : { ...raw, customRules: path.posix.join(dir, rules) };
}

const isRelativeSpecifier = (specifier: string): boolean =>
  specifier.startsWith("./") || specifier.startsWith("../");

/** Where the config `file` finds its base `specifier`: a path relative to it, or a package's file. */
function extendsTarget(sources: SourceProvider, file: string, specifier: string): string {
  if (isRelativeSpecifier(specifier)) {
    return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
  }
  if (sources.root === undefined) {
    throw new Error(
      `Invalid config ${file}: extends "${specifier}": a package specifier needs a disk source; use a relative path.`,
    );
  }
  try {
    const found = createRequire(path.resolve(sources.root, file)).resolve(specifier);
    return path.relative(sources.root, found).split(path.sep).join("/");
  } catch (error) {
    throw new Error(
      `Invalid config ${file}: extends "${specifier}": it is neither a path (./ or ../) nor a package this project can resolve.`,
      { cause: error },
    );
  }
}

/** The `extends` of a raw config, as a list of specifiers. */
function extendsOf(file: string, raw: unknown): readonly string[] {
  const value = isObj(raw) ? raw["extends"] : undefined;
  if (value === undefined) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) return value;
  throw new Error(`Invalid config ${file}: extends: expected a path or a list of paths`);
}

/** A config merged over its bases, and every file that was read. */
interface ResolvedConfig {
  readonly raw: unknown;
  readonly files: readonly string[];
}

/** A raw config with the configs it extends merged under it, and every file that was read. */
async function resolveExtends(
  sources: SourceProvider,
  file: string,
  raw: unknown,
  trail: {
    readonly chain: readonly string[];
    readonly touched: string[];
    /** The package specifier this file was reached through, if any. */
    readonly fromPackage?: string | undefined;
  },
): Promise<ResolvedConfig> {
  const { chain, touched, fromPackage } = trail;
  const specifiers = extendsOf(file, raw);
  if (specifiers.length === 0) {
    return { raw: isObj(raw) && "extends" in raw ? mergeConfigs({}, raw) : raw, files: [file] };
  }
  if (chain.length >= MAX_EXTENDS_DEPTH) {
    throw new Error(`Invalid config ${file}: extends: more than ${MAX_EXTENDS_DEPTH} levels deep`);
  }
  let merged: Record<string, unknown> = {};
  const files: string[] = [];
  for (const specifier of specifiers) {
    const target = extendsTarget(sources, file, specifier);
    if (chain.includes(target) || target === file) {
      throw new Error(
        `Invalid config ${file}: extends cycle ${[...chain, file, target].join(" -> ")}: "${specifier}" is already being extended`,
      );
    }
    touched.push(target);
    // oxlint-disable-next-line eslint/no-await-in-loop -- later bases win, so they merge in order
    const fromPackageNow = await packageOfBase(
      sources,
      { file, chain, fromPackage },
      specifier,
      target,
    );
    const base = refusePackageModules(
      chain[0] ?? file,
      target,
      // oxlint-disable-next-line eslint/no-await-in-loop -- as above
      await readRawConfig(sources, target, true),
      fromPackageNow,
    );
    // oxlint-disable-next-line eslint/no-await-in-loop -- as above
    const resolved = await resolveExtends(sources, target, base, {
      chain: [...chain, file],
      touched,
      fromPackage: fromPackageNow,
    });
    merged = mergeConfigs(merged, isObj(resolved.raw) ? resolved.raw : {});
    files.push(...resolved.files);
  }
  return { raw: mergeConfigs(merged, isObj(raw) ? raw : {}), files: [file, ...files] };
}

/**
 * The package specifier a base is reached through (the one its parent was reached through, else
 * its own when it names a package), or `undefined` for the project's own file. A module config is
 * imported to be read, so one reached through a package is refused before it is read: only a
 * module the loaded config names in its own `extends` may come from a package.
 */
async function packageOfBase(
  sources: SourceProvider,
  parent: {
    readonly file: string;
    readonly chain: readonly string[];
    readonly fromPackage: string | undefined;
  },
  specifier: string,
  target: string,
): Promise<string | undefined> {
  const { file, chain, fromPackage } = parent;
  const from =
    fromPackage ?? ((await isPackageBase(sources, specifier, target)) ? specifier : undefined);
  if (from !== undefined && chain.length > 0 && MODULE_CONFIG_RE.test(target)) {
    throw new Error(
      `Invalid config ${file}: extends "${specifier}": a base from a package ("${from}") cannot extend a TypeScript or JavaScript config, which typedintl would import. ` +
        `Name it in the extends of your own config (${chain[0] ?? file}) instead.`,
    );
  }
  return from;
}

const inNodeModules = (relative: string, separator: string): boolean =>
  relative.split(separator).includes("node_modules");

/**
 * Whether a base comes from a package: named by a package specifier, or by a path into
 * `node_modules`, also through a symlink (a path whose real location is in `node_modules`, below
 * the project's real root). Its files are not the project's own, so they may not name code to import.
 */
async function isPackageBase(
  sources: SourceProvider,
  specifier: string,
  target: string,
): Promise<boolean> {
  if (!isRelativeSpecifier(specifier) || inNodeModules(target, "/")) return true;
  if (sources.root === undefined) return false;
  const [realRoot, real] = await Promise.all([
    realpath(sources.root).catch(() => undefined),
    realpath(path.resolve(sources.root, target)).catch(() => undefined),
  ]);
  // A file that cannot be resolved is not read either: reading it reports the error.
  return (
    realRoot !== undefined &&
    real !== undefined &&
    inNodeModules(path.relative(realRoot, real), path.sep)
  );
}

/**
 * The fields of a raw config that name a module the CLI imports: `customRules`, which `check` runs,
 * and each `errors` registry, which `check` and `gen` import when it is a script.
 */
function moduleFields(raw: unknown): readonly string[] {
  if (!isObj(raw)) return [];
  const fields = raw["customRules"] === undefined ? [] : ["customRules"];
  const errors = raw["errors"];
  if (Array.isArray(errors)) {
    for (const [index, entry] of errors.entries()) {
      if (isObj(entry) && entry["registry"] !== undefined) fields.push(`errors[${index}].registry`);
    }
  } else if (isObj(errors) && errors["registry"] !== undefined) {
    fields.push("errors.registry");
  }
  return fields;
}

/**
 * A base's raw config, unless it comes from a package and names a module: extending a package's
 * config must never make typedintl import code the package chose.
 */
function refusePackageModules(
  config: string,
  file: string,
  raw: unknown,
  fromPackage: string | undefined,
): unknown {
  const fields = fromPackage === undefined ? [] : moduleFields(raw);
  if (fields.length === 0) return raw;
  const them = fields.length > 1 ? "them" : "it";
  throw new Error(
    `Invalid config ${file}: ${fields.join(", ")}: a base from a package ("${fromPackage}") cannot name a module for typedintl to import. ` +
      `Set ${them} in your own config (${config}) instead.`,
  );
}

/** A loaded config and the files it came from: itself first, then what it extends. */
export interface LoadedCliConfig {
  readonly config: CliConfig;
  /** Config files read, relative to the project root (they may sit above it). */
  readonly files: readonly string[];
}

/** The config files a failed load had reached, by the error it threw. */
const attempts = new WeakMap<object, readonly string[]>();

/**
 * The config files a failed {@link loadCliConfigFiles} had reached (the config and the bases it
 * got to read), relative to the project root: what a dev server must watch so that fixing one of
 * them recovers.
 *
 * @param error - What the load threw.
 * @returns The files, none for an error that did not come from a config load.
 */
export const attemptedConfigFiles = (error: unknown): readonly string[] =>
  (typeof error === "object" && error !== null ? attempts.get(error) : undefined) ?? [];

async function loadConfigFile(sources: SourceProvider, file: string): Promise<LoadedCliConfig> {
  const touched = [file];
  try {
    const raw = await readRawConfig(sources, file);
    const { raw: resolved, files } = await resolveExtends(sources, file, raw, {
      chain: [],
      touched,
    });
    return {
      config: MODULE_CONFIG_RE.test(file)
        ? configFromModuleExport(file, resolved)
        : validateConfig(file, resolved),
      files,
    };
  } catch (error) {
    if (typeof error === "object" && error !== null) attempts.set(error, touched);
    throw error;
  }
}

/**
 * Load and validate the CLI config: `configPath` when given, else the first of
 * `typedintl.config.ts`, `typedintl.config.mts`, `typedintl.config.json`, `.typedintlrc.json`,
 * else the defaults. TypeScript configs are imported with Node's type stripping (Node.js >= 22.18)
 * and may use `defineConfig` from `@typedintl/core/config`. A config with `extends` is merged over
 * the configs it names (see `TypedintlConfig.extends`).
 *
 * @param sources - Provider the config file is read from (TypeScript configs need a disk provider).
 * @param configPath - Explicit config path relative to the provider root.
 * @returns The validated config with defaults applied.
 * @throws When the file is not valid JSON, cannot be imported, or fails schema validation; the
 * message has one `Invalid config <file>: <field>: <problem>` line per issue.
 * @example
 * ```ts
 * const config = await loadCliConfig(createDiskSourceProvider("./apps/web"));
 * const result = await checkProject(createDiskSourceProvider("./apps/web"), config);
 * ```
 */
export async function loadCliConfig(
  sources: SourceProvider,
  configPath?: string,
): Promise<CliConfig> {
  return (await loadCliConfigFiles(sources, configPath)).config;
}

/**
 * {@link loadCliConfig} with the config files it read: the config, then every config it extends.
 * What a cache key or a build tool's inputs need (`typedintl check --print-inputs`).
 *
 * @param sources - Provider the config file is read from.
 * @param configPath - Explicit config path relative to the provider root.
 * @returns The config and its files; no files when there is no config file.
 */
export async function loadCliConfigFiles(
  sources: SourceProvider,
  configPath?: string,
): Promise<LoadedCliConfig> {
  if (configPath !== undefined && configPath.length > 0) {
    return loadConfigFile(sources, configPath);
  }
  const first = await findConfigFile(sources);
  return first === undefined
    ? { config: parseCliConfig({}), files: [] }
    : loadConfigFile(sources, first);
}

/**
 * The config file {@link loadCliConfig} reads when no path is given: the first of
 * {@link DEFAULT_CONFIG_PATHS} that exists, in that order.
 *
 * @param sources - Source provider of the project.
 * @returns The config file, or `undefined` when there is none.
 */
export async function findConfigFile(sources: SourceProvider): Promise<string | undefined> {
  const found = await sources.listFiles(DEFAULT_CONFIG_PATHS);
  return DEFAULT_CONFIG_PATHS.find((candidate) => found.includes(candidate));
}

/**
 * How to convert a project's JSON catalogs: with a `{namespace}` catalogs pattern, the namespace
 * migration (which also points the config and the code at the new modules); else `migrate --from
 * json`, which writes a namespace module per file (per top-level key for a whole-locale file).
 *
 * @param config - The project's config.
 * @param files - Its JSON catalogs.
 * @returns The sentence to show.
 */
export function jsonCatalogHint(config: CliConfig, files: readonly string[]): string {
  if (config.catalogPatterns?.some((entry) => entry.pattern.includes("{namespace}")) === true) {
    return "Convert them to TypeScript namespace modules with `typedintl migrate --to namespaces`";
  }
  const dirs = files.map((file) => file.split("/").slice(0, -1));
  const [first = []] = dirs;
  let depth = 0;
  while (depth < first.length && dirs.every((dir) => dir[depth] === first[depth])) depth++;
  const input = first.slice(0, depth).join("/") || ".";
  return `Convert them to TypeScript namespace modules with \`typedintl migrate --from json --in ${input} --in-place\` (--from i18next or next-intl for those formats), then set "catalogs" to the pattern it prints`;
}
