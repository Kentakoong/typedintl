import {
  escapeControls,
  escapeGithubMessage,
  escapeGithubProp,
  toReportPath,
} from "../check/formatters.js";
import type { RegistryDiff } from "./diff.js";
import type { ContractCheckResult } from "./vendor.js";

/** Output format of the contract commands. */
export type ContractFormat = "pretty" | "json" | "github";

/** One line per change: `  major  codes.auth.x.params.y: added required param`. */
export function formatDiffLines(diff: RegistryDiff): string[] {
  return diff.changes.map(
    (change) =>
      `  ${change.class.padEnd(9)} ${escapeControls(change.path)}: ${escapeControls(change.message)}`,
  );
}

function githubLine(
  level: "error" | "warning" | "notice",
  file: string | undefined,
  message: string,
): string {
  const props = file === undefined ? "" : ` file=${escapeGithubProp(file)}`;
  return `::${level}${props}::${escapeGithubMessage(message)}`;
}

/**
 * Render `contract check` results.
 *
 * @param result - Findings and diff.
 * @param format - `pretty`, `json` or `github`.
 * @param options - `pathPrefix`: prepended to `github` file paths (see `resolveReportPaths`).
 * @returns The report.
 */
export function formatContractCheck(
  result: ContractCheckResult,
  format: ContractFormat,
  options?: { readonly pathPrefix?: string | undefined },
): string {
  if (format === "json") {
    return JSON.stringify({ passed: result.findings.length === 0, ...result }, null, 2);
  }
  if (format === "github") {
    const lines = result.findings.map((finding) =>
      githubLine(
        "error",
        toReportPath(finding.file, options?.pathPrefix),
        `[${finding.rule}] ${finding.message}`,
      ),
    );
    for (const change of result.diff?.changes ?? []) {
      lines.push(
        githubLine("notice", undefined, `[${change.class}] ${change.path}: ${change.message}`),
      );
    }
    return lines.join("\n");
  }
  if (result.findings.length === 0) return "Error contract is in sync with its lock.";
  const lines = result.findings.map(
    (finding) => `✖ [${finding.rule}] ${escapeControls(finding.message)}`,
  );
  if (result.diff !== undefined) lines.push("Changes:", ...formatDiffLines(result.diff));
  return lines.join("\n");
}

/**
 * Whether `contract diff --require-bump` fails: on a forbidden change, on a bump smaller than the
 * changes, and on any change when an input has no contract version (a code list without
 * `contractVersion`), since no version of it can show a bump.
 *
 * @param diff - The classified changes.
 * @param unversioned - Inputs without a contract version of their own.
 * @returns `true` when the bump is not covered.
 */
export function bumpMissing(diff: RegistryDiff, unversioned: readonly string[]): boolean {
  if (unversioned.length > 0) return diff.level !== "none";
  return !diff.bumpOk;
}

/** Why `--require-bump` fails, if it does. */
function bumpVerdict(diff: RegistryDiff, unversioned: readonly string[]): string | undefined {
  if (!bumpMissing(diff, unversioned)) return undefined;
  if (unversioned.length === 0) {
    return `version ${diff.fromVersion} -> ${diff.toVersion} is a ${diff.bump} bump, but the changes are ${diff.level}.`;
  }
  const which =
    unversioned.length === 1 ? `${unversioned[0] ?? ""} has` : `${unversioned.join(" and ")} have`;
  const needed =
    diff.level === "forbidden"
      ? "no bump can cover them (forbidden)"
      : `the changes need a ${diff.level} bump`;
  return `${which} no contract version (contractVersion): ${needed}. Add contractVersion to the source, or diff the vendored copies, whose versions contract pull derives.`;
}

/**
 * Render `contract diff` results.
 *
 * @param diff - The classified changes.
 * @param format - `pretty`, `json` or `github`.
 * @param requireBump - Whether the bump is enforced (adds the verdict).
 * @param unversioned - Inputs without a contract version of their own (code lists without
 * `contractVersion`): with `requireBump`, any change fails, with the bump it needs.
 * @returns The report.
 */
export function formatContractDiff(
  diff: RegistryDiff,
  format: ContractFormat,
  requireBump: boolean,
  unversioned: readonly string[] = [],
): string {
  if (format === "json") return JSON.stringify(diff, null, 2);
  const verdict = requireBump ? bumpVerdict(diff, unversioned) : undefined;
  const forbidden =
    diff.level === "forbidden"
      ? "forbidden changes: codes are never renamed or reused."
      : undefined;
  if (format === "github") {
    const lines = diff.changes.map((change) =>
      githubLine(
        change.class === "forbidden" ? "error" : "notice",
        undefined,
        `[${change.class}] ${change.path}: ${change.message}`,
      ),
    );
    if (verdict !== undefined) lines.push(githubLine("error", undefined, verdict));
    return lines.join("\n");
  }
  if (diff.changes.length === 0) {
    return escapeControls(`No contract changes (${diff.fromVersion} -> ${diff.toVersion}).`);
  }
  return [
    escapeControls(
      `${diff.changes.length} change(s), ${diff.level} (${diff.fromVersion} -> ${diff.toVersion}, ${diff.bump} bump):`,
    ),
    ...formatDiffLines(diff),
    ...[forbidden, verdict]
      .filter((line): line is string => line !== undefined)
      .map((line) => escapeControls(`✖ ${line}`)),
  ].join("\n");
}
