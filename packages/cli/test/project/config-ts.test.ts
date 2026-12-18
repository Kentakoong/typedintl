import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { loadCliConfig, parseCliConfig, safeParseCliConfig } from "../../src/project/config.js";
import {
  createDiskSourceProvider,
  createMemorySourceProvider,
} from "../../src/project/source-provider.js";

// Erasable TypeScript only, like a real `typedintl.config.ts`. The type-only import is stripped,
// so the file loads without `@typedintl/core` installed in the temp dir.
const TS_CONFIG = `import type { TypedintlConfig } from "@typedintl/core/config";
const config = {
  locales: ["de", "en"],
  syntax: "icu",
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
  lazy: ["checkout"],
  errors: { registry: "contract/errors.ts" },
  include: ["src/**/*.tsx"],
} satisfies TypedintlConfig;
export default config;
`;

describe("typedintl.config.ts", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "typedintl-config-ts-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("is importable by this Node.js through built-in type stripping", async () => {
    const disk = createDiskSourceProvider(dir);
    await disk.writeFile("typedintl.config.ts", TS_CONFIG);
    const url = pathToFileURL(path.join(dir, "typedintl.config.ts")).href;
    const output = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const m = await import(${JSON.stringify(url)}); console.log(JSON.stringify(m.default.locales));`,
      ],
      { encoding: "utf8" },
    );
    expect(output.trim()).toBe('["de","en"]');
  });

  it("is preferred over JSON configs and maps onto the CLI config", async () => {
    const disk = createDiskSourceProvider(dir);
    await disk.writeFile("typedintl.config.ts", TS_CONFIG);
    await disk.writeFile("typedintl.config.json", JSON.stringify({ defaultLocale: "fr" }));
    const config = await loadCliConfig(disk);
    expect(config.defaultLocale).toBe("de");
    expect(config.locales).toEqual(["de", "en"]);
    expect(config.catalogs).toEqual(["src/i18n/locales/*/*.ts"]);
    expect(config.exclude).toContain("src/i18n/locales/*/index.ts");
    expect(config.errors).toEqual({ registry: "contract/errors.ts", namespace: "errors" });
    expect(config.include).toEqual(["src/**/*.tsx"]);
    expect(config.syntax).toBe("icu");
  });

  it("drops runtime keys of a module config but rejects unknown rules (CLI-12)", async () => {
    const disk = createDiskSourceProvider(dir);
    await disk.writeFile(
      "typedintl.config.ts",
      `export default { locales: ["en"], messages: {}, persist: { storage: "cookie" } };\n`,
    );
    expect((await loadCliConfig(disk)).locales).toEqual(["en"]);
    await disk.writeFile(
      "typedintl.config.ts",
      `export default { locales: ["en"], rules: { "unused-keys": "off" } };\n`,
    );
    await expect(loadCliConfig(disk)).rejects.toThrow(/unknown rule "unused-keys"/u);
  });

  it("reloads a config rewritten within the same modification time", async () => {
    const disk = createDiskSourceProvider(dir);
    const file = path.join(dir, "typedintl.config.ts");
    // Coarse timestamps or a fast second write: both versions carry the same mtime.
    const sameTime = new Date(1_700_000_000_000);
    await disk.writeFile("typedintl.config.ts", 'export default { locales: ["en"] };\n');
    await utimes(file, sameTime, sameTime);
    expect((await loadCliConfig(disk)).locales).toEqual(["en"]);
    await disk.writeFile("typedintl.config.ts", 'export default { locales: ["en", "de"] };\n');
    await utimes(file, sameTime, sameTime);
    expect((await loadCliConfig(disk)).locales).toEqual(["en", "de"]);
  });

  it("defaults the syntax of a module config to simple, as defineI18n does", async () => {
    const disk = createDiskSourceProvider(dir);
    await disk.writeFile("typedintl.config.ts", 'export default { locales: ["en"] };\n');
    expect((await loadCliConfig(disk)).syntax).toBe("simple");
    expect(parseCliConfig({}).syntax).toBe("icu");
  });

  it("checks catalogs found through the {locale}/{namespace} pattern, skipping barrels", async () => {
    const disk = createDiskSourceProvider(dir);
    await disk.writeFile("typedintl.config.mts", TS_CONFIG.replace('["de", "en"]', '["en", "de"]'));
    await disk.writeFile(
      "src/i18n/locales/en/common.ts",
      'export const common = { title: "Hello", extra: "Only English" } as const;\n',
    );
    await disk.writeFile("src/i18n/locales/en/index.ts", 'export { common } from "./common";\n');
    await disk.writeFile(
      "src/i18n/locales/de/common.ts",
      'export const common = { title: "Hallo" };\n',
    );
    await disk.writeFile("src/App.tsx", 'export const A = () => t("common.title");\n');
    const config = await loadCliConfig(disk);
    expect(config.defaultLocale).toBe("en");
    const result = await checkProject(disk, { ...config, workers: false });
    const rules = result.diagnostics.map(
      (diagnostic) => `${diagnostic.rule}:${diagnostic.key ?? ""}`,
    );
    expect(rules).toContain("missing-key:common.extra");
    expect(result.diagnostics.some((diagnostic) => diagnostic.rule === "invalid-catalog")).toBe(
      false,
    );
  });

  it("explains invalid exports and non-erasable syntax", async () => {
    const disk = createDiskSourceProvider(dir);
    await disk.writeFile("bad.ts", "export default { syntax: 'yaml' };\n");
    await expect(loadCliConfig(disk, "bad.ts")).rejects.toThrow(
      /Invalid config bad\.ts: syntax: expected one of/u,
    );
    await disk.writeFile("throws.mjs", "throw new Error('boom');\n");
    await expect(loadCliConfig(disk, "throws.mjs")).rejects.toThrow(
      /Invalid config throws\.mjs: boom/u,
    );
    await disk.writeFile("value.mjs", "export default 42;\n");
    await expect(loadCliConfig(disk, "value.mjs")).rejects.toThrow(/Invalid config value\.mjs/u);
  });

  it("needs a disk provider", async () => {
    const memory = createMemorySourceProvider({ "typedintl.config.ts": TS_CONFIG });
    await expect(loadCliConfig(memory)).rejects.toThrow(/need a disk source/u);
  });
});

// Inside vitest, `import()` goes through Vite, which also compiles enums; the built CLI runs on
// plain Node, which rejects non-erasable syntax. Needs `pnpm build` first (as nodenext.test.ts).
const bin = fileURLToPath(new URL("../../dist/bin.js", import.meta.url));
describe.skipIf(!existsSync(bin))("typedintl.config.ts under plain Node (built CLI)", () => {
  it("loads the config and explains non-erasable syntax", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "typedintl-config-bin-"));
    try {
      const disk = createDiskSourceProvider(dir);
      await disk.writeFile("typedintl.config.ts", TS_CONFIG);
      await disk.writeFile("src/i18n/locales/de/common.ts", 'export const common = { a: "A" };\n');
      await disk.writeFile("src/i18n/locales/en/common.ts", 'export const common = { a: "A" };\n');
      await disk.writeFile("src/App.tsx", 'export const A = () => t("common.a");\n');
      // The configured registry is a TypeScript module too, imported with type stripping.
      await disk.writeFile(
        "contract/errors.ts",
        'const codes: Record<string, object> = { "auth.locked": { status: 423 } };\n' +
          'export const apiErrors = { name: "api", version: "1.0.0", domains: ["auth"], codes };\n',
      );
      await disk.writeFile(
        "src/i18n/locales/en/errors.ts",
        'export const errors = { auth: { locked: { message: "Locked." } } };\n',
      );
      await disk.writeFile(
        "src/i18n/locales/de/errors.ts",
        'export const errors = { auth: { locked: { message: "Gesperrt." } } };\n',
      );
      const run = (args: readonly string[]) =>
        spawnSync(process.execPath, [bin, "check", "--cwd", dir, ...args], { encoding: "utf8" });
      expect(run(["--format", "json"]).status).toBe(0);
      await disk.writeFile("enum.ts", "enum Mode { A }\nexport default { mode: Mode.A };\n");
      expect(run(["--config", "enum.ts"]).stderr).toMatch(/erasable TypeScript only/u);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("catalogs pattern", () => {
  it("expands the pattern in JSON configs too", () => {
    const config = parseCliConfig({ catalogs: "locales/{locale}.json" });
    expect(config.catalogs).toEqual(["locales/*.json"]);
    expect(config.exclude).not.toContain("locales/index.json");
  });

  it("requires {locale} with {namespace}", () => {
    const result = safeParseCliConfig({ catalogs: "locales/{namespace}.json" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(/needs \{locale\}/u);
    expect(safeParseCliConfig({ catalogs: [{ pattern: "ui/{namespace}.ts" }] }).success).toBe(
      false,
    );
  });

  it("expands namespace-first patterns to folder-path globs", () => {
    const config = parseCliConfig({ catalogs: "locales/{namespace}/{locale}.{json,ts}" });
    expect(config.catalogs).toEqual(["locales/**/*.{json,ts}"]);
    // A namespace folder named `index` (a route's index page) is a namespace, not a barrel.
    expect(config.exclude.some((glob) => glob.includes("index"))).toBe(false);
    expect(config.catalogPatterns?.[0]?.namespaceFirst).toBe(true);
  });

  it("checks namespace-first catalogs and mounted shared ones", async () => {
    const memory = createMemorySourceProvider({
      "apps/web/locales/pages/auth/en.ts":
        'export default { title: "Sign in", extra: "x" } as const;\n',
      "apps/web/locales/pages/auth/th.ts": 'export default { title: "เข้าสู่ระบบ" };\n',
      "apps/web/locales/pages/courses/[courseId]/edit/en.json": '{ "save": "Save" }',
      "apps/web/locales/pages/courses/[courseId]/edit/th.json": '{ "save": "บันทึก" }',
      "packages/ui/locales/button/en.ts": 'export default { ok: "OK" } as const;\n',
      "packages/ui/locales/button/th.ts": 'export default { ok: "ตกลง" };\n',
      "packages/ui/locales/en.ts": 'export default { close: "Close" } as const;\n',
      "packages/ui/locales/th.ts": 'export default { close: "ปิด" };\n',
      "apps/web/src/App.tsx": [
        'export const A = () => t("pages.auth.title");',
        'export const B = () => t("pages.courses.[courseId].edit.save");',
        'export const C = () => t("components.ui.button.ok");',
        'export const D = () => t("components.ui.close");',
        'export const E = () => t("pages.auth.nope");',
        "",
      ].join("\n"),
    });
    const config = parseCliConfig({
      locales: ["en", "th"],
      catalogs: [
        { pattern: "apps/web/locales/{namespace}/{locale}.{ts,json}" },
        { pattern: "packages/ui/locales/{namespace}/{locale}.ts", mount: "components.ui" },
        { pattern: "packages/ui/locales/{locale}.ts", mount: "components.ui" },
      ],
      include: ["apps/web/src/**/*.tsx"],
    });
    const result = await checkProject(memory, { ...config, workers: false });
    const rules = result.diagnostics.map(
      (diagnostic) => `${diagnostic.rule}:${diagnostic.key ?? ""}`,
    );
    expect(rules.toSorted()).toEqual([
      "missing-key:pages.auth.extra",
      "undefined-key:pages.auth.nope",
      "unused-key:pages.auth.extra",
    ]);
  });

  it("checks only the declared locales of a mounted catalog that ships more, index folders included", async () => {
    const memory = createMemorySourceProvider({
      "apps/web/locales/pages/auth/en.ts": 'export default { title: "Sign in" } as const;\n',
      "apps/web/locales/pages/auth/th.ts": 'export default { title: "เข้าสู่ระบบ" };\n',
      "apps/web/locales/pages/index/en.ts": 'export default { hero: "Welcome" } as const;\n',
      "apps/web/locales/pages/index/th.ts": 'export default { hero: "ยินดีต้อนรับ" };\n',
      "packages/ui/locales/button/en.ts": 'export default { ok: "OK" } as const;\n',
      "packages/ui/locales/button/th.ts": 'export default { ok: "ตกลง" };\n',
      "packages/ui/locales/button/de.ts": 'export default { ok: "OK" };\n',
      "packages/ui/locales/button/ja.ts": 'export default { ok: "OK" };\n',
      "apps/web/src/App.tsx": [
        'export const A = () => t("pages.auth.title");',
        'export const B = () => t("components.ui.button.ok");',
        'export const C = () => t("pages.index.hero");',
        "",
      ].join("\n"),
    });
    const config = parseCliConfig({
      locales: ["en", "th"],
      catalogs: [
        { pattern: "apps/web/locales/{namespace}/{locale}.ts" },
        { pattern: "packages/ui/locales/{namespace}/{locale}.ts", mount: "components.ui" },
      ],
      include: ["apps/web/src/**/*.tsx"],
    });
    const result = await checkProject(memory, { ...config, workers: false });
    expect(result.stats.locales).toEqual(["en", "th"]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.rule)).toEqual([]);
  });

  it("a catalogs entry: an empty namespaces list and an unknown key are errors", () => {
    const pattern = "locales/{namespace}/{locale}.ts";
    expect(() => parseCliConfig({ catalogs: [{ pattern, namespaces: [] }] })).toThrow(
      /"too_small"[\s\S]*"namespaces"/u,
    );
    // A misspelt `namespaces` would otherwise be dropped, and every namespace load.
    expect(() => parseCliConfig({ catalogs: [{ pattern, namespace: ["forms"] }] })).toThrow(
      /"unrecognized_keys"[\s\S]*"namespace"/u,
    );
    expect(
      parseCliConfig({ catalogs: [{ pattern, namespaces: ["forms"] }] }).catalogPatterns?.[0]
        ?.namespaces,
    ).toEqual(["forms"]);
  });

  it("keeps glob lists and per-locale maps unchanged", () => {
    expect(parseCliConfig({ catalogs: ["a/**/*.json"] }).catalogs).toEqual(["a/**/*.json"]);
    expect(parseCliConfig({ catalogs: { en: "en.json" } }).catalogs).toEqual({ en: "en.json" });
  });

  it("prefers typedintl.config.json over .typedintlrc.json", async () => {
    const memory = createMemorySourceProvider({
      ".typedintlrc.json": JSON.stringify({ defaultLocale: "rc" }),
      "typedintl.config.json": JSON.stringify({ defaultLocale: "json" }),
    });
    expect((await loadCliConfig(memory)).defaultLocale).toBe("json");
  });
});
