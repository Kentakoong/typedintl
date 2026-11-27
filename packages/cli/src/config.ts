import * as z from "zod/mini";
import type { CheckRuleId, RuleSeverity, SourceProvider } from "./types.js";

const RuleSeveritySchema = z.enum(["off", "info", "warning", "error"]);
const SyntaxKindSchema = z.enum(["icu", "simple", "i18next"]);

const CatalogsSchema = z.union([
  z.array(z.string()),
  z.record(z.string(), z.union([z.string(), z.array(z.string())])),
]);

export const CliConfigSchema = z.object({
  defaultLocale: z.prefault(z.string(), "en"),
  locales: z.optional(z.array(z.string())),
  catalogs: z.prefault(CatalogsSchema, ["locales/**/*.{json,ts,mts,js,mjs}"]),
  include: z.prefault(z.array(z.string()), ["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"]),
  exclude: z.prefault(z.array(z.string()), [
    "**/node_modules/**",
    "**/dist/**",
    "**/.tsbuild/**",
    "**/*.d.ts",
  ]),
  syntax: z.prefault(SyntaxKindSchema, "icu"),
  dynamicPrefixes: z.prefault(z.array(z.string()), []),
  ignoreUnused: z.prefault(z.array(z.string()), []),
  allowedStrings: z.prefault(z.array(z.string()), []),
  ignoreComponents: z.prefault(z.array(z.string()), ["Code", "Pre", "Icon", "Svg"]),
  duplicateSeverity: z.prefault(RuleSeveritySchema, "warning"),
  duplicateMinLength: z.prefault(z.number(), 4),
  hardcodedSeverity: z.prefault(RuleSeveritySchema, "warning"),
  failOnWarnings: z.prefault(z.boolean(), false),
  workers: z.prefault(z.union([z.boolean(), z.number()]), true),
  rules: z.optional(z.record(z.string(), RuleSeveritySchema)),
});

export type CliConfig = z.infer<typeof CliConfigSchema>;
export type CliConfigInput = z.input<typeof CliConfigSchema>;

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

/** Load and validate configuration from a JSON config file when present. */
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
