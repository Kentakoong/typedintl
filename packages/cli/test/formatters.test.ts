import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatDiagnostics } from "../src/formatters.js";
import type { CheckResult } from "../src/types.js";

const SAMPLE_RESULT: CheckResult = {
  diagnostics: [
    {
      rule: "missing-key",
      severity: "error",
      message: 'Missing key "auth.login" in locale "fr".',
      file: "locales/fr.json",
      line: 3,
      column: 5,
      locale: "fr",
      key: "auth.login",
    },
    {
      rule: "hardcoded-text",
      severity: "warning",
      message: 'Hardcoded UI text "Submit" should be extracted.',
      file: "src/Form.tsx",
      line: 12,
      column: 18,
    },
  ],
  errors: 1,
  warnings: 1,
  infos: 0,
  passed: false,
  stats: {
    filesScanned: 4,
    locales: ["en", "fr"],
    totalKeys: 10,
    usedKeys: 9,
  },
};

describe("DiagnosticFormatter (pretty, json, github, sarif)", () => {
  it("renders pretty format with summary", () => {
    const out = formatDiagnostics(SAMPLE_RESULT, "pretty");
    expect(out).toContain("ERROR   locales/fr.json:3:5 (missing-key)");
    expect(out).toContain("WARNING src/Form.tsx:12:18 (hardcoded-text)");
    expect(out).toContain("1 error(s), 1 warning(s)");
  });

  it("renders valid JSON format", () => {
    const parsed = JSON.parse(formatDiagnostics(SAMPLE_RESULT, "json")) as CheckResult;
    expect(parsed.errors).toBe(1);
    expect(parsed.diagnostics).toHaveLength(2);
  });

  it("renders GitHub workflow commands", () => {
    const out = formatDiagnostics(SAMPLE_RESULT, "github");
    expect(out).toBe(
      [
        '::error file=locales/fr.json,line=3,col=5::[missing-key] Missing key "auth.login" in locale "fr".',
        '::warning file=src/Form.tsx,line=12,col=18::[hardcoded-text] Hardcoded UI text "Submit" should be extracted.',
      ].join("\n"),
    );
  });

  it("renders valid SARIF 2.1.0 output", () => {
    const sarif = JSON.parse(formatDiagnostics(SAMPLE_RESULT, "sarif")) as {
      version: string;
      runs: Array<{
        tool: { driver: { name: string; rules: Array<{ id: string }> } };
        results: Array<{
          ruleId: string;
          level: string;
          locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }>;
        }>;
      }>;
    };
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs[0]!.tool.driver.name).toBe("@typedintl/cli");
    expect(sarif.runs[0]!.tool.driver.rules.map((r) => r.id)).toEqual([
      "missing-key",
      "hardcoded-text",
    ]);
    expect(sarif.runs[0]!.results[0]!.level).toBe("error");
    expect(sarif.runs[0]!.results[0]!.locations[0]!.physicalLocation.artifactLocation.uri).toBe(
      "locales/fr.json",
    );
  });

  it("ships a valid composite GitHub action.yml using --format github", async () => {
    const actionPath = path.resolve(import.meta.dirname, "../../../action.yml");
    const content = await readFile(actionPath, "utf8");
    expect(content).toContain('using: "composite"');
    expect(content).toContain('default: "github"');
    expect(content).toContain('CMD_ARGS=("check" "--format" "${{ inputs.format }}")');
  });
});
