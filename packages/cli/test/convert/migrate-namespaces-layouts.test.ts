import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  check,
  copyFixture,
  exists,
  migrate,
  read,
  removeCopies,
  typeCheck,
} from "./namespaces-harness.js";

afterAll(removeCopies);

const lines = (...text: string[]): string => `${text.join("\n")}\n`;

/** Migrate a copy of `fixture`, then prove it: types, `typedintl check`, and a no-op second run. */
async function migrated(fixture: string, ...args: string[]) {
  const root = await copyFixture(fixture);
  const first = await migrate(root, ...args);
  return { root, first };
}

async function expectSettled(root: string, ...args: string[]): Promise<void> {
  expect(await typeCheck(root)).toBe("");
  const checked = await check(root);
  expect(checked.stdout).toMatch(/: 0 error\(s\)/u);
  expect(checked.code).toBe(0);
  const second = await migrate(root, ...args);
  expect(second.stdout).toMatch(/^0 files changed \(0 created, 0 deleted\), 0 left to review$/u);
  expect(second.stderr).toBe("");
}

describe("migrate --to namespaces on #93 default-locale imports", () => {
  it("imports namespace-first catalogs through #locales/* and checks the other languages", async () => {
    const { root, first } = await migrated("convert-en-namespace-first");
    expect(first.stderr).toBe("");
    expect(first.stdout).toMatch(/0 left to review/u);
    expect(JSON.parse(await read(root, "package.json"))).toMatchObject({
      imports: { "#locales/*": "./src/locales/*/en.ts" },
    });
    expect(await read(root, "src/checkout.ts")).toContain(
      'import checkout from "#locales/checkout";',
    );
    // The path alias goes too: the namespace has one name.
    expect(await read(root, "src/home.ts")).toContain('import home from "#locales/pages/home";');
    expect(await read(root, "src/locales/checkout/en.ts")).toBe(
      [
        'import { defineMessages } from "@typedintl/core";',
        "",
        'export default defineMessages({ title: "Checkout", pay: "Pay {amount, number}" });',
        "",
      ].join("\n"),
    );
    expect(await read(root, "src/locales/checkout/th.ts")).toBe(
      [
        'import type { TranslationOf } from "@typedintl/core";',
        'import type checkout from "#locales/checkout";',
        "",
        'export default { title: "ชำระเงิน", pay: "จ่าย {amount, number}" } satisfies TranslationOf<typeof checkout>;',
        "",
      ].join("\n"),
    );
    expect(await read(root, "src/locales/pages/home/th.ts")).toContain(
      'import type home from "#locales/pages/home";',
    );
    await expectSettled(root);
  }, 120_000);

  it("imports locale-first catalogs through #locales/*", async () => {
    const { root, first } = await migrated("convert-en-locale-first");
    expect(first.stderr).toBe("");
    expect(JSON.parse(await read(root, "package.json"))).toMatchObject({
      imports: { "#locales/*": "./src/locales/en/*.ts" },
    });
    expect(await read(root, "src/routes/checkout.ts")).toContain(
      'import checkout from "#locales/checkout";',
    );
    expect(await read(root, "src/greet.ts")).toContain('import common from "#locales/common";');
    expect(await read(root, "src/locales/th/common.ts")).toContain(
      "satisfies TranslationOf<typeof common>;",
    );
    expect(await exists(root, "src/locales/en/common.ts")).toBe(true);
    await expectSettled(root);
  }, 120_000);
});

