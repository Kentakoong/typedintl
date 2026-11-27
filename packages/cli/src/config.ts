import * as zod from "zod/mini";
import type { CheckRuleId, RuleSeverity, SourceProvider } from "./types.js";

const RuleSeveritySchema = zod.enum(["off", "info", "warning", "error"]);
const SyntaxKindSchema = zod.enum(["icu", "simple", "i18next"]);

const CatalogsSchema = zod.union([
  zod.array(zod.string()),
  zod.record(zod.string(), zod.union([zod.string(), zod.array(zod.string())])),
]);

/** `zod/mini` schema for `typedintl.config.json` / `.typedintlrc.json`, with defaults. */
export const CliConfigSchema = zod.object({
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
  ignoreUnused: zod.prefault(zod.array(zod.string()), []),
  allowedStrings: zod.prefault(zod.array(zod.string()), []),
  ignoreComponents: zod.prefault(zod.array(zod.string()), ["Code", "Pre", "Icon", "Svg"]),
  duplicateSeverity: zod.prefault(RuleSeveritySchema, "warning"),
  duplicateMinLength: zod.prefault(zod.number(), 4),
  hardcodedSeverity: zod.prefault(RuleSeveritySchema, "warning"),
  failOnWarnings: zod.prefault(zod.boolean(), false),
  workers: zod.prefault(zod.union([zod.boolean(), zod.number()]), true),
  compileOut: zod.prefault(zod.string(), "src/i18n/icu.compiled.ts"),
  rules: zod.optional(zod.record(zod.string(), RuleSeveritySchema)),
});

/** Fully-resolved CLI config (every default applied). */
export type CliConfig = zod.infer<typeof CliConfigSchema>;
/** CLI config as written by users; every field is optional. */
export type CliConfigInput = zod.input<typeof CliConfigSchema>;

/** Parse and validate a CLI configuration object using `zod/mini`. */
export function parseCliConfig(input: unknown = {}): CliConfig {
  return CliConfigSchema.parse(input ?? {});
}

/** Safely validate a CLI configuration object without throwing. */
export function safeParseCliConfig(input: unknown = {}) {
  return CliConfigSchema.safeParse(input ?? {});
}

/** Resolve the effective severity for a rule after applying config overrides. */
export function getRuleSeverity(
  config: CliConfig,
  rule: CheckRuleId,
  defaultSeverity: RuleSeverity,
): RuleSeverity {
  const override = config.rules?.[rule];
  if (override !== undefined) return override;
  if (rule === "duplicate-value") return config.duplicateSeverity;
  if (rule === "hardcoded-text") return config.hardcodedSeverity;
  return defaultSeverity;
}

const DEFAULT_CONFIG_PATHS = ["typedintl.config.json", ".typedintlrc.json"] as const;

/**
 * Load and validate the CLI config: `configPath` when given, else the first of
 * `typedintl.config.json` / `.typedintlrc.json`, else the defaults.
 *
 * @param sources - Provider the config file is read from.
 * @param configPath - Explicit config path relative to the provider root.
 * @returns The validated config with defaults applied.
 * @throws When the file is not valid JSON or fails schema validation.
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
    const raw = await sources.readFile(configPath);
    const parsed: unknown = JSON.parse(raw);
    return parseCliConfig(parsed);
  }
  const found = await sources.listFiles(DEFAULT_CONFIG_PATHS);
  const first = found[0];
  if (first !== undefined && first.length > 0) {
    const raw = await sources.readFile(first);
    const parsed: unknown = JSON.parse(raw);
    return parseCliConfig(parsed);
  }
  return parseCliConfig({});
}
