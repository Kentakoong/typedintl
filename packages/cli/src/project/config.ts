import { isAbsolute, posix } from "node:path";
import type { CheckMessage, CheckResultOf } from "@typedintl/core/config";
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
import { compileGlobs, matchesAnyGlob } from "./source-provider.js";

const RuleSeveritySchema = zod.enum(["off", "info", "warning", "error"]);
const SyntaxKindSchema = zod.enum(["icu", "simple", "i18next"]);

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
    keys: zod.optional(StringListSchema),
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
  },
  "key-case": {
    style: zod.optional(zod.enum(["camelCase", "PascalCase", "snake_case", "kebab-case"])),
    ignore: zod.optional(StringListSchema),
  },
  "namespace-size": { max: zod.optional(zod.number()) },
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
  catalogs: zod.prefault(CatalogsSchema, ["locales/**/*.{json,ts,mts,js,mjs}"]),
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
  compileOut: zod.prefault(zod.string(), "src/i18n/icu.compiled.ts"),
  rules: zod.optional(RulesSchema),
  overrides: zod.prefault(zod.array(OverrideSchema), []),
  /** The module of the project's custom rules, relative to the root once loaded from a file. */
  customRules: zod.optional(zod.string().check(zod.minLength(1))),
};

const errorsShape = {
  registry: zod.optional(zod.string()),
  namespace: zod.prefault(zod.string(), "errors"),
};

/**
 * `zod/mini` schema for `typedintl.config.json` / `.typedintlrc.json`, with defaults. Unknown keys
 * are errors (a typo such as `ignoreUnsed` would otherwise be dropped silently).
 */
export const CliConfigSchema = zod.strictObject({
  ...configShape,
  errors: zod.optional(zod.strictObject(errorsShape)),
});

/**
 * Schema for the default export of a TypeScript/JavaScript config: the same fields, but keys the
 * CLI does not read are dropped, since `defineI18n` configs also carry runtime options (messages,
 * loaders, persistence) and TypeScript already checks their names.
 */
const ModuleConfigSchema = zod.object({
  ...configShape,
  errors: zod.optional(zod.object(errorsShape)),
});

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
  const unknownIn = (rules: Record<string, unknown> | undefined, path: string): void => {
    for (const key of Object.keys(rules ?? {})) {
      if (isCustomRuleId(key) && !known.has(key)) {
        problems.push(
          `${path}: unknown custom rule "${key}"${suggestion(key, [...known])}: ${where}`,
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
function keysAt(path: readonly PropertyKey[]): readonly string[] {
  if (path.length === 0) return CONFIG_KEYS;
  return Object.keys(path[0] === "overrides" ? OverrideSchema.shape : errorsShape);
}

function describeUnknownKeys(keys: readonly string[], path: readonly PropertyKey[]): string {
  const plural = keys.length > 1 ? "s" : "";
  if (path.at(-1) === "rules") {
    const described = keys.map((key) => `"${key}"${suggestion(key, CHECK_RULE_IDS)}`).join(", ");
    return `unknown rule${plural} ${described}; valid rules: ${CHECK_RULE_IDS.join(", ")}`;
  }
  const candidates = keysAt(path);
  const described = keys.map((key) => `"${key}"${suggestion(key, candidates)}`).join(", ");
  return `unknown key${plural} ${described}; valid keys: ${candidates.join(", ")}`;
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
  if (result.success) return checkCustomRuleIds(result.data, file);
  const lines = result.error.issues.map((raw) => {
    const issue = unknownRuleIssue(raw);
    const fieldPath = issue.path.map(String).join(".");
    return `Invalid config ${file}: ${fieldPath.length > 0 ? fieldPath : "(root)"}: ${describeIssue(issue)}`;
  });
  throw new Error(lines.join("\n"));
}

/** Parse and validate one JSON config file. */
function parseConfigFile(file: string, raw: string): CliConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.startsWith("\uFEFF") ? raw.slice(1) : raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid config ${file}: ${reason}`, { cause: error });
  }
  return validateConfig(file, parsed);
}

const errorCode = (error: unknown): unknown =>
  typeof error === "object" && error !== null && "code" in error ? error.code : undefined;

/** Explain a failed `import()` of a config module. */
function importError(file: string, error: unknown): Error {
  const code = errorCode(error);
  const reason = error instanceof Error ? error.message : String(error);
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

/**
 * Import a `typedintl.config.ts` / `.mts` / `.js` module (TypeScript through Node's built-in type
 * stripping) and validate its default export. As in `defineI18n`, its first locale is the default
 * unless `defaultLocale` is set, and its syntax is `"simple"` unless `syntax` is set.
 */
async function loadConfigModule(sources: SourceProvider, file: string): Promise<CliConfig> {
  if (sources.root === undefined) {
    throw new Error(
      `Invalid config ${file}: TypeScript and JavaScript configs need a disk source.`,
    );
  }
  const resolved = await resolveProjectFile(sources, file, "Config");
  let exported: unknown;
  try {
    const module = await importProjectModule(resolved, file);
    exported =
      typeof module === "object" && module !== null && "default" in module
        ? module.default
        : module;
  } catch (error) {
    throw importError(file, error);
  }
  return configFromModuleExport(file, exported);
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

async function loadConfigFile(sources: SourceProvider, file: string): Promise<CliConfig> {
  const config = MODULE_CONFIG_RE.test(file)
    ? await loadConfigModule(sources, file)
    : parseConfigFile(file, await sources.readFile(file));
  return withRulesFromRoot(config, file);
}

/** `customRules` is written relative to the config file: make it relative to the root. */
function withRulesFromRoot(config: CliConfig, file: string): CliConfig {
  const rules = config.customRules;
  if (rules === undefined || isAbsolute(rules)) return config;
  const dir = posix.dirname(file.replaceAll("\\", "/"));
  return dir === "." ? config : { ...config, customRules: posix.join(dir, rules) };
}

/**
 * Load and validate the CLI config: `configPath` when given, else the first of
 * `typedintl.config.ts`, `typedintl.config.mts`, `typedintl.config.json`, `.typedintlrc.json`,
 * else the defaults. TypeScript configs are imported with Node's type stripping (Node.js >= 22.18)
 * and may use `defineConfig` from `@typedintl/core/config`.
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
  if (configPath !== undefined && configPath.length > 0) {
    return loadConfigFile(sources, configPath);
  }
  const first = await findConfigFile(sources);
  return first === undefined ? parseCliConfig({}) : loadConfigFile(sources, first);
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
