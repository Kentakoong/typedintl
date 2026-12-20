import type { CustomCheckRule } from "@typedintl/core/config";
import {
  customRuleIdProblems,
  CustomRuleSchema,
  describeIssue,
  type CliConfig,
} from "../project/config.js";
import { importProjectModule, resolveProjectFile } from "../project/project-path.js";
import type { SourceProvider } from "../types.js";

/**
 * The project's custom rules: the `customRules` module, imported by the CLI only (ESM or
 * CommonJS, TypeScript through Node's type stripping), so the rules never reach an app's bundle.
 * `given` (programmatic use) replaces the module.
 *
 * @param sources - The project; a module needs a disk source.
 * @param config - The project's config; `customRules` is relative to its root.
 * @param given - Rules passed in code, instead of the module.
 * @returns The validated rules.
 * @throws When the module cannot be loaded, a rule is invalid, an ID is declared twice, or `rules`
 * names a custom rule the module does not declare.
 */
export async function loadCustomRules(
  sources: SourceProvider,
  config: CliConfig,
  given?: readonly CustomCheckRule[],
): Promise<readonly CustomCheckRule[]> {
  if (given !== undefined) return validateCustomRules("customRules", given, config);
  const file = config.customRules;
  if (file === undefined) {
    const problems = customRuleIdProblems(config);
    if (problems.length > 0) {
      throw new Error(problems.map((problem) => `Invalid config: ${problem}`).join("\n"));
    }
    return [];
  }
  if (sources.root === undefined) {
    throw new Error(
      `Invalid config: customRules "${file}" is a module, which needs a disk source.`,
    );
  }
  const resolved = await resolveProjectFile(sources, file, "Custom rules module");
  let exported: unknown;
  try {
    const module = await importProjectModule(resolved, file);
    exported =
      typeof module === "object" && module !== null && "default" in module
        ? module.default
        : module;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot load the custom rules ${file}: ${reason}`, { cause: error });
  }
  return validateCustomRules(file, exported, config);
}

const VALID_KEYS = Object.keys(CustomRuleSchema.shape).join(", ");

/** The rules of a module's default export, or an error naming each problem. */
function validateCustomRules(
  file: string,
  exported: unknown,
  config: CliConfig,
): readonly CustomCheckRule[] {
  if (!Array.isArray(exported)) {
    throw new TypeError(`Invalid custom rules ${file}: default-export a list of rules.`);
  }
  const problems: string[] = [];
  const rules: CustomCheckRule[] = [];
  const declared = new Set<string>();
  for (const [index, entry] of exported.entries()) {
    const parsed = CustomRuleSchema.safeParse(entry);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = [index, ...issue.path].map(String).join(".");
        const problem =
          issue.code === "unrecognized_keys"
            ? `unknown key${issue.keys.length > 1 ? "s" : ""} ${issue.keys.map((key) => `"${key}"`).join(", ")}; valid keys: ${VALID_KEYS}`
            : describeIssue(issue);
        problems.push(`${field}: ${problem}`);
      }
      continue;
    }
    if (declared.has(parsed.data.id)) {
      problems.push(`${index}.id: the custom rule "${parsed.data.id}" is declared twice`);
    }
    declared.add(parsed.data.id);
    rules.push(parsed.data);
  }
  problems.push(...customRuleIdProblems(config, declared));
  if (problems.length > 0) {
    throw new Error(
      problems.map((problem) => `Invalid custom rules ${file}: ${problem}`).join("\n"),
    );
  }
  return rules;
}
