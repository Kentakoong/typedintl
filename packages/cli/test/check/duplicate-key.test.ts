import { describe, expect, it } from "vitest";
import { parseJsonWithLocations } from "../../src/catalog/json-source-map.js";
import { checkProject } from "../../src/check/checker.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";

const at = (diag: Diagnostic): string => `${diag.file}:${diag.line}:${diag.column} ${diag.key}`;

async function duplicateDiagnostics(files: Record<string, string>): Promise<Diagnostic[]> {
  const result = await checkProject(createMemorySourceProvider(files), {
    rules: { "unused-key": "off", "no-files": "off" },
  });
  return result.diagnostics.filter((diag) => diag.rule === "duplicate-key");
}

describe("duplicate-key (CLI-10)", () => {
  it("keeps duplicate JSON object keys in the parse tree", () => {
    const root = parseJsonWithLocations('{\n  "a": "one",\n  "a": "two"\n}');
    expect(root.kind === "object" ? root.duplicates : undefined).toEqual([
      { key: "a", previousLine: 2, previousColumn: 8, line: 3, column: 8 },
    ]);
  });

  it("reports a duplicate JSON key at both locations", async () => {
    const diags = await duplicateDiagnostics({
      "locales/en.json": '{\n  "home": {\n    "title": "One",\n    "title": "Two"\n  }\n}',
    });
    expect(diags.map((diag) => at(diag))).toEqual([
      "locales/en.json:4:14 home.title",
      "locales/en.json:3:14 home.title",
    ]);
    expect(diags.every((diag) => diag.severity === "error" && diag.locale === "en")).toBe(true);
  });

  it("reports a dotted key next to the nested one", async () => {
    const diags = await duplicateDiagnostics({
      "locales/en.json": '{\n  "a.b": "dotted",\n  "a": { "b": "nested" }\n}',
    });
    expect(diags.map((diag) => at(diag))).toEqual([
      "locales/en.json:3:15 a.b",
      "locales/en.json:2:10 a.b",
    ]);
  });

  it("reports the same key from two files of one namespace", async () => {
    const diags = await duplicateDiagnostics({
      "locales/en/home.json": '{ "title": "From JSON" }',
      "locales/en/home.ts": 'export default { title: "From TS" };',
    });
    expect(diags.map((diag) => at(diag))).toEqual([
      "locales/en/home.ts:1:25 home.title",
      "locales/en/home.json:1:12 home.title",
    ]);
    expect(diags[0]?.message).toContain("replaces the one at locales/en/home.json:1:12");
  });

  it("is silent for distinct keys", async () => {
    expect(
      await duplicateDiagnostics({ "locales/en.json": '{ "a": { "b": "x" }, "ab": "y" }' }),
    ).toEqual([]);
  });
});
