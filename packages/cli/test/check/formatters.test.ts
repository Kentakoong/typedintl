import { isArr, isObj } from "@typedintl/shared";
import { describe, expect, it } from "vitest";
import { formatDiagnostics } from "../../src/check/formatters.js";
import type { CheckResult } from "../../src/types.js";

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
    expect(artifactLoc["uriBaseId"]).toBe("%SRCROOT%");
    expect(expectObj(run["originalUriBaseIds"])["%SRCROOT%"]).toBeDefined();
    for (const rule of expectArr(driver["rules"])) {
      const ruleObj = expectObj(rule);
      expect(expectObj(ruleObj["shortDescription"])["text"]).toEqual(expect.any(String));
      expect(ruleObj["helpUri"]).toBe(
        "https://github.com/Kentakoong/typedintl/wiki/CLI-Reference#rules",
      );
    }
  });

  it("percent-encodes SARIF URIs and always gives a location", () => {
    const result: CheckResult = {
      ...SAMPLE_RESULT,
      diagnostics: [
        { rule: "unused-key", severity: "warning", message: "x", file: "src/my app/#1 50%.ts" },
        { rule: "no-files", severity: "warning", message: "No source files matched." },
      ],
    };
    const sarif = parseJson(
      formatDiagnostics(result, "sarif", { fallbackFile: ".typedintlrc.json" }),
    );
    const run = expectObj(expectArr(sarif["runs"])[0]);
    const uris = expectArr(run["results"]).map((res) => {
      const loc = expectObj(expectArr(expectObj(res)["locations"])[0]);
      return expectObj(expectObj(loc["physicalLocation"])["artifactLocation"])["uri"];
    });
    expect(uris).toEqual(["src/my%20app/%231%2050%25.ts", ".typedintlrc.json"]);
  });
});
