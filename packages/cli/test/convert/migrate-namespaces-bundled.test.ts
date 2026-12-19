import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  check,
  copyFixture,
  migrate,
  read,
  removeCopies,
  typeCheck,
} from "./namespaces-harness.js";

afterAll(removeCopies);

describe("migrate --to namespaces on records of every language's words", () => {
  it("makes them bundledWords(ns), and the namespace bundled", async () => {
    const root = await copyFixture("convert-bundled");
    await rm(path.join(root, "src/notice.ts"));
    const first = await migrate(root);
    expect(first.stderr).toBe("");
    expect(await read(root, "src/locales/fatal/en.ts")).toBe(
      [
        'import { defineMessages } from "@typedintl/core";',
        "",
        "// Shown when nothing else loads.",
        'export default defineMessages({ title: "Something broke", retry: "Try again" }, { bundled: true });',
        "",
      ].join("\n"),
    );
    expect(await read(root, "src/locales/fatal/th.ts")).toContain(
      "satisfies TranslationOf<typeof fatal>;",
    );
    expect(await read(root, "src/locales/checkout/en.ts")).not.toContain("bundled");
    const page = await read(root, "src/error-page.ts");
    expect(page).toContain("const copy = bundledWords(en);");
    expect(page).toContain('import en from "#locales/fatal";');
    expect(page).toContain('import { bundledWords } from "@typedintl/core/namespace";');
    expect(page).not.toContain("fatal/th");
    expect(await read(root, "src/global-error.ts")).toContain("bundledWords(en)[locale].retry");
    const typed = await read(root, "src/checked.ts");
    expect(typed).toContain("const copy = bundledWords(en);");
    expect(typed).toContain("const typed = bundledWords(en);");
    expect(await typeCheck(root)).toBe("");
    const checked = await check(root);
    expect(checked.stdout).toMatch(/: 0 error\(s\)/u);
    expect(checked.stdout).not.toContain("fatal.retry");
    const second = await migrate(root);
    expect(second.stdout).toMatch(/^0 files changed/u);
    expect(second.stderr).toBe("");
  }, 120_000);

  it("leaves a file it cannot convert as it was, whole, and lists it each time", async () => {
    const root = await copyFixture("convert-bundled");
    const before = await read(root, "src/notice.ts");
    const first = await migrate(root);
    expect(first.stderr).toContain("src/notice.ts:2: imports language files by path and was left");
    expect(first.stdout).toMatch(/1 left to review/u);
    expect(await read(root, "src/notice.ts")).toBe(before);
    expect(await read(root, "src/locales/notice/en.ts")).not.toContain("bundled");
    const second = await migrate(root);
    expect(second.stdout).toMatch(/^0 files changed \(0 created, 0 deleted\), 1 left to review$/u);
  }, 120_000);

  it("keeps the option on the main language's file when the default locale changes", async () => {
    const root = await copyFixture("convert-bundled");
    await rm(path.join(root, "src/notice.ts"));
    await migrate(root);
    const config = await read(root, "typedintl.config.ts");
    const swapped = config.replace('["en", "th"]', '["th", "en"]');
    expect(swapped).not.toBe(config);
    await writeFile(path.join(root, "typedintl.config.ts"), swapped);
    await migrate(root);
    expect(await read(root, "src/locales/fatal/th.ts")).toContain("}, { bundled: true });");
    const en = await read(root, "src/locales/fatal/en.ts");
    expect(en).toContain("satisfies TranslationOf<typeof fatal>;");
    expect(en).not.toContain("bundled");
    expect(await read(root, "src/locales/checkout/th.ts")).not.toContain("bundled");
    expect(await typeCheck(root)).toBe("");
    expect((await check(root)).stdout).toMatch(/: 0 error\(s\)/u);
    expect((await migrate(root)).stdout).toMatch(/^0 files changed/u);
  }, 120_000);
});
