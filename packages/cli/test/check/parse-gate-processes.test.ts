/**
 * What the parse gate costs in processes, and what it does where a small stack cannot be had: one
 * process start per file and content however a catalog is read, and no trust in a child whose
 * stack is not small.
 */
import type * as ChildProcess from "node:child_process";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { parseCatalogModule } from "../../src/catalog/parse-gate.js";
import { checkProject } from "../../src/check/checker.js";
import { readCatalogFile } from "../../src/index.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof ChildProcess>();
  return { ...original, spawnSync: vi.fn<typeof spawnSync>(original.spawnSync) };
});

const words = (value: string): string => `export default { a: ${value} };\n`;
/** A catalog the gate is not sure of (a name outside ASCII), different for each `tag`. */
const unsure = (tag: string): string => `${words(`"${tag}"`)}const \u00FC = 1;\n`;
const bang = `${"!".repeat(70_000)}1`;

const noSmallStack = (): boolean => false;
const honoured = (): boolean => true;

const starts = (): number => vi.mocked(spawnSync).mock.calls.length;
const reset = (): void => {
  vi.mocked(spawnSync).mockClear();
};

describe("the parse gate's processes", { timeout: 60_000 }, () => {
  // Where the small stack is not honoured (Windows), these files are not tried in a child at all.
  it.skipIf(process.platform === "win32")(
    "starts one process per file and content, however a reader reads",
    async () => {
      reset();
      const source = unsure("one");
      parseCatalogModule("en.ts", source);
      expect(readCatalogFile("en.ts", source).words).toEqual({ a: "one" });
      expect(starts()).toBe(1);
      // Another file, or another content, is another start.
      parseCatalogModule("en.tsx", source);
      expect(starts()).toBe(2);
      parseCatalogModule("en.ts", unsure("two"));
      expect(starts()).toBe(3);
      // A catalog checked end to end: read for its words, and for the locale rules.
      reset();
      const catalog = unsure("three");
      await checkProject(
        createMemorySourceProvider({
          "package.json": "{}",
          "src/locales/x/en.ts": catalog,
          "src/locales/x/th.ts": unsure("four"),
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
      // The catalogs the gate is not sure of are tried together, in one process.
      expect(starts()).toBe(1);
    },
  );

  it("does not trust a child whose stack is not small", () => {
    reset();
    // What the gate is not sure of, nested past what in-process parsing may take: refused, with
    // no process started, and the reason named.
    const refused = parseCatalogModule("en.ts", words(bang), undefined, noSmallStack);
    expect(refused.errors[0]?.message).toMatch(/no small stack/u);
    for (const deep of [
      words(`${"new\u00A0".repeat(60_000)}X`),
      words(`${String.raw`n\u0065w `.repeat(60_000)}X`),
      `// x\r${words(bang)}`,
      // What opens a comment the parser reads to the line's end, hiding a backtick from a reader
      // that does not know it.
      `#!\`\n${words(bang)}//\`\n`,
      `1 <!-- \`\n${words(bang)}<!-- \`\n`,
      `\n--> \`\n${words(bang)}--> \`\n`,
      `if (1) /"/;\nexport default ${'{a:"}",b:'.repeat(6000)}"x"${"}".repeat(6000)};\n`,
      // Closers in a comment cannot close what the gate counts.
      `${words('"A"')}const \u00FC = 1;\n/* ${"]".repeat(9000)} */\n${"[".repeat(900)}${"]".repeat(900)};\n`,
      `${words('"A"')}const \u00FC = [${"[".repeat(5000)}${"]".repeat(5000)}];\n`,
    ]) {
      const result = parseCatalogModule("en.ts", deep, undefined, noSmallStack);
      expect(result.errors).toHaveLength(1);
    }
    expect(starts()).toBe(0);
    // Not deep: parsed in-process as it would be without the gate.
    for (const file of ["en.ts", "en.tsx"]) {
      const shallow = parseCatalogModule(file, unsure("shallow"), undefined, noSmallStack);
      expect(shallow.errors).toEqual([]);
    }
    // A blind line that opens what runs past its end must not hide the nest after it.
    const nest = `${"[".repeat(100_000)}${"]".repeat(100_000)}`;
    for (const hidden of [
      // A template opened on the line, with a quote and a `${` in its text.
      `const r = 1 / 2, t = \`\n' \${ ${nest} } '\n\`;\nexport default { a: "x" };\n`,
      // A block comment, with a backtick in it that swallows the code after it.
      `const r = 1 / 2; /*\n\` */ const d = ${nest}; /* \`\n*/\nexport default { a: "x" };\n`,
      // A string continued past the line.
      `const r = 1 / 2, s = 'a \\\nb' + ${nest} + 'c \\\n';\nexport default { a: "x" };\n`,
    ]) {
      expect(parseCatalogModule("en.ts", hidden, undefined, noSmallStack).errors).toHaveLength(1);
    }
    // Shallow, and not read exactly: parsed in-process, as people write them.
    for (const [file, source] of [
      ["en.ts", `${words('"A"')}const re = /[\\])}"'\`]+/;\n`],
      ["en.ts", `#!/usr/bin/env node\n${words('"A"')}`],
      ["en.ts", `${words('"A"')}const \\u0061b = 1;\nconst \u00FC\u00E9 = 1;\n`],
      ["en.ts", `${words('"A"')}const s = "a\\\nb";\n`],
      ["en.tsx", `${words('"A"')}const e = <div>don't</div>;\n`],
      ["en.ts", `/* ${"-".repeat(33_000)} */\n${words('"A"')}const \u00FC = 1;\n`],
    ] as const) {
      const shallow = parseCatalogModule(file, source, undefined, noSmallStack);
      expect(shallow.errors).toEqual([]);
    }
    // What the gate is sure of is not asked.
    const sure = parseCatalogModule("en.ts", words('"A"'), undefined, () => {
      throw new Error("asked");
    });
    expect(sure.errors).toEqual([]);
    expect(starts()).toBe(0);
  });

  it("tries a file in a child where the small stack is honoured", () => {
    reset();
    expect(parseCatalogModule("en.ts", unsure("honoured"), undefined, honoured).errors).toEqual([]);
    expect(starts()).toBe(1);
  });

  it("turns a parser failure that is no parse error into a refused catalog", () => {
    // Without raw transfer a tree too large for a string cannot be handed back (Windows).
    const result = parseCatalogModule("en.ts", words('"A"'), () => {
      throw new Error("Failed to convert rust `String` into napi `string`");
    });
    expect(result.errors).toEqual([
      {
        message:
          "could not be parsed in-process (Failed to convert rust `String` into napi `string`)",
        labels: [],
      },
    ]);
  });
});
