/**
 * The gate in front of every parse of a catalog module. Input the parser would recurse on deep
 * enough to crash the process never reaches the in-process parser: what the gate is not sure of
 * parses in a child process, where a crash becomes a clean error.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isSureToParse, parseCatalogModule } from "../../src/catalog/parse-gate.js";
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

/** A catalog with a 10-million-item array beside it, behind a name outside ASCII. */
const wideArray = `${words('"A"')}const \u00FC = [${"1,".repeat(10_000_000)}];\n`;

/** Type arguments `levels` deep. */
const generics = (levels: number): string =>
  `type X = ${"A<".repeat(levels)}1${">".repeat(levels)};\n`;

/** What reading `source` gives: its words, or the error it throws. */
function read(file: string, source: string): unknown {
  try {
    return readCatalogFile(file, source).words;
  } catch (error) {
    return error;
  }
}

/** Parses each source on a worker thread with the 0.34 MB stack the child parses on, in a child process. */
function parsesOnTheChildStack(sources: readonly (readonly string[])[]): {
  parsed: number;
  crashed: boolean;
} {
  const oxc = createRequire(import.meta.url).resolve("oxc-parser");
  const script = `const { Worker } = require("node:worker_threads");
    const [oxc, input] = [process.argv[1], require("node:fs").readFileSync(0, "utf8")];
    const worker = new Worker(
      \`const { parentPort, workerData } = require("node:worker_threads");
       const { parseSync } = require(workerData.oxc);
       for (const [file, source] of workerData.sources) parseSync(file, source).errors.length;
       parentPort.postMessage(workerData.sources.length);\`,
      { eval: true, workerData: { oxc, sources: JSON.parse(input) }, resourceLimits: { stackSizeMb: 0.34 } },
    );
    worker.once("message", (count) => { process.stdout.write(String(count)); process.exit(0); });
    worker.once("error", () => process.exit(2));`;
  const child = spawnSync(process.execPath, ["-e", script, oxc], {
    input: JSON.stringify(sources),
    encoding: "utf8",
  });
  return { parsed: child.status === 0 ? Number(child.stdout) : 0, crashed: child.status !== 0 };
}

