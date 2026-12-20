/**
 * The public catalog readers: `loadCatalogs` for a project or a workspace, `readCatalogFile` for
 * one file, and `readIcu`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadCatalogs, readCatalogFile, readIcu } from "../../src/index.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function onDisk(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "typedintl-catalog-api-"));
  temps.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

const catalogModule = (messages: unknown): string =>
  `export default ${JSON.stringify(messages)};\n`;

describe("loadCatalogs", () => {
  it("flattens a project's catalogs to one message per key and locale, the default first", async () => {
    const { projects, messages, errors } = await loadCatalogs({
      sources: createMemorySourceProvider({
        ".typedintlrc.json": JSON.stringify({ catalogs: "locales/{locale}/{namespace}.ts" }),
        "locales/en/home.ts": catalogModule({ title: "Home", nav: { back: "Back" } }),
        "locales/de/home.ts": catalogModule({ title: "Start" }),
        "locales/de/broken.ts": "export default {",
      }),
    });
    expect(projects).toEqual([
      { dir: ".", defaultLocale: "en", locales: ["de", "en"], syntax: "icu" },
    ]);
    expect(
      messages.map((m) => `${m.locale} ${m.namespace} ${m.key}=${m.message} @${m.file}:${m.line}`),
    ).toEqual([
      "en home home.title=Home @locales/en/home.ts:1",
      "en home home.nav.back=Back @locales/en/home.ts:1",
      "de home home.title=Start @locales/de/home.ts:1",
    ]);
    expect(errors.map((error) => error.file)).toEqual(["locales/de/broken.ts"]);
  });

  const workspace = {
    "package.json": JSON.stringify({ name: "root", private: true }),
    "pnpm-workspace.yaml": "packages:\n  - apps/*\n  - packages/*\n",
    "apps/web/package.json": JSON.stringify({ name: "web" }),
    "apps/web/typedintl.config.json": JSON.stringify({ locales: ["en", "th"] }),
    "apps/web/locales/en.ts": catalogModule({ hi: "Hi" }),
    "apps/web/locales/th.ts": catalogModule({ hi: "สวัสดี" }),
    "packages/ui/package.json": JSON.stringify({ name: "ui" }),
    "packages/ui/typedintl.config.json": JSON.stringify({ locales: ["en"] }),
    "packages/ui/locales/en.ts": catalogModule({ ok: "OK" }),
    "packages/none/package.json": JSON.stringify({ name: "none" }),
  };
  const EXPECTED = [
    "apps/web en hi apps/web/locales/en.ts",
    "apps/web th hi apps/web/locales/th.ts",
    "packages/ui en ok packages/ui/locales/en.ts",
  ];

  it("reads every package of a workspace on disk, and only the packages asked for", async () => {
    // One package with a TypeScript config.
    const { "packages/ui/typedintl.config.json": _json, ...rest } = workspace;
    const root = onDisk({
      ...rest,
      "packages/ui/typedintl.config.ts": 'export default { locales: ["en"], syntax: "icu" };\n',
    });
    const { projects, messages } = await loadCatalogs({ cwd: root, workspace: true });
    expect(projects.map((project) => project.dir)).toEqual(["apps/web", "packages/ui"]);
    expect(messages.map((m) => `${m.project} ${m.locale} ${m.key} ${m.file}`)).toEqual(EXPECTED);
    const only = await loadCatalogs({ cwd: root, workspace: true, packages: ["packages/ui"] });
    expect(only.messages.map((m) => m.key)).toEqual(["ok"]);
  });

  it("reads a workspace from the given sources, and refuses a package outside the root", async () => {
    const sources = createMemorySourceProvider(workspace);
    const { messages } = await loadCatalogs({ sources, workspace: true });
    expect(messages.map((m) => `${m.project} ${m.locale} ${m.key} ${m.file}`)).toEqual(EXPECTED);
    await expect(
      loadCatalogs({ sources, workspace: true, packages: ["../elsewhere"] }),
    ).rejects.toThrow('Package "../elsewhere" is outside the workspace root');
  });

  it("throws on an invalid config", async () => {
    await expect(
      loadCatalogs({
        sources: createMemorySourceProvider({ ".typedintlrc.json": '{ "nope": 1 }' }),
      }),
    ).rejects.toThrow('unknown key "nope"');
  });
});

describe("readCatalogFile", () => {
  const MAIN = [
    'import { defineMessages } from "@typedintl/core";',
    "",
    "export default defineMessages(",
    '  { title: "Hi", steps: [{ label: "One" }], "nav.home": "Home", nested: { deep: "Deep" } },',
    "  { bundled: true },",
    ");",
    "",
  ].join("\n");
  const OTHER = [
    'import type { TranslationOf } from "@typedintl/core";',
    'import type checkout from "#locales/checkout";',
    "",
    'export default { title: "Hallo" } satisfies TranslationOf<typeof checkout>;',
    "",
  ].join("\n");

  it("reads a language file's words synchronously, without running it", () => {
    const { words, messages } = readCatalogFile("locales/checkout/en.ts", MAIN);
    expect(words).toEqual({
      title: "Hi",
      steps: [{ label: "One" }],
      "nav.home": "Home",
      nested: { deep: "Deep" },
    });
    expect([...messages]).toEqual([
      ["title", "Hi"],
      ["steps.0.label", "One"],
      ["nav.home", "Home"],
      ["nested.deep", "Deep"],
    ]);
    expect(readCatalogFile("de.ts", OTHER).words).toEqual({ title: "Hallo" });
  });

  it("reads the file from disk, and a JSON file as JSON, anywhere", () => {
    const root = onDisk({
      "service/emails/th.json": JSON.stringify({ subject: { welcome: "ยินดีต้อนรับ" } }),
      "app/locales/checkout/en.ts": MAIN,
    });
    expect(readCatalogFile(path.join(root, "service/emails/th.json")).messages).toEqual(
      new Map([["subject.welcome", "ยินดีต้อนรับ"]]),
    );
    expect(readCatalogFile(path.join(root, "app/locales/checkout/en.ts")).words["title"]).toBe(
      "Hi",
    );
  });

  it("names the file and the place of what it cannot read", () => {
    expect(() => readCatalogFile("en.ts", "export default { a: make() };\n")).toThrow(
      /^en\.ts:1:21: a value typedintl cannot read without running the file \(call /u,
    );
    expect(() => readCatalogFile("en.ts", "export default { a: `x${y}` };\n")).toThrow(
      "en.ts:1:21: a value typedintl cannot read without running the file (template literal with expressions)",
    );
    expect(() => readCatalogFile("en.ts", "export default {\n  a: ;\n")).toThrow(
      /^en\.ts:2:\d+: /u,
    );
    expect(() => readCatalogFile("en.ts", "const words = 1;\n")).toThrow(
      "en.ts: exports no catalog object (export default { ... }, or defineMessages({ ... }))",
    );
    expect(() => readCatalogFile("en.ts", 'export default "Hi";\n')).toThrow(
      "en.ts: exports no catalog object (export default { ... }, or defineMessages({ ... }))",
    );
    expect(() => readCatalogFile("th.json", '{ "a": null }')).toThrow(
      "th.json: a: a value is a string, a list or an object, not null",
    );
    expect(() => readCatalogFile("th.json", "{")).toThrow(/^th\.json: /u);
  });
});

const notWords = (value: string): string => `export default { a: "A", b: ${value} };\n`;

describe("readCatalogFile: only words", () => {
  it("throws on code, values that are not strings, and keys of an object's own machinery", () => {
    for (const [value, what] of [
      ["() => 1", "a function"],
      ["function () {}", "a function"],
      ['class { static { fetch("x"); } }', "a class"],
      ["1", "a number"],
      ["true", "a boolean"],
      ["null", "null"],
    ] as const) {
      expect(() => readCatalogFile("en.ts", notWords(value))).toThrow(
        `en.ts:1:29: ${what}, not words`,
      );
    }
    expect(() => readCatalogFile("en.ts", 'export default { hero() { return "x"; } };\n')).toThrow(
      "en.ts:1:18: a function, not words",
    );
    expect(() => readCatalogFile("en.ts", 'export default { __proto__: { a: "A" } };\n')).toThrow(
      'en.ts:1:18: the key "__proto__" names a part of every object, not a word',
    );
    expect(() =>
      readCatalogFile("en.ts", "const a = { b };\nconst b = { a };\nexport default a;\n"),
    ).toThrow(/^en\.ts:\d+:\d+: a constant that refers to itself/u);
  });

  it("throws on JSON values that are not strings, prototype keys and deep nesting", () => {
    expect(() => readCatalogFile("th.json", '{ "a": 1 }')).toThrow(
      "th.json: a: a value is a string, a list or an object, not number",
    );
    expect(() => readCatalogFile("th.json", '{ "__proto__": { "a": "A" } }')).toThrow(
      'th.json: __proto__: the key "__proto__" names a part of every object, not a word',
    );
    const deep = `${'{"a":'.repeat(100_000)}"x"${"}".repeat(100_000)}`;
    expect(() => readCatalogFile("th.json", deep)).toThrow(SyntaxError);
    expect(() => readCatalogFile("th.json", deep)).toThrow(/^th\.json: /u);
  });

  it("refuses nesting hidden in a template's value or after a regex that holds a quote", () => {
    const levels = 6000;
    const nested = `${"{ a: ".repeat(levels)}"x"${" }".repeat(levels)}`;
    for (const source of [
      `export default { a: \`\${${nested}}\` };\n`,
      `const re = /'/;\nexport default ${nested};\n// '\n`,
      `const re = /[/']/;\nexport default ${nested};\n// '\n`,
    ]) {
      expect(() => readCatalogFile("en.ts", source)).toThrow(/^en\.ts: .*nested/u);
    }
  });

  it("refuses a module nested too deep to parse safely, naming the file", () => {
    const deep = `export default ${"{ a: ".repeat(6000)}"x"${" }".repeat(6000)};\n`;
    expect(() => readCatalogFile("en.ts", deep)).toThrow(/^en\.ts: .*nested/u);
  });
});

describe("readIcu", () => {
  it("reads the arguments, params, tags and visible text, and gives no AST", () => {
    const reading = readIcu(
      "Hi <b>{name}</b>, {n, plural, one {# item} other {# items}} on {d, date, short}",
    );
    expect(reading.args).toEqual([
      { name: "name", kind: "plain" },
      { name: "n", kind: "plural" },
      { name: "d", kind: "date", style: "short" },
    ]);
    expect(reading.params).toEqual(["name", "n", "d"]);
    expect(reading.tags).toEqual(["b"]);
    expect(reading.text).toBe("Hi ,  on\nitem\nitems");
    expect("ast" in reading).toBe(false);
  });

  it("throws a SyntaxError on invalid ICU", () => {
    expect(() => readIcu("{n, plural, one {x}")).toThrow(SyntaxError);
  });
});
