import type * as Icu from "@typedintl/core/syntax/icu";
import { describe, expect, it, vi } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { parseCliConfig } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import { catalogModule } from "../helpers/catalog-module.js";

const parsed = vi.hoisted((): string[] => []);

vi.mock("@typedintl/core/syntax/icu", async (importOriginal) => {
  const actual = await importOriginal<typeof Icu>();
  return {
    ...actual,
    parseICU: (template: string) => {
      parsed.push(template);
      return actual.parseICU(template);
    },
  };
});

describe("check: ICU fast path and stats", () => {
  it("parses only templates the runtime parses, and counts only catalog keys as used", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.ts": catalogModule({
        plain: "Just text.",
        icu: "Hi {name}",
        list: { a: "A", b: "B" },
      }),
      "src/app.ts": 't("plain"); t("icu", { name: "x" }); t("missing"); t.list("list");',
    });
    const result = await checkProject(
      sources,
      parseCliConfig({
        locales: ["en"],
        catalogs: "locales/{locale}.ts",
        include: ["src/**/*.ts"],
      }),
    );
    expect(parsed).toEqual(["Hi {name}"]);
    // `missing` is referenced but not in the catalog; `list.a` and `list.b` are used through it.
    expect(result.stats.totalKeys).toBe(4);
    expect(result.stats.usedKeys).toBe(4);
  });
});