describe("the parse gate", { timeout: 60_000 }, () => {
  it.each(DEEP)("does not crash on %s: it is refused with a clean error", (_name, file, source) => {
    expect(isSureToParse(source, file.endsWith(".js"))).toBe(false);
    const result = read(file, source);
    // Where a worker thread's stack cannot be made small (Windows), the child may parse a module
    // that crashes it elsewhere; the reader then takes it whole. Either way the process lives.
    const outcome =
      result instanceof SyntaxError
        ? { refused: result.message.startsWith(file) }
        : { read: result };
    expect([{ refused: true }, { read: { a: "A" } }]).toContainEqual(outcome);
  });

  it("reads in a separate process what it is not sure of, and reads it right", () => {
    const imports = Array.from({ length: 1200 }, (_, at) => `import type a${at} from "./a${at}"`);
    for (const [file, source] of [
      ["en.ts", `#!/usr/bin/env node\n${words('"A"')}`],
      ["en.ts", `${words('"A"')}const ü = 1;\n`],
    ] as const) {
      expect(isSureToParse(source, file.endsWith("x"))).toBe(false);
      expect(read(file, source)).toEqual({ a: "A" });
    }
    // Over the score by its length alone. Where a child's stack cannot be had to try it on
    // (Windows), a file this long is refused instead.
    const long = `${imports.join("\n")}\n${words('"A"')}`;
    expect(isSureToParse(long, false)).toBe(false);
    const outcome = read("en.ts", long);
    expect([{ a: "A" }, "refused"]).toContainEqual(
      outcome instanceof SyntaxError ? "refused" : outcome,
    );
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
    // In a .tsx file, a `<` after a name or a value compares or opens type arguments.
    const tsx = `${words('"A"')}export type T = Record<string, Array<string>>;\nconst b = 1 < 2;\n`;
    expect(isSureToParse(tsx, true)).toBe(true);
    expect(readCatalogFile("en.tsx", tsx).words).toEqual({ a: "A" });
    for (const element of ["const e = <div />;", "if (1) <div />;", "{} <div />;"]) {
      expect(isSureToParse(`${words('"A"')}${element}\n`, true)).toBe(false);
    }
    expect(readCatalogFile("en.ts", source).words).toEqual({
      a: "it's {count, plural, one {# item} other {# items}} – ünïcode",
      b: "x/y",
      c: ["one", "two"],
      d: { e: { f: "deep" } },
    });
  });

  it("is sure only of what parses with a threefold margin on a 1 MB stack", () => {
    // Each construct that costs the stack most per point of score, at the most levels the gate is
    // sure of. Each must parse on a worker thread with the 0.34 MB stack the child parses on.
    const constructs: readonly ((levels: number) => string)[] = [
      (n) => `${"a: if (1) ".repeat(n)};\n`,
      (n) => words(`${"function(){return ".repeat(n)}1${"}".repeat(n)}`),
      (n) => words(`${"`${".repeat(n)}x${"}`".repeat(n)}`),
      (n) => `type X = ${"A<".repeat(n)}1;\n`,
      (n) => `type X = ${"{a:".repeat(n)}A${"}".repeat(n)};\n`,
      (n) => words(`${"[".repeat(n)}${"]".repeat(n)}`),
      (n) => `${"a: ".repeat(n)};\n`,
      (n) => `${"if (1) ".repeat(n)};\n`,
      (n) => `${"do ".repeat(n)};${" while (1);".repeat(n)}\n`,
      (n) => words(`${"a=>".repeat(n)}1`),
      (n) => words(`${"1?1:".repeat(n)}1`),
      (n) => words(`${"a=".repeat(n)}1`),
      (n) => words(`${"new ".repeat(n)}X`),
      (n) => `type X = ${"keyof ".repeat(n)}A;\n`,
      (n) => `${"for (;;) ".repeat(n)};\n`,
      (n) => words(`${"async (".repeat(n)}1${")".repeat(n)}`),
      (n) => `function* g() { ${"yield ".repeat(n)}1 }\n`,
      (n) => `function* g() { ${"yield* ".repeat(n)}1 }\n`,
      (n) => `declare function f(a: any): ${"asserts a is ".repeat(n)}X;\n`,
      (n) => `${"namespace a{".repeat(n)}${"}".repeat(n)}\n`,
    ];
    const deepestSure = constructs.map((construct) => {
      let levels = 1;
      while (isSureToParse(construct(levels + 1), false)) levels++;
      return ["en.ts", construct(levels)];
    });
    // Type arguments in a .tsx file, where the gate reads a `<` after a name as an operator.
    let levels = 1;
    while (isSureToParse(generics(levels + 1), true)) levels++;
    deepestSure.push(["en.tsx", generics(levels)]);
    // In a child process, so that a stack too small for one of them fails this test, not the run.
    const parsed = parsesOnTheChildStack(deepestSure);
    expect(parsed).toEqual({ parsed: constructs.length + 1, crashed: false });
  });

  it("parses in a child that loads nothing from NODE_OPTIONS, and reads large files", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "typedintl-gate-"));
    const noisy = path.join(dir, "noisy.cjs");
    writeFileSync(noisy, 'process.stdout.write("loaded\\n");\nthrow new Error("loaded");\n');
    const before = process.env["NODE_OPTIONS"];
    process.env["NODE_OPTIONS"] = `--require ${JSON.stringify(noisy)}`;
    try {
      expect(read("en.ts", `#!/usr/bin/env node\n${words('"A"')}`)).toEqual({ a: "A" });
    } finally {
      if (before === undefined) delete process.env["NODE_OPTIONS"];
      else process.env["NODE_OPTIONS"] = before;
      rmSync(dir, { recursive: true, force: true });
    }
    // About 40 MB, which the gate is not sure of (an identifier outside ASCII): the child must
    // take it as the parse in-process does.
    const entries = Array.from({ length: 400_000 }, (_, at) => `  k${at}: "${"x".repeat(80)}",`);
    const large = `export default {\n${entries.join("\n")}\n};\nconst \u00FC = 1;\n`;
    expect(isSureToParse(large, false)).toBe(false);
    expect(Object.keys(readCatalogFile("en.ts", large).words)).toHaveLength(400_000);
  });

  // Where raw transfer is missing or fails (Windows CI), no reader can take this, gate or not.
  it.skipIf(process.platform === "win32")(
    "reads a file whose tree as JSON is longer than a string can be, in the child and in-process",
    () => {
      expect(isSureToParse(wideArray, false)).toBe(false);
      expect(readCatalogFile("en.ts", wideArray).words).toEqual({ a: "A" });
    },
  );

  it("refuses a nest after a blind line, on a stack where the child cannot prove it", () => {
    const deep = `${"[".repeat(100_000)}${"]".repeat(100_000)}`;
    const tail = '`;\nexport default { a: "x" };\n';
    // A template value closes on a line the gate cannot read, so the next line is template text:
    // a quote, a comment opener or a backtick there is not code, and may hide the nest.
    const heads: readonly string[] = [
      "const t = `${ 1 / 2 }\n' ` + ",
      'const t = `${ 1 / 2 }\n" ` + ',
      "const t = `${ 1 / 2 }\n/* ` + ",
      "const t = `${ 1 / 2 }\n` + ",
      "const t = `${ { a: 1 / 2 } }\n' ` + ",
      "const t = `${ `${ 1 / 2 }` }\n' ` + ",
    ];
    for (const head of heads) {
      const source = `${head}${deep} + \` '\n\` + \`}${tail}`;
      expect(isSureToParse(source, false, true)).toBe(false);
      // The gate refuses it; were it sure, the parse in this process would crash it.
      const parsed = parseCatalogModule("en.ts", source, undefined, () => false);
      expect(parsed.errors.length).toBeGreaterThan(0);
    }
  });

  // The child starts through a shell that drops the core-dump limit; it must still be the same
  // node on the same small stack, dying of the same signal.
  it.skipIf(process.platform === "win32")(
    "a crashing child still dies of the crash signal, and is refused as before",
    () => {
      const crash = parseCatalogModule("en.ts", words(bang));
      // macOS's crash reporter can hold a crashed child until it is stopped as timed out.
      const expected =
        process.platform === "darwin"
          ? /^(nested too deep to parse safely: the parser crashed on it \(SIG(SEGV|BUS|ABRT|ILL|TRAP)\)|timed out after \d+ s parsing in a separate process)$/u
          : /^nested too deep to parse safely: the parser crashed on it \(SIG(SEGV|BUS|ABRT|ILL|TRAP)\)$/u;
      expect(crash.errors[0]?.message).toMatch(expected);
      // A catalog the small stack holds still parses in the child and is read.
      expect(read("en.ts", `#!/usr/bin/env node\n${words('"A"')}`)).toEqual({ a: "A" });
    },
  );

  it("names why a parse in a child failed", () => {
    const crash = parseCatalogModule("en.ts", words(bang));
    // macOS's crash reporter can hold a crashed child for a minute; the child is then stopped as
    // timed out, and the catalog is still refused.
    expect(crash.errors[0]?.message).toMatch(
      /^(nested too deep to parse safely: the parser crashed on it \((SIG\w+|exit code \d+)\)|could not be checked for nesting that crashes the parser: .+|timed out after \d+ s parsing in a separate process)$/u,
    );
    // Not a crash: the child names the error it stopped on (or, on a slow machine, that it ran out
    // of time on a file this large). Without raw transfer, this file's tree
    // as JSON is longer than a string can be.
    const before = process.env["TYPEDINTL_NO_RAW_TRANSFER"];
    process.env["TYPEDINTL_NO_RAW_TRANSFER"] = "1";
    try {
      const failure = parseCatalogModule("en.ts", wideArray);
      expect(failure.errors[0]?.message).toMatch(
        /^(could not be parsed in a separate process \(exit code 2: .+\)|could not be checked for nesting that crashes the parser: .+|could not be parsed in-process \(.+\)|timed out after \d+ s parsing in a separate process)$/u,
      );
    } finally {
      if (before === undefined) delete process.env["TYPEDINTL_NO_RAW_TRANSFER"];
      else process.env["TYPEDINTL_NO_RAW_TRANSFER"] = before;
    }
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
    for (const d of refused) {
      expect(d.message).toMatch(
        /nested too deep to parse safely|could not be checked for nesting|timed out after \d+ s parsing/u,
      );
    }
  });
});
