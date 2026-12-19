import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  check,
  copyFixture,
  exists,
  findingLines,
  migrate,
  read,
  readRaw,
  removeCopies,
  typeCheck,
} from "./namespaces-harness.js";

afterAll(removeCopies);

const LINE_RE = /:\d+:/u;

/** Finding lines without their line numbers. */
const withoutLine = (lines: readonly string[]): string[] =>
  lines.map((line) => line.replace(LINE_RE, ":"));

/** A migrated copy of `fixture`, with what the first run printed. */
async function migrated(fixture: string) {
  const root = await copyFixture(fixture);
  const first = await migrate(root);
  return { root, first, findings: findingLines(first) };
}

/**
 * The proof a migrated copy needs no hand edit: types, `typedintl check` (errors only where the
 * codemod reported it left code as it was), a second run with nothing new.
 */
async function expectSettled(root: string, findings: readonly string[] = []): Promise<void> {
  expect(await typeCheck(root)).toBe("");
  const checked = await check(root);
  const reported = new Set(findings.map((line) => line.split(":")[0]));
  const errors = checked.stdout
    .split("\n")
    .filter((line) => line.startsWith("ERROR"))
    .map((line) => line.replace(/^ERROR\s+/u, "").split(":")[0]);
  expect(errors.filter((file) => !reported.has(file))).toEqual([]);
  const second = await migrate(root);
  expect(second.stdout).toMatch(/^0 files changed/u);
  // What it reported the first time, and nothing new (lines move by the imports it added).
  expect(withoutLine(findingLines(second))).toEqual(withoutLine(findings));
}

/** The finding of a `preload(locale)` call that names no namespaces. */
const wholePreload = (call: string): string =>
  `${call} loaded the whole locale, and loads nothing under load: namespaces(): pass the namespaces the code after it reads, { namespaces: [<its import>] }`;

/** The barrel of `convert-alias-cleanup` that stays: its importer reads names only. */
const KEPT_BARREL =
  'src/locales/en/index.ts:1: re-exports the main-language file of "common", and it is a namespace now: check every file that imports it from here, which may read plain words';
/** A later run, which converts nothing, does not list it. */
const withoutBarrel = (findings: readonly string[]): string[] =>
  findings.filter((line) => line !== KEPT_BARREL);