describe("migrate --to namespaces on a workspace", () => {
  it("imports a package's namespaces by its name and exports them", async () => {
    const root = await copyFixture("convert-workspace", [["apps/web", "@acme/ui", "packages/ui"]]);
    const first = await migrate(root, "--workspace");
    // `@acme/ui` had no `exports`: the codemod adds one, and every other path into it stays open.
    expect(first.stderr).toContain(
      'packages/ui/package.json: had no "exports": it has one now, for its namespaces ("./locales/*"), and "./*" keeps every other path into it open',
    );
    expect(first.stderr.split("\n")).toHaveLength(1);
    // Only the members it writes change: the indent and the key order stay.
    const manifest = await read(root, "packages/ui/package.json");
    expect(manifest.replaceAll(/\[\s+("[^\]]*")\s+\]/gu, "[…]")).toBe(
      [
        "{",
        '  "name": "@acme/ui",',
        '  "version": "1.0.0",',
        '  "private": true,',
        '  "type": "module",',
        '  "main": "src/index.ts",',
        '  "imports": {',
        '    "#locales/*": "./locales/*/en.ts"',
        "  },",
        '  "exports": {',
        '    ".": "./src/index.ts",',
        '    "./locales/*": "./locales/*/en.ts",',
        '    "./locales/*.ts": "./locales/*.ts",',
        '    "./locales/*/en": "./locales/*/en.ts",',
        '    "./locales/*/th": "./locales/*/th.ts",',
        '    "./*": […]',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(JSON.parse(await read(root, "apps/web/package.json"))).toMatchObject({
      imports: { "#locales/*": "./src/locales/*/en.ts" },
    });
    const home = await read(root, "apps/web/src/home.ts");
    expect(home).toContain('import button from "@acme/ui/locales/button";');
    expect(home).toContain('import home from "#locales/home";');
    expect(home).toContain("i18n.intl.t.scope(home)");
    expect(await read(root, "packages/ui/src/index.ts")).toContain(
      'import button from "#locales/button";',
    );
    expect(await read(root, "packages/ui/locales/button/en.ts")).toBe(
      [
        'import { defineMessages } from "@typedintl/core";',
        "",
        "// The words of the button.",
        "export default defineMessages({",
        '  save: "Save",',
        '  cancel: "Cancel",',
        "});",
        "",
      ].join("\n"),
    );
    expect(await read(root, "packages/ui/locales/button/th.ts")).toBe(
      [
        'import type { TranslationOf } from "@typedintl/core";',
        'import type button from "#locales/button";',
        "",
        "export default {",
        '  save: "บันทึก",',
        '  cancel: "ยกเลิก",',
        "} satisfies TranslationOf<typeof button>;",
        "",
      ].join("\n"),
    );
    for (const dir of ["apps/web", "packages/ui"]) {
      // oxlint-disable-next-line no-await-in-loop -- one project after the other
      expect(await typeCheck(path.join(root, dir))).toBe("");
    }
    const checked = await check(root, "--workspace");
    expect(checked.stdout).toMatch(/: 0 error\(s\)/u);
    const second = await migrate(root, "--workspace");
    expect(second.stdout).toMatch(/^0 files changed/u);
    expect(second.stderr).toBe("");
  }, 120_000);
});

describe("migrate --to namespaces after the default locale changed", () => {
  it("swaps the main and the checked forms and points #locales/* at the new main language", async () => {
    const { root, first } = await migrated("convert-locale-swap");
    expect(first.stderr).toBe("");
    expect(await read(root, "package.json")).toContain('"#locales/*": "./src/locales/*/th.ts"');
    expect(await read(root, "src/locales/checkout/th.ts")).toBe(
      [
        'import { defineMessages } from "@typedintl/core";',
        "",
        "export default defineMessages({",
        '  title: "ชำระเงิน",',
        '  pay: "จ่าย {amount, number}",',
        "});",
        "",
      ].join("\n"),
    );
    expect(await read(root, "src/locales/checkout/en.ts")).toBe(
      [
        'import type { TranslationOf } from "@typedintl/core";',
        'import type checkout from "#locales/checkout";',
        "",
        'export default { title: "Checkout", pay: "Pay {amount, number}" } satisfies TranslationOf<typeof checkout>;',
        "",
      ].join("\n"),
    );
    await expectSettled(root);
  }, 120_000);

  it("swaps files written in the form before 0.4's release, where every language called defineMessages", async () => {
    const root = await copyFixture("convert-locale-swap");
    await writeFile(
      path.join(root, "src/locales/checkout/th.ts"),
      lines(
        'import { defineMessages, type TranslationOf } from "@typedintl/core";',
        'import type checkout from "#locales/checkout";',
        "",
        'export default defineMessages({ title: "ชำระเงิน", pay: "จ่าย {amount, number}" }) satisfies TranslationOf<typeof checkout>;',
      ),
    );
    const first = await migrate(root);
    expect(first.stderr).toBe("");
    expect(await read(root, "src/locales/checkout/th.ts")).toBe(
      lines(
        'import { defineMessages } from "@typedintl/core";',
        "",
        'export default defineMessages({ title: "ชำระเงิน", pay: "จ่าย {amount, number}" });',
      ),
    );
    expect(await read(root, "src/locales/checkout/en.ts")).toBe(
      lines(
        'import type { TranslationOf } from "@typedintl/core";',
        'import type checkout from "#locales/checkout";',
        "",
        'export default { title: "Checkout", pay: "Pay {amount, number}" } satisfies TranslationOf<typeof checkout>;',
      ),
    );
    await expectSettled(root);
  }, 120_000);

  it("drops defineMessages from another language checked in the form before 0.4's release", async () => {
    const root = await copyFixture("convert-locale-swap");
    // The default locale stays th: en.ts is another language, written as every one was. Plain
    // words keep their literal types only under a check written on them: it moves onto the const.
    await writeFile(
      path.join(root, "src/locales/checkout/th.ts"),
      'import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages({ title: "ชำระเงิน", pay: "จ่าย {amount, number}" });\n',
    );
    await writeFile(
      path.join(root, "src/locales/checkout/en.ts"),
      'import { type TranslationOf, defineMessages } from "@typedintl/core";\nimport type checkout from "#locales/checkout";\n\nconst words = defineMessages({ title: "Checkout", pay: "Pay {amount, number}" });\nexport default words satisfies TranslationOf<typeof checkout>;\n',
    );
    expect((await migrate(root)).stderr).toBe("");
    expect(await read(root, "src/locales/checkout/en.ts")).toBe(
      'import type { TranslationOf } from "@typedintl/core";\nimport type checkout from "#locales/checkout";\n\nconst words = { title: "Checkout", pay: "Pay {amount, number}" } satisfies TranslationOf<typeof checkout>;\nexport default words;\n',
    );
    await expectSettled(root);
  }, 120_000);

  it("makes another language's import of its namespace a type import", async () => {
    const root = await copyFixture("convert-locale-swap");
    // A value import would put the main language's words into this language's words chunk.
    await writeFile(
      path.join(root, "src/locales/checkout/th.ts"),
      'import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages({ title: "ชำระเงิน", pay: "จ่าย {amount, number}" });\n',
    );
    await writeFile(
      path.join(root, "src/locales/checkout/en.ts"),
      'import type { TranslationOf } from "@typedintl/core";\nimport checkout from "#locales/checkout";\n\nexport default { title: "Checkout", pay: "Pay {amount, number}" } satisfies TranslationOf<typeof checkout>;\n',
    );
    expect((await migrate(root)).stderr).toBe("");
    expect(await read(root, "src/locales/checkout/en.ts")).toBe(
      'import type { TranslationOf } from "@typedintl/core";\nimport type checkout from "#locales/checkout";\n\nexport default { title: "Checkout", pay: "Pay {amount, number}" } satisfies TranslationOf<typeof checkout>;\n',
    );
    await expectSettled(root);
  }, 120_000);
});

describe("migrate --to namespaces on JSON catalogs", () => {
  it("turns every JSON catalog into a language file and the pattern into .ts", async () => {
    const { root, first } = await migrated("convert-json-catalogs");
    expect(first.stderr).toBe("");
    for (const file of ["en/common", "th/common", "en/legal", "th/legal"]) {
      // oxlint-disable-next-line no-await-in-loop -- a few files
      expect(await exists(root, `src/locales/${file}.json`)).toBe(false);
    }
    expect(await read(root, "src/locales/en/common.ts")).toBe(
      [
        'import { defineMessages } from "@typedintl/core";',
        "",
        "export default defineMessages({",
        '  hello: "Hello {name}",',
        "  nav: {",
        '    home: "Home"',
        "  }",
        "});",
        "",
      ].join("\n"),
    );
    expect(await read(root, "src/locales/th/common.ts")).toContain(
      'import type common from "#locales/common";',
    );
    expect(await read(root, "src/locales/th/legal.ts")).toContain(
      "satisfies TranslationOf<typeof legal>;",
    );
    // Only the members that change: the 4-space indent and the key order stay.
    expect(await read(root, "typedintl.config.json")).toBe(
      [
        "{",
        '  "locales": ["en", "th"],',
        '  "catalogs": "src/locales/{locale}/{namespace}.ts",',
        '  "include": ["src/**/*.ts"]',
        "}",
        "",
      ].join("\n"),
    );
    expect(await read(root, "src/legal.ts")).toContain('import terms from "#locales/legal";');
    expect(await read(root, "src/greet.ts")).toContain('import common from "#locales/common";');
    expect(await exists(root, "src/catalogs.d.ts")).toBe(false);
    await expectSettled(root);
  }, 120_000);
});
