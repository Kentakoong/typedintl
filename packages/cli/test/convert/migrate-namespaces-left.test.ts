import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { copyFixture, findingLines, migrate, removeCopies } from "./namespaces-harness.js";

// What the run cannot rewrite is listed under "left to review", by file and line: a main-language
// file read as plain words (its default export is a namespace now, and nothing fails until it runs),
// a name or a path that moved, a JSON catalog left in two copies.

afterAll(removeCopies);

/** A copy of the one-app fixture (namespaces `checkout`, `common`) with `files` added. */
async function appWith(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await copyFixture("convert-type-only-import");
  for (const [file, code] of Object.entries({ "src/title.ts": "export {};\n", ...files })) {
    const target = path.join(root, file);
    // oxlint-disable-next-line no-await-in-loop -- A few files, in order.
    await mkdir(path.dirname(target), { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- A few files, in order.
    await writeFile(target, code);
  }
  return root;
}

const MAIN = "./locales/checkout/en";
const value = (name: string): string =>
  `the main-language file of "checkout" as plain words, and it is a namespace now: read its words with defaultWords(${name}), or every language's with bundledWords(${name}) (its main-language file then has defineMessages(words, { bundled: true }))`;
const type = (name: string): string =>
  `the main-language file of "checkout" as plain words, and it is a namespace now: type its words with WordsOf<typeof ${name}>`;

describe("migrate --to namespaces lists what reads a main-language file as plain words", () => {
  it.each([
    ["a test's expectation", `import en from "${MAIN}";\nexpect(readWords()).toEqual(en);\n`, "en"],
    ["a message", `import en from "${MAIN}";\nexport const title = en.title;\n`, "en"],
    [
      "a helper that takes anything",
      `import en from "${MAIN}";\nconst words: unknown = en;\nexport const all = words;\n`,
      "en",
    ],
    ["a spread", `import en from "${MAIN}";\nprint({ ...en });\n`, "en"],
    ["a renamed const", `import en from "${MAIN}";\nconst words = en;\nprint(words);\n`, "words"],
    [
      "a namespace object",
      `import * as en from "${MAIN}";\nexport const title = en.default.title;\n`,
      "en",
    ],
  ])(
    "%s",
    async (_name, code, name) => {
      const root = await appWith({ "src/read.test.ts": code });
      const line = code.split("\n").findIndex((text, at) => at > 0 && text.includes(name));
      const at = name === "words" ? line + 2 : line + 1;
      expect(findingLines(await migrate(root))).toEqual([
        `src/read.test.ts:${at}: uses ${name}, ${value(name)}`,
      ]);
      // A namespace someone wrote: not asked about again.
      expect(findingLines(await migrate(root))).toEqual([]);
    },
    60_000,
  );

  it("import(), require() and the words' type", async () => {
    const root = await appWith({
      "src/read.ts": [
        `import type en from "${MAIN}";`,
        "export type Words = typeof en;",
        `export const later = () => import("${MAIN}");`,
        `export const now = () => require("${MAIN}");`,
        "",
      ].join("\n"),
    });
    expect(findingLines(await migrate(root))).toEqual([
      `src/read.ts:2: uses en, ${type("en")}`,
      `src/read.ts:3: imports ${value("ns")}`,
      `src/read.ts:4: imports ${value("ns")}`,
    ]);
  }, 60_000);

  it("through a barrel, in a file outside the project's include", async () => {
    const root = await appWith({
      "src/words.ts": `export { default as checkout } from "${MAIN}";\n`,
      "src/all.ts": 'export * from "./words";\n',
      "tools/a.mjs":
        'import * as all from "../src/all";\nimport { checkout as words } from "../src/words";\nconsole.log(all.checkout.title, Object.keys(all), words);\n',
    });
    expect(findingLines(await migrate(root))).toEqual([
      `tools/a.mjs:3: uses all.checkout, ${value("all.checkout")}`,
      `tools/a.mjs:3: uses words, ${value("words")}`,
    ]);
  }, 60_000);

  it("not where a namespace goes, nor a name of its own", async () => {
    const root = await appWith({
      "src/use.ts": [
        'import type { TranslationOf } from "@typedintl/core";',
        'import { useTranslations as useT } from "@typedintl/core/providers/react";',
        'import { i18n } from "./i18n";',
        `import en from "${MAIN}";`,
        "const ns = en;",
        "export const a = () => [useT(en), i18n.intl.t.scope(ns), i18n.preload('th', { namespaces: [en] })];",
        "export const b = (en: { title: string }) => en.title;",
        "export const c = () => { const en = { title: 1 }; return en.title; };",
        "export type Words = TranslationOf<typeof en>;",
        "export const d = { en: 1 }.en;",
        "",
      ].join("\n"),
    });
    expect(findingLines(await migrate(root))).toEqual([]);
  }, 60_000);

  it("nothing of a file git ignores", async () => {
    const root = await appWith({
      "src/generated/read.ts": `import en from "../locales/checkout/en";\nexport const title = en.title;\n`,
      ".gitignore": "src/generated/\n",
    });
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    expect(findingLines(await migrate(root))).toEqual([]);
  }, 60_000);
});

/** A JSON app: two namespaces, with `files` beside them. */
async function jsonApp(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await appWith({
    "typedintl.config.ts": [
      'import { defineConfig } from "@typedintl/core/config";',
      'export default defineConfig({ locales: ["en", "th"], syntax: "icu", catalogs: "src/locales/{namespace}/{locale}.json", include: ["src/**/*.ts"] });',
      "",
    ].join("\n"),
    "src/locales/notice/en.json": '{ "title": "Notice" }\n',
    "src/locales/notice/th.json": '{ "title": "ประกาศ" }\n',
    ...files,
  });
  return root;
}

const LEFT = "left next to";

describe("migrate --to namespaces and a JSON catalog something still imports", () => {
  it("says it is left in two copies, on every run until it goes", async () => {
    const root = await jsonApp({
      "src/print.ts": [
        'import en from "./locales/notice/en.json";',
        'import th from "./locales/notice/th.json";',
        'export const title = (locale: string) => (locale === "th" ? th : en).title;',
        "",
      ].join("\n"),
    });
    const left = ["en", "th"].map(
      (locale) =>
        `src/locales/notice/${locale}.json: ${LEFT} ${locale}.ts, which has its words now, so an edit to one misses the other: src/print.ts still imports it`,
    );
    const reads: unknown = expect.stringContaining(
      "src/print.ts:1: imports language files by path",
    );
    expect(findingLines(await migrate(root))).toEqual([reads, ...left]);
    expect(findingLines(await migrate(root))).toEqual(left);
    await writeFile(path.join(root, "src/print.ts"), "export {};\n");
    expect(findingLines(await migrate(root))).toEqual(
      left.map((line) =>
        line.replace(
          "src/print.ts still imports it",
          "nothing the codemod reads imports it: delete it",
        ),
      ),
    );
  }, 60_000);
});