describe("migrate --to namespaces review findings", () => {
  it("#3: makes a type-only import of a namespace a value import before reading it as a value", async () => {
    const { root, findings } = await migrated("convert-type-only-import");
    // An exported type of the words is the namespace's now.
    expect(findings).toEqual([
      'src/title.ts:4: uses checkout, the main-language file of "checkout" as plain words, and it is a namespace now: type its words with WordsOf<typeof checkout>',
    ]);
    const title = await read(root, "src/title.ts");
    expect(title).toContain('import checkout from "#locales/checkout";');
    expect(title).not.toContain("import type checkout");
    expect(title).toContain("i18n.intl.t.scope(checkout)");
    await expectSettled(root);
  }, 120_000);

  it("#4: keeps a barrel an alias still imports, and reports an alias it cannot follow", async () => {
    const { root, first, findings } = await migrated("convert-alias-cleanup");
    // Read through the tsconfig path `@/*`: kept.
    expect(await exists(root, "src/locales/en/index.ts")).toBe(true);
    // Maybe read through `~locales/th`, a bundler alias: kept, and the import reported.
    expect(await exists(root, "src/locales/th/index.ts")).toBe(true);
    expect(findings).toEqual([
      'src/bundled.ts:2: imports "~locales/th", which the codemod cannot resolve: it may import src/locales/th/index.ts, so they were left in place',
      KEPT_BARREL,
    ]);
    expect(first.stdout).toMatch(/2 left to review/u);
    expect(await read(root, "src/greet.ts")).toContain('import common from "#locales/common";');
    await expectSettled(root, withoutBarrel(findings));
  }, 120_000);

  it("reads imports from the code, not from comments and strings", async () => {
    const root = await copyFixture("convert-alias-cleanup");
    // Both would keep the Thai barrel, and the string would be reported.
    await writeFile(
      path.join(root, "src/bundled.ts"),
      [
        '// Once: import * as th from "~locales/th";',
        '/** @example import th from "./locales/th/index"; */',
        'export const snippet = `import th from "~locales/th";`;',
        "export const inWords = 'copied from \"~locales/th\"';",
        "",
      ].join("\n"),
    );
    const first = await migrate(root);
    expect(findingLines(first)).toEqual([KEPT_BARREL]);
    expect(await exists(root, "src/locales/th/index.ts")).toBe(false);
    await expectSettled(root);
  }, 120_000);

  it("neither edits nor reports a file git ignores", async () => {
    const root = await copyFixture("convert-deepest-module");
    const built = 'export const built = () => i18n.intl.t.scope("pages.home");\n';
    const files = [".vendor-out/chunk.ts", "src/generated/routes.gen.ts", "lib-out/a.js"];
    for (const file of files) {
      // oxlint-disable-next-line no-await-in-loop -- a few files, in order
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      // oxlint-disable-next-line no-await-in-loop -- a few files, in order
      await writeFile(path.join(root, file), built);
    }
    // It reads a barrel nothing else does, and a setup no one wrote.
    await writeFile(
      path.join(root, "lib-out/setup.ts"),
      'import { defineI18n } from "@typedintl/core";\nimport x from "~app/pages";\nexport const i18n = defineI18n({ messages: {} });\n',
    );
    await writeFile(
      path.join(root, ".gitignore"),
      ".vendor-out/\n*.gen.ts\nlib-out\n!lib-out/a.js\n",
    );
    // Tracked, whatever the patterns say.
    await writeFile(path.join(root, "src/kept.gen.ts"), `import { i18n } from "./i18n";\n${built}`);
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    execFileSync("git", ["add", "--force", "src/kept.gen.ts"], { cwd: root });
    const first = await migrate(root);
    expect(findingLines(first).filter((line) => /out\/|routes\.gen/u.test(line))).toEqual([]);
    for (const file of files) {
      // oxlint-disable-next-line no-await-in-loop -- a few files, in order
      expect(await read(root, file)).toBe(built);
    }
    expect(await read(root, "src/kept.gen.ts")).toContain("scope(home)");
  }, 120_000);

  it.each([
    ["a relative path", "../locales/th", undefined],
    [
      "an alias it cannot follow",
      "~locales/th",
      'src/locales/th/index.ts: left in place: a file git ignores imports "~locales/th", which may be it',
    ],
  ])(
    "keeps a file only an ignored file imports, by %s",
    async (_name, specifier, finding) => {
      const root = await copyFixture("convert-alias-cleanup");
      const generated = `import * as th from "${specifier}";\nexport const routes = [th];\n`;
      await mkdir(path.join(root, "src/generated"));
      await writeFile(path.join(root, "src/generated/routes.ts"), generated);
      await writeFile(path.join(root, ".gitignore"), "src/generated/\n");
      execFileSync("git", ["init", "--quiet"], { cwd: root });
      const first = await migrate(root);
      expect(await exists(root, "src/locales/th/index.ts")).toBe(true);
      expect(await read(root, "src/generated/routes.ts")).toBe(generated);
      expect(findingLines(first)).toEqual(
        finding === undefined ? [KEPT_BARREL] : [finding, KEPT_BARREL],
      );
      await expectSettled(root, withoutBarrel(findingLines(first)));
    },
    120_000,
  );

  it("keeps a whole catalog whose code only mentions the split loader", async () => {
    const root = await copyFixture("convert-alias-cleanup");
    await writeFile(
      path.join(root, "src/i18n.ts"),
      [
        'import { defineI18n } from "@typedintl/core/syntax/icu";',
        'import config from "../typedintl.config";',
        'import * as en from "./locales/en";',
        "",
        '// Not split: `load: splitNamespaces(catalogs)` from "@typedintl/core/split" needs a bundler.',
        "export const i18n = defineI18n({ config, messages: en });",
        "",
      ].join("\n"),
    );
    const first = await migrate(root);
    expect(first.stdout).toMatch(/^0 files changed/u);
    expect(findingLines(first).join("\n")).toContain("keeps a whole catalog");
  }, 120_000);

  it("#5: rewrites scope() of the root translator only, a scoped one's takes a subtree", async () => {
    const { root, findings } = await migrated("convert-scoped-scope");
    expect(findings).toEqual([]);
    const code = await read(root, "src/payment.ts");
    expect(code).toContain("const t = i18n.intl.t.scope(checkout);");
    expect(code).toContain('const card = t.scope("payment");');
    // `payment` is taken by the variable: the import gets another name.
    expect(code).toContain('import paymentMessages from "#locales/payment";');
    expect(code).toContain("const payment = i18n.intl.t.scope(paymentMessages);");
    await expectSettled(root);
  }, 120_000);

  it("#6: converts what it can read and reports the rest, never dropping it silently", async () => {
    const { root, findings } = await migrated("convert-silent-drops");
    const hooks = await read(root, "src/hooks.ts");
    expect(hooks).toContain("react.useTranslations(checkoutMessages)");
    expect(hooks).toContain('useT(checkoutMessages, "payment")');
    expect(hooks).toContain("useWords(commonMessages)");
    expect(await read(root, "src/preload.ts")).toContain(
      'namespaces.preload("en", [checkout, common])',
    );
    const left = await read(root, "src/left/dynamic.ts");
    expect(left).toContain('useTranslations("checkout.payment", ready)');
    // A partly static list: what it reads is rewritten, the rest reported.
    expect(left).toContain('preload("en", [common, `pages.${name}`])');
    expect(findings).toEqual([
      "src/left/dynamic.ts:6: useTranslations(): it takes more than the namespace (ready), which a namespace's import does not: left as it is",
      "src/left/dynamic.ts:7: useTranslations(): its namespace is a template literal with ${…}: pass the namespace's import",
      "src/left/dynamic.ts:8: useTranslations(): its namespace is name, a string parameter: pass the namespace's import",
      "src/left/dynamic.ts:9: useTranslations(): its namespace is a conditional (a namespace is one import, so call it once per branch): pass the namespace's import",
      "src/left/dynamic.ts:14: a namespace list entry is a template literal with ${…}: pass the namespace's import",
    ]);
    await expectSettled(root, findings);
  }, 120_000);

  it("replaces 0.3's check in every language file, and drops the import only it read", async () => {
    const { root, findings } = await migrated("convert-old-checks");
    expect(findings).toEqual([
      // A check of one part of the words: whose check it is takes a reader.
      "src/locales/parts/th.ts:5: still names LocaleShape, 0.3's check of a language file: `satisfies TranslationOf<…>` checks the words now, so remove it by hand",
      // The file's own exported type, not the check.
      'src/locales/common/th.ts:6: uses en, the main-language file of "common" as plain words, and it is a namespace now: type its words with WordsOf<typeof en>',
    ]);
    const th = (namespace: string): Promise<string> => read(root, `src/locales/${namespace}/th.ts`);
    expect(await th("checkout")).toBe(
      [
        'import type { TranslationOf } from "@typedintl/core";',
        'import type checkout from "#locales/checkout";',
        "",
        "// Words of the checkout.",
        "export default {",
        '  title: "ชำระเงิน",',
        '  items: "{count} ชิ้น",',
        "} satisfies TranslationOf<typeof checkout>;",
        "",
      ].join("\n"),
    );
    // `en` is read by something else: its import stays, the check goes.
    const common = await th("common");
    expect(common).toContain('import type en from "./en.js";');
    expect(common).toContain("export type Source = typeof en;");
    expect(common).toContain("} satisfies TranslationOf<typeof common>;");
    // The words in a const, defineMessages() with the old check in it, and both checks together
    // (what an earlier migrate left).
    expect(await th("pages")).toContain(
      '  home: "หน้าแรก",\n} satisfies TranslationOf<typeof pages>;\n\nexport default th;',
    );
    expect(await th("trusted")).toContain("} satisfies TranslationOf<typeof trusted>;");
    expect(await th("payment")).toContain("} satisfies TranslationOf<typeof payment>;");
    for (const namespace of ["checkout", "common", "pages", "payment", "trusted"]) {
      // oxlint-disable-next-line no-await-in-loop -- one file after another
      expect(await th(namespace)).not.toMatch(/LocaleShape|as const/u);
    }
    for (const namespace of ["checkout", "pages", "payment", "trusted"]) {
      // oxlint-disable-next-line no-await-in-loop -- one file after another
      expect(await th(namespace)).not.toContain("./en.js");
    }
    // The const's type, a statement of its own, and the type through a namespace import.
    for (const namespace of ["typed", "stated", "qualified"]) {
      // oxlint-disable-next-line no-await-in-loop -- one file after another
      const code = await th(namespace);
      expect(code).not.toMatch(/LocaleShape|as const|en\.js|core\b(?!")/u);
      expect(code).toContain(`{ title: "ชื่อ" } satisfies TranslationOf<typeof ${namespace}>;`);
    }
    // What is left by hand is listed until it is gone.
    await expectSettled(root, findings.slice(0, 1));
  }, 120_000);

  it("reports every preload(locale) that names no namespaces: it loads nothing any more", async () => {
    const root = await copyFixture("convert-deepest-module");
    await writeFile(
      path.join(root, "src/preload.ts"),
      [
        'import { preload as preloadModule } from "react-dom";',
        'import { i18n as app } from "./i18n";',
        "",
        "declare const router: { preload(to: string): void };",
        "declare const server: { i18n: typeof app };",
        "",
        "export async function start(tag: string, locale: typeof app.defaultLocale) {",
        "  await app.preload(locale);",
        "  await app.preload(app.resolveLocale(tag));",
        '  await app.preload("en", {});',
        "  await server.i18n.preload(locale);",
        '  await app.preload(locale, { namespaces: ["pages.home"] });',
        '  preloadModule("/chart.js", { as: "script" });',
        '  router.preload("/about");',
        "}",
        "",
      ].join("\n"),
    );
    const first = await migrate(root);
    const findings = findingLines(first).filter((line) => line.startsWith("src/preload.ts"));
    expect(withoutLine(findings)).toEqual([
      `src/preload.ts: ${wholePreload("app.preload(locale)")}`,
      `src/preload.ts: ${wholePreload("app.preload(app.resolveLocale(tag))")}`,
      `src/preload.ts: ${wholePreload('app.preload("en", {})')}`,
      `src/preload.ts: ${wholePreload("server.i18n.preload(locale)")}`,
    ]);
    expect(first.stdout).toMatch(/\b4 left to review/u);
    expect(await read(root, "src/preload.ts")).toContain("{ namespaces: [home] }");
    const second = await migrate(root);
    expect(second.stdout).toMatch(/^0 files changed/u);
    expect(findingLines(second)).toHaveLength(4);
  }, 120_000);

  it("reports msg() and <T id> keys of the whole catalog: no namespace form exists", async () => {
    const { root, findings } = await migrated("convert-msg-t");
    expect(findings).toEqual([
      'src/labels.ts:3: msg("checkout.title") names a key of the whole catalog, which namespaces replace, and msg() has no namespace form: translate "title" with a translator of the namespace "checkout" (useTranslations(<its import>)) instead',
      'src/view.tsx:3: <T id="checkout.title"> reads the whole catalog, which namespaces replace, and <T> has no namespace form: render t("title") of a translator of the namespace "checkout" instead',
    ]);
    expect(await read(root, "src/labels.ts")).toContain('msg("checkout.title")');
    await expectSettled(root, findings);
  }, 120_000);
});

describe("migrate --to namespaces review nits", () => {
  it("keeps a byte-order mark first when it adds imports to a file that had none", async () => {
    const { root } = await migrated("convert-nits");
    const thai = await readRaw(root, "src/locales/common/th.ts");
    expect(thai.startsWith('\uFEFFimport type { TranslationOf } from "@typedintl/core";')).toBe(
      true,
    );
    expect(thai.indexOf("\uFEFF", 1)).toBe(-1);
  });

  it("reuses a namespace's alias import, pointed at #locales/*", async () => {
    const { root } = await migrated("convert-nits");
    const greet = await readRaw(root, "src/greet.ts");
    expect(greet.startsWith('\uFEFFimport common from "#locales/common";')).toBe(true);
    expect(greet.match(/from "#locales\/common"/gu)).toHaveLength(1);
    expect(greet).toContain("i18n.intl.t.scope(common)");
  });

  it("reports a key that is a namespace below the parent instead of breaking it", async () => {
    const { root, findings } = await migrated("convert-nits");
    expect(await read(root, "src/home.ts")).toContain('const t = useTranslations("pages");');
    expect(findings).toContain(
      'src/home.ts:5: "pages" holds no words itself (the namespaces are below it), and its keys reach (a key it cannot tell): left as it is',
    );
  });

  it("leaves a file's other lines as they are: \\r\\n for the lines it writes, \\n where it had them", async () => {
    const root = await copyFixture("convert-nits");
    const template = "const banner = `line one\nline two`;\n";
    const lines = [
      'import { i18n } from "./i18n";',
      "",
      template.trimEnd(),
      'export const hello = (): string => i18n.intl.t.scope("common")("hello") + banner;',
      "",
    ];
    const file = path.join(root, "src/banner.ts");
    await mkdir(path.dirname(file), { recursive: true });
    // `\r\n` everywhere but inside the template literal.
    await writeFile(file, lines.join("\r\n"));
    await migrate(root);
    const after = await readRaw(root, "src/banner.ts");
    expect(after).toContain("`line one\nline two`");
    expect(after).toContain(
      'import { i18n } from "./i18n";\r\nimport common from "#locales/common";\r\n',
    );
    expect(after.replace("line one\n", "").replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("edits a JSON config in place: only the removed key goes", async () => {
    const root = await copyFixture("convert-json-catalogs");
    const config = [
      "{",
      '\t"include": ["src/**/*.ts"],',
      '\t"catalogTypes": "src/catalogs.d.ts",',
      '\t"locales": ["en", "th"],',
      '\t"catalogs": "src/locales/{locale}/{namespace}.json"',
      "}",
    ].join("\r\n");
    await writeFile(path.join(root, "typedintl.config.json"), config);
    await migrate(root);
    expect(await readRaw(root, "typedintl.config.json")).toBe(
      [
        "{",
        '\t"include": ["src/**/*.ts"],',
        '\t"locales": ["en", "th"],',
        '\t"catalogs": "src/locales/{locale}/{namespace}.ts"',
        "}",
      ].join("\r\n"),
    );
  });

  it("leaves code that type-checks and a second run with nothing new", async () => {
    const { root, findings } = await migrated("convert-nits");
    // The key that names a namespace below its parent, the type that was the words', and no more.
    expect(findings).toEqual([
      expect.stringContaining("home.ts:"),
      expect.stringContaining("type its words with WordsOf<typeof common>"),
    ]);
    await expectSettled(root, findings.slice(0, 1));
  }, 120_000);
});
