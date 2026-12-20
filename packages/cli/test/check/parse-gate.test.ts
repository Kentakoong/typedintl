/**
 * The gate in front of every parse of a catalog module. Input the parser would recurse on deep
 * enough to crash the process never reaches the in-process parser: what the gate is not sure of
 * parses in a child process, where a crash becomes a clean error.
 */
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { parseSync } from "oxc-parser";
import { describe, expect, it } from "vitest";
import { isSureToParse, SURE_SCORE } from "../../src/catalog/parse-gate.js";
import { checkProject } from "../../src/check/checker.js";
import { readCatalogFile } from "../../src/index.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const words = (value: string): string => `export default { a: ${value} };\n`;
const bang = `${"!".repeat(70_000)}1`;

/** Each construct at a depth that crashed the parser in-process. */
const DEEP: readonly (readonly [string, string, string])[] = [
  ["unary operators", "en.ts", words(bang)],
  ["a sum", "en.ts", words(`${"1+".repeat(45_000)}1`)],
  ["member access", "en.ts", words(`x${".a".repeat(45_000)}`)],
  ["conditionals", "en.ts", words(`${"1?1:".repeat(7500)}1`)],
  ["arrays", "en.ts", words(`${"[".repeat(6000)}${"]".repeat(6000)}`)],
  ["objects", "en.ts", words(`${"{ a: ".repeat(6000)}"x"${" }".repeat(6000)}`)],
  ["arrow functions", "en.ts", words(`${"a=>".repeat(50_000)}1`)],
  ["new", "en.ts", words(`${"new ".repeat(50_000)}X`)],
  ["calls", "en.ts", words(`f${"()".repeat(50_000)}`)],
  ["assignments", "en.ts", words(`${"a=".repeat(50_000)}1`)],
  ["templates", "en.ts", words(`${"`${".repeat(6000)}x${"}`".repeat(6000)}`)],
  ["else chains", "en.ts", `${"if (1); else ".repeat(50_000)};\n${words('"A"')}`],
  ["labels", "en.ts", `${"a: ".repeat(50_000)};\n${words('"A"')}`],
  [
    "brackets behind a regex holding a quote",
    "en.ts",
    `if (1) /"/;\nexport default ${'{a:"}",b:'.repeat(6000)}"x"${"}".repeat(6000)};\n`,
  ],
  // A comment ended by a line break the gate must know.
  ["a comment ended by a lone CR", "en.ts", `// x\r${words(bang)}`],
  ["a comment ended by U+2028", "en.ts", `// x\u2028${words(bang)}`],
  ["a comment ended by U+2029", "en.ts", `// x\u2029${words(bang)}`],
  // Whitespace and escapes outside ASCII.
  ["new after no-break spaces", "en.ts", words(`${"new\u00A0".repeat(60_000)}X`)],
  ["typeof after no-break spaces", "en.ts", words(`${"typeof\u00A0".repeat(80_000)}X`)],
  ["new after BOMs", "en.ts", words(`${"new\uFEFF".repeat(60_000)}X`)],
  ["new after ideographic spaces", "en.ts", words(`${"new\u3000".repeat(60_000)}X`)],
  [
    "else after no-break spaces",
    "en.ts",
    `${"if (1);else\u00A0".repeat(60_000)};\n${words('"A"')}`,
  ],
  ["escaped keywords", "en.ts", words(`${String.raw`n\u0065w `.repeat(60_000)}X`)],
  // Comments the gate must read as the parser does.
  ["a hashbang holding a backtick", "en.ts", `#!\`\n${words(bang)}//\`\n`],
  ["HTML-like opening comments", "en.js", `1 <!-- \`\n${words(bang)}<!-- \`\n`],
  ["HTML-like closing comments", "en.ts", `\n--> \`\n${words(bang)}--> \`\n`],
  // What reset a level's count in the gate before.
  ["`as const` in a conditional", "en.ts", words(`${"1 ? 1 as const : ".repeat(8000)}1`)],
  ["const type parameters", "en.ts", words(`${"<const T>() => ".repeat(50_000)}1`)],
  ["generic arrows", "en.ts", words(`${"<A,B>() => ".repeat(50_000)}1`)],
  ["generic calls in a conditional", "en.ts", words(`${"1 ? f<1,1>() : ".repeat(8000)}1`)],
  [
    "conditional types",
    "en.ts",
    `type X = ${"1 extends Y<1,1> ? 1 : ".repeat(8000)}1;\n${words('"A"')}`,
  ],
];

