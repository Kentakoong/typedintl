import type { CliConfigInput } from "../project/config.js";
import { CHECK_RULE_IDS, type CheckRuleId } from "../types.js";

/**
 * `--catalogs-only`: kept apart from the other `check` helpers, which load the catalog parser.
 */

/**
 * What each rule reads. A `Record` over every rule id: a new rule does not compile until it is
 * classified, so `--catalogs-only` never leaves a source rule on by omission.
 */
export const RULE_INPUTS: Readonly<Record<CheckRuleId, "source" | "catalog">> = {
  "missing-key": "catalog",
  "extra-key": "catalog",
  "undefined-key": "source",
  "undefined-typed-key": "source",
  "unused-key": "source",
  "unused-dynamic-key": "source",
  "redundant-dynamic-prefix": "source",
  "key-types-unread": "source",
  "dynamic-key": "source",
  "indirect-namespace": "source",
  "unused-namespace": "source",
  "namespace-member-read": "source",
  "locale-imports-entry": "source",
  "dependency-locale-missing": "source",
  "language-file-import": "source",
  "language-file-form": "catalog",
  "orphan-language-file": "catalog",
  "duplicate-key": "catalog",
  "icu-syntax": "catalog",
  "icu-parity": "catalog",
  "plural-completeness": "catalog",
  "plural-invalid-category": "catalog",
  "plural-parity": "catalog",
  "count-without-plural": "catalog",
  "empty-message": "catalog",
  "duplicate-value": "catalog",
  "hardcoded-text": "source",
  "hardcoded-zod-message": "source",
  "zod-check-params": "source",
  "translator-escape": "source",
  "missing-param": "source",
  "unknown-param": "source",
  "invalid-catalog": "catalog",
  "source-parse-error": "source",
  "no-files": "source",
  "error-registry-invalid": "catalog",
  "error-message-missing": "catalog",
  "error-message-orphan": "catalog",
  "error-param-undeclared": "catalog",
  "error-param-optional-in-message": "catalog",
  "error-param-type-mismatch": "catalog",
  "error-enum-label-missing": "catalog",
  "error-generic-missing": "catalog",
  "error-title-has-params": "catalog",
  "error-action-parity": "catalog",
  "error-render-failed": "catalog",
  untranslated: "catalog",
  "hand-formatted-value": "catalog",
  "cjk-latin-spacing": "catalog",
  "key-case": "catalog",
  "namespace-size": "catalog",
  "space-joined-translations": "source",
  "suppression-without-reason": "source",
  "stale-suppression": "source",
  "stale-config-entry": "source",
};

/** The rules that read the source files: a catalogs-only run has no sources for them. */
const SOURCE_RULES = CHECK_RULE_IDS.filter((rule) => RULE_INPUTS[rule] === "source");

/**
 * `config` for `--catalogs-only`: no source file is scanned and the rules that need sources are
 * off, so the run checks only the catalogs (parity, ICU syntax, plurals, duplicates). Fast, and
 * right for a hook that runs where a translator edits catalogs.
 *
 * @param config - The loaded config.
 * @returns The config for a catalogs-only run.
 */
export function catalogsOnly(config: CliConfigInput): CliConfigInput {
  const off = Object.fromEntries(SOURCE_RULES.map((rule) => [rule, "off" as const]));
  return {
    ...config,
    include: [],
    // No source is scanned, so no key is built from variables: the compiler is not started.
    keyTypes: false,
    strict: false,
    rules: { ...config.rules, ...off },
    // A rule an `overrides` entry turns on for some files is still off: there is no source there.
    overrides: (config.overrides ?? []).map((entry) => ({
      files: entry.files,
      rules: { ...entry.rules, ...off },
    })),
  };
}
