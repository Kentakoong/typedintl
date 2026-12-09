import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ICU_COMPILED_VERSION } from "@typedintl/core/syntax/icu/runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isUncoveredCatalog,
  loadBuildSetup,
  resolveConfigFile,
} from "../../src/precompile/setup.js";

const fixture = fileURLToPath(new URL("../fixtures/vite-app/", import.meta.url));
const cliDist = fileURLToPath(new URL("../../dist/index.js", import.meta.url));

let tmp = "";

function write(rel: string, content: string): string {
  const file = path.join(tmp, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

const icuConfig = (catalogs: readonly string[]): string =>
  `${JSON.stringify({ locales: ["en"], syntax: "icu", catalogs })}\n`;

beforeAll(() => {
  // .native expands Windows 8.3 short names (RUNNER~1), as the setup's own realpath does.
  tmp = realpathSync.native(mkdtempSync(path.join(tmpdir(), "typedintl-setup-")));
  mkdirSync(path.join(tmp, "ws/.git"), { recursive: true }); // the workspace root marker
});
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("loadBuildSetup", () => {
  it("precompiles with the app's own typedintl and finds the config file", async () => {
    const setup = await loadBuildSetup({}, fixture);
    expect(setup.precompile).toBe(true);
    expect(setup.compiler.version).toBe(ICU_COMPILED_VERSION);
    expect(setup.compiler.parse("Hi {name}")).toBeTypeOf("object");
    expect(setup.parserImport).toMatch(/syntax\/icu\/index\.js$/u);
    expect(setup.configFile).toBe(path.join(fixture, "typedintl.config.json"));
    expect(path.relative(setup.workspaceRoot, realpathSync(fixture)).startsWith("..")).toBe(false);
    expect(setup.warnings).toEqual([]);
  });

  it("turns precompilation off, loudly, for a catalog outside the workspace root", async () => {
    write("outside/en.ts", 'export const a = { hi: "Hi {name}" };\n');
    write("ws/app/typedintl.config.json", icuConfig(["../../outside/*.ts"]));
    const setup = await loadBuildSetup({}, path.join(tmp, "ws/app"));
    expect(setup.precompile).toBe(false);
    expect(setup.warnings.join("\n")).toContain("../../outside/en.ts");
    expect(setup.warnings.join("\n")).toContain("Precompilation is OFF");
  });

  it("precompiles ../ catalogs that stay inside the workspace root", async () => {
    write("ws/shared/en.ts", 'export const a = { hi: "Hi {name}" };\n');
    write("ws/web/typedintl.config.json", icuConfig(["../shared/*.ts"]));
    const setup = await loadBuildSetup({}, path.join(tmp, "ws/web"));
    expect(setup.workspaceRoot).toBe(path.join(tmp, "ws"));
    expect(setup.precompile).toBe(true);
    expect(setup.warnings).toEqual([]);
  });

  it("fails clearly when the app's typedintl cannot read precompiled messages", async () => {
    write("ws/old/typedintl.config.json", icuConfig(["locales/*.ts"]));
    write(
      "ws/old/node_modules/@typedintl/core/package.json",
      JSON.stringify({
        name: "typedintl",
        type: "module",
        exports: { "./syntax/icu": "./icu.js", "./syntax/icu/runtime": "./runtime.js" },
      }),
    );
    write(
      "ws/old/node_modules/@typedintl/core/icu.js",
      "export function parseICU() { return {}; }\n",
    );
    write("ws/old/node_modules/@typedintl/core/runtime.js", "export const other = 1;\n");
    await expect(loadBuildSetup({}, path.join(tmp, "ws/old"))).rejects.toThrow(
      "cannot read precompiled ICU messages",
    );
    const off = await loadBuildSetup({ precompile: false }, path.join(tmp, "ws/old"));
    expect(off.precompile).toBe(false);
  });

  it("reports skipped directories through its warnings", async () => {
    mkdirSync(path.join(tmp, "elsewhere"), { recursive: true });
    write("elsewhere/en.ts", 'export const a = { hi: "Hi" };\n');
    write("ws/linked/typedintl.config.json", icuConfig(["locales/**/*.ts"]));
    mkdirSync(path.join(tmp, "ws/linked/locales"), { recursive: true });
    symlinkSync(path.join(tmp, "elsewhere"), path.join(tmp, "ws/linked/locales/link"));
    const setup = await loadBuildSetup({ precompile: false }, path.join(tmp, "ws/linked"));
    expect(setup.warnings.join("\n")).toContain("locales/link");
  });
});

describe("setup helpers", () => {
  it("resolves the config file like the CLI", () => {
    expect(resolveConfigFile(fixture)).toBe(path.join(fixture, "typedintl.config.json"));
    expect(resolveConfigFile(fixture, "custom.ts")).toBe(path.join(fixture, "custom.ts"));
    expect(resolveConfigFile(tmp)).toBeUndefined();
  });

  it("flags catalogs added in dev that the transforms cannot cover", async () => {
    const setup = await loadBuildSetup({}, fixture);
    const locales = path.join(fixture, "src/i18n/locales/de");
    expect(isUncoveredCatalog(path.join(locales, "new.ts"), setup)).toBe(false);
    expect(isUncoveredCatalog(path.join(fixture, "src/other.yaml"), setup)).toBe(false);
    const anyFile = { ...setup, config: { ...setup.config, catalogs: ["src/i18n/locales/*/*"] } };
    expect(isUncoveredCatalog(path.join(locales, "new.yaml"), anyFile)).toBe(true);
  });
});

describe.skipIf(!existsSync(cliDist))("without typedintl installed", () => {
  it("wraps the resolution error of the fallback's parser import", () => {
    const bare = path.join(tmp, "bare");
    mkdirSync(bare, { recursive: true });
    const script = `
      import { transformCatalogModule } from ${JSON.stringify(pathToFileURL(cliDist).href)};
      const config = { syntax: "icu", catalogs: ["*.ts"], exclude: [] };
      try {
        transformCatalogModule({ code: "export const a = globalThis.x;\\n", id: ${JSON.stringify(path.join(bare, "a.ts"))}, config, root: ${JSON.stringify(bare)} });
        console.log("no error");
      } catch (error) { console.log(error.message); }`;
    const { NODE_PATH: _ignored, ...env } = process.env;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      env,
      encoding: "utf8",
    });
    expect(out).toContain('Cannot resolve "@typedintl/core/syntax/icu"');
  });
});
