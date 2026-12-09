import path from "node:path";
import { describe, expect, it } from "vitest";
import { isExcludedImporter, redirectParserImports } from "../../src/precompile/redirect.js";

const root = "/app";

describe("exclude", () => {
  it("matches importer globs and points their parser imports at the real parser", () => {
    expect(isExcludedImporter(path.join(root, "src/admin/a.ts"), root, ["src/admin/**"])).toBe(
      true,
    );
    expect(isExcludedImporter(path.join(root, "src/app.ts"), root, ["src/admin/**"])).toBe(false);
    expect(isExcludedImporter(path.join(root, "src/app.ts"), root, [])).toBe(false);
    const code = [
      'import { parseICU } from "@typedintl/core/syntax/icu";',
      "const lazy = () => import('@typedintl/core/syntax/icu');",
      'import { x } from "@typedintl/core/syntax/icu/runtime";',
      "",
    ].join("\n");
    const out = redirectParserImports(code, "/a.ts", "/abs/icu/index.js");
    expect(out?.code).toBe(
      [
        'import { parseICU } from "/abs/icu/index.js";',
        'const lazy = () => import("/abs/icu/index.js");',
        'import { x } from "@typedintl/core/syntax/icu/runtime";',
        "",
      ].join("\n"),
    );
    expect(redirectParserImports("export {};\n", "/a.ts", "/p.js")).toBeNull();
  });
});
