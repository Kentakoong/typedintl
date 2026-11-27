import { readFile } from "node:fs/promises";
import path from "node:path";
import { isArr, isObj } from "@typedintl/shared";
import { describe, expect, it } from "vitest";
import { formatDiagnostics } from "../src/formatters.js";
import type { CheckResult } from "../src/types.js";

function expectObj(val: unknown): Record<string, unknown> {
  if (!isObj(val)) throw new Error("Expected object");
  return val;
}

function expectArr(val: unknown): readonly unknown[] {
  if (!isArr(val)) throw new Error("Expected array");
  return val;
}

function parseJson(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  return expectObj(parsed);
}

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
    const parsed = parseJson(formatDiagnostics(SAMPLE_RESULT, "json"));
    expect(parsed["errors"]).toBe(1);
    expect(expectArr(parsed["diagnostics"])).toHaveLength(2);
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
    const sarif = parseJson(formatDiagnostics(SAMPLE_RESULT, "sarif"));
    expect(sarif["version"]).toBe("2.1.0");
    const run = expectObj(expectArr(sarif["runs"])[0]);
    const driver = expectObj(expectObj(run["tool"])["driver"]);
    expect(driver["name"]).toBe("@typedintl/cli");
    expect(expectArr(driver["rules"]).map((r) => expectObj(r)["id"])).toEqual([
      "missing-key",
      "hardcoded-text",
    ]);
    const firstResult = expectObj(expectArr(run["results"])[0]);
    expect(firstResult["level"]).toBe("error");
    const firstLoc = expectObj(expectArr(firstResult["locations"])[0]);
    const physLoc = expectObj(firstLoc["physicalLocation"]);
    const artifactLoc = expectObj(physLoc["artifactLocation"]);
    expect(artifactLoc["uri"]).toBe("locales/fr.json");
  });

  it("ships a valid composite GitHub action.yml using --format github", async () => {
    const actionPath = path.resolve(import.meta.dirname, "../../../action.yml");
    const content = await readFile(actionPath, "utf8");
    expect(content).toContain('using: "composite"');
    expect(content).toContain('default: "github"');
    const runBlock = content.slice(content.indexOf("run: |"));
    expect(runBlock).not.toContain("${{ inputs.");
    expect(content).toContain("TI_FORMAT: ${{ inputs.format }}");
    expect(content).toContain("TI_ARGS: ${{ inputs.args }}");
    expect(runBlock).toContain('CMD_ARGS=("check" "--format" "$TI_FORMAT")');
    expect(runBlock).toContain('npx --yes "@typedintl/cli@${TI_CLI_VERSION}"');
  });
});
