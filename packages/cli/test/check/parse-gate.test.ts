/**
 * The gate in front of every parse of a catalog module: input the parser would recurse on too
 * deep, which crashes the process, is refused with a clean error instead.
 */
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { readCatalogFile } from "../../src/index.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const words = (value: string): string => `export default { a: ${value} };\n`;

/** Each construct, at a depth that crashed the parser. */
const DEEP: readonly (readonly [string, string])[] = [
  ["unary operators", words(`${"!".repeat(70_000)}1`)],
  ["a sum", words(`${"1+".repeat(45_000)}1`)],
  ["member access", words(`x${".a".repeat(45_000)}`)],
  ["conditionals", words(`${"1?1:".repeat(7500)}1`)],
  ["arrays", words(`${"[".repeat(6000)}${"]".repeat(6000)}`)],
  ["objects", words(`${"{ a: ".repeat(6000)}"x"${" }".repeat(6000)}`)],
  ["arrow functions", words(`${"a=>".repeat(50_000)}1`)],
  ["new", words(`${"new ".repeat(50_000)}X`)],
  ["calls", words(`f${"()".repeat(50_000)}`)],
  ["assignments", words(`${"a=".repeat(50_000)}1`)],
  ["templates", words(`${"`${".repeat(6000)}x${"}`".repeat(6000)}`)],
  ["else chains", `${"if (1); else ".repeat(50_000)};\nexport default { a: "A" };\n`],
  [
    "brackets hidden behind a regex holding a quote",
    `if (1) /"/;\nexport default ${'{a:"}",b:'.repeat(6000)}"x"${"}".repeat(6000)};\n`,
  ],
];

describe("the parse gate", () => {
  it.each(DEEP)("refuses %s nested to a depth that crashed the parser", (_name, source) => {
    expect(() => readCatalogFile("en.ts", source)).toThrow(SyntaxError);
    expect(() => readCatalogFile("en.ts", source)).toThrow(/^en\.ts:\d+:\d+: /u);
  });

  it("refuses what a catalog never holds and it cannot read exactly", () => {
    expect(() => readCatalogFile("en.ts", words("1 / 2"))).toThrow(
      "en.ts:1:23: has a `/` outside a string or comment (a regex or a division), which a catalog never holds",
    );
    expect(() => readCatalogFile("en.ts", 'export default { a: "A\n" };\n')).toThrow(
      "en.ts:1:21: has a string that does not end on its line",
    );
    expect(() => readCatalogFile("en.tsx", words("<b>x</b>"))).toThrow(
      "en.tsx:1:21: may hold JSX, which a catalog never holds",
    );
  });

  it("reads catalogs as before: comments, templates, types and lists", () => {
    const source = [
      "// A comment with a / and a ' in it.",
      "/* and a block: { [ ( */",
      'import type checkout from "#locales/checkout";',
      "export default {",
      '  a: "it\'s {count, plural, one {# item} other {# items}}",',
      "  b: `x/y`,",
      '  c: ["one", "two"],',
      "} satisfies TranslationOf<typeof checkout>;",
      "",
    ].join("\n");
    for (const file of ["en.ts", "en.tsx"]) {
      expect(readCatalogFile(file, source).words).toEqual({
        a: "it's {count, plural, one {# item} other {# items}}",
        b: "x/y",
        c: ["one", "two"],
      });
    }
  });

  it("lets check report a refused catalog and go on", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "package.json": "{}",
        "src/locales/x/en.ts": `import { defineMessages } from "@typedintl/core";\nexport default defineMessages(${words(`${"!".repeat(70_000)}1`).slice(15, -2)});\n`,
        "src/locales/x/th.ts": words(`${"1?1:".repeat(7500)}1`),
        "src/a.ts": "export {};\n",
      }),
      {
        defaultLocale: "en",
        locales: ["en", "th"],
        catalogs: "src/locales/{namespace}/{locale}.ts",
        include: ["src/**/*.ts"],
        workers: false,
      },
    );
    expect(
      result.diagnostics
        .filter((d) => d.rule === "invalid-catalog" && d.message.startsWith("Cannot parse"))
        .map((d) => d.file),
    ).toEqual(["src/locales/x/en.ts", "src/locales/x/th.ts"]);
  });
});