/** What reading `source` gives: its words, or the error it throws. */
function read(file: string, source: string): unknown {
  try {
    return readCatalogFile(file, source).words;
  } catch (error) {
    return error;
  }
}

describe("the parse gate", { timeout: 60_000 }, () => {
  it.each(DEEP)("does not crash on %s: it is refused with a clean error", (_name, file, source) => {
    expect(isSureToParse(source, file.endsWith(".js"))).toBe(false);
    const result = read(file, source);
    expect(result).toBeInstanceOf(SyntaxError);
    expect(result instanceof Error ? result.message : "").toMatch(
      new RegExp(`^${file.replace(".", "\\.")}`, "u"),
    );
  });

  it("reads in a separate process what it is not sure of, and reads it right", () => {
    const imports = Array.from({ length: 1200 }, (_, at) => `import type a${at} from "./a${at}"`);
    for (const [file, source] of [
      ["en.ts", `#!/usr/bin/env node\n${words('"A"')}`],
      ["en.ts", `${imports.join("\n")}\n${words('"A"')}`],
      ["en.ts", `${words('"A"')}const ü = 1;\n`],
      ["en.tsx", `${words('"A"')}export type T = Record<string, string>;\n`],
    ] as const) {
      expect(isSureToParse(source, file.endsWith("x"))).toBe(false);
      expect(read(file, source)).toEqual({ a: "A" });
    }
    // A value only running the file gives is still reported, after the parse in the child.
    expect(() => readCatalogFile("en.ts", words("/x/.source"))).toThrow(
      "en.ts:1:21: a value typedintl cannot read without running the file",
    );
  });

  it("is sure of catalogs as people write them", () => {
    const source = [
      "\uFEFF// A comment with a / and a ' in it, and ünïcode.",
      "/* and a block: { [ ( */",
      'import { defineMessages } from "@typedintl/core";',
      'import type checkout from "#locales/checkout";',
      "export default defineMessages({",
      '  a: "it\'s {count, plural, one {# item} other {# items}} – ünïcode",',
      "  b: `x/y`,",
      '  c: ["one", "two"],',
      '  d: { e: { f: "deep" } },',
      "});",
      "export const other = { a: 'A' } satisfies TranslationOf<typeof checkout>;",
      "",
    ].join("\n");
    expect(isSureToParse(source, false)).toBe(true);
    expect(readCatalogFile("en.ts", source).words).toEqual({
      a: "it's {count, plural, one {# item} other {# items}} – ünïcode",
      b: "x/y",
      c: ["one", "two"],
      d: { e: { f: "deep" } },
    });
  });

  it("is sure only of what parses in this thread and in a worker thread, whose stack is smaller", async () => {
    // The deepest constructs per point of score, just under the score the gate is sure of.
    const levels = Math.floor(SURE_SCORE / 2) - 5;
    const sure = [
      words(`${"`${".repeat(levels)}x${"}`".repeat(levels)}`),
      `${"a: ".repeat(levels)};\n${words('"A"')}`,
      words(`${"[".repeat(levels)}${"]".repeat(levels)}`),
      words(`${"{ a: ".repeat(levels - 1)}"x"${" }".repeat(levels - 1)}`),
      words(`${"1?1:".repeat(SURE_SCORE - 10)}1`),
    ];
    for (const source of sure) {
      expect(isSureToParse(source, false)).toBe(true);
      // In this thread too, whatever its platform's stack.
      expect(parseSync("en.ts", source).errors).toEqual([]);
    }
    const oxc = createRequire(import.meta.url).resolve("oxc-parser");
    const parsed = await new Promise<number>((resolve, reject) => {
      const worker = new Worker(
        `const { parseSync } = require(${JSON.stringify(oxc)});
         const { parentPort, workerData } = require("node:worker_threads");
         parentPort.postMessage(workerData.filter((source) => parseSync("en.ts", source).errors.length === 0).length);`,
        { eval: true, workerData: sure },
      );
      worker.once("message", resolve);
      worker.once("error", reject);
    });
    expect(parsed).toBe(sure.length);
  });

  it("lets check report a refused catalog and go on", async () => {
    const result = await checkProject(
      createMemorySourceProvider({
        "package.json": "{}",
        "src/locales/x/en.ts": `import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ a: ${bang} });\n`,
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
    const refused = result.diagnostics.filter(
      (d) => d.rule === "invalid-catalog" && d.message.startsWith("Cannot parse"),
    );
    expect(refused.map((d) => d.file)).toEqual(["src/locales/x/en.ts", "src/locales/x/th.ts"]);
    for (const d of refused) expect(d.message).toContain("nested too deep to parse safely");
  });
});
