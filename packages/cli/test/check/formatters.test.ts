import path from "node:path";
import { isArr, isObj } from "@typedintl/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDiagnostics, resolveReportPaths, toReportPath } from "../../src/check/formatters.js";
import { runCli } from "../../src/cli.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { CheckResult } from "../../src/types.js";
import { catalogModule } from "../helpers/catalog-module.js";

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
      file: "locales/fr.ts",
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
  it(
    "names the config file loadCliConfig reads as the SARIF fallback location",
    {
      timeout: 30_000,
    },
    async () => {
      const sources = createMemorySourceProvider({
        ".typedintlrc.json": JSON.stringify({ defaultLocale: "en" }),
        "typedintl.config.json": JSON.stringify({ defaultLocale: "en" }),
        "locales/en.ts": catalogModule({ a: "A" }),
      });
      const stdout: string[] = [];
      const io = {
        stdout: (line: string) => stdout.push(line),
        stderr: () => undefined,
        createProvider: () => sources,
      };
      expect(await runCli(["check", "--format", "sarif"], io)).toBe(1);
      const run = expectObj(expectArr(parseJson(stdout.join("\n"))["runs"])[0]);
      const uris = expectArr(run["results"]).map((entry) => {
        const location = expectObj(expectArr(expectObj(entry)["locations"])[0]);
        const physical = expectObj(location["physicalLocation"]);
        return expectObj(physical["artifactLocation"])["uri"];
      });
      expect(uris).toContain("typedintl.config.json");
      expect(uris).not.toContain(".typedintlrc.json");
    },
  );

  it("renders pretty format with summary", () => {
    const out = formatDiagnostics(SAMPLE_RESULT, "pretty");
    expect(out).toContain("ERROR   locales/fr.ts:3:5 (missing-key)");
    expect(out).toContain("WARNING src/Form.tsx:12:18 (hardcoded-text)");
    expect(out).toContain("1 error(s), 1 warning(s)");
  });

  it("renders valid JSON format", () => {
    const parsed = parseJson(formatDiagnostics(SAMPLE_RESULT, "json"));
    expect(Object.keys(parsed)[0]).toBe("schemaVersion");
    expect(parsed["schemaVersion"]).toBe(1);
    expect(parsed["errors"]).toBe(1);
    expect(expectArr(parsed["diagnostics"])).toHaveLength(2);
  });

  it("renders GitHub workflow commands", () => {
    const out = formatDiagnostics(SAMPLE_RESULT, "github");
    expect(out).toBe(
      [
        '::error file=locales/fr.ts,line=3,col=5::[missing-key] Missing key "auth.login" in locale "fr".',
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
    expect(artifactLoc["uri"]).toBe("locales/fr.ts");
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

describe("report paths relative to the repository root (CLI-11)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const repo = path.resolve("/repo");
  const web = path.join(repo, "apps", "web");

  it("derives the prefix from GITHUB_WORKSPACE, and lets --path-prefix override it", () => {
    expect(resolveReportPaths({ root: web, workspace: repo })).toEqual({
      pathPrefix: "apps/web",
      sourceRoot: repo,
    });
    expect(resolveReportPaths({ root: repo, workspace: repo })).toEqual({
      pathPrefix: "",
      sourceRoot: repo,
    });
    // A project outside the checkout keeps project-relative paths.
    expect(
      resolveReportPaths({ root: path.resolve("/elsewhere"), workspace: repo }).pathPrefix,
    ).toBe("");
    expect(resolveReportPaths({ root: web, pathPrefix: "./apps/web/" })).toEqual({
      pathPrefix: "apps/web",
      sourceRoot: path.resolve("/repo").replaceAll("\\", "/"),
    });
    expect(resolveReportPaths({ root: web, pathPrefix: "x", workspace: repo })).toEqual({
      pathPrefix: "x",
      sourceRoot: repo,
    });
    expect(resolveReportPaths({ root: undefined })).toEqual({
      pathPrefix: "",
      sourceRoot: undefined,
    });
    expect(toReportPath(String.raw`src\App.tsx`, "apps/web")).toBe("apps/web/src/App.tsx");
  });

  it("prefixes github and sarif paths and sets the %SRCROOT% uri", () => {
    const options = { pathPrefix: "apps/web", sourceRoot: repo };
    expect(formatDiagnostics(SAMPLE_RESULT, "github", options)).toContain(
      "::error file=apps/web/locales/fr.ts,line=3,col=5::",
    );
    const sarif = parseJson(formatDiagnostics(SAMPLE_RESULT, "sarif", options));
    const run = expectObj(expectArr(sarif["runs"])[0]);
    const loc = expectObj(expectArr(expectObj(expectArr(run["results"])[0])["locations"])[0]);
    expect(expectObj(expectObj(loc["physicalLocation"])["artifactLocation"])["uri"]).toBe(
      "apps/web/locales/fr.ts",
    );
    const base = expectObj(expectObj(run["originalUriBaseIds"])["%SRCROOT%"]);
    expect(base["uri"]).toMatch(/^file:\/\/.*\/$/u);
    // Pretty output stays relative to --cwd.
    expect(formatDiagnostics(SAMPLE_RESULT, "pretty", options)).toContain("locales/fr.ts:3:5");
  });

  // The first CLI run in this file loads the checker and scanner (seconds on a cold, busy runner).
  it("check --path-prefix prefixes annotations", { timeout: 30_000 }, async () => {
    vi.stubEnv("GITHUB_WORKSPACE", "");
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({ a: "A" }),
      "src/App.tsx": `t("missing");`,
    });
    const stdout: string[] = [];
    const io = {
      stdout: (line: string) => stdout.push(line),
      stderr: () => undefined,
      createProvider: () => sources,
    };
    expect(await runCli(["check", "--format", "github", "--path-prefix", "apps/web"], io)).toBe(1);
    expect(stdout.join("\n")).toContain("file=apps/web/src/App.tsx,line=1,col=3");
  });
});
