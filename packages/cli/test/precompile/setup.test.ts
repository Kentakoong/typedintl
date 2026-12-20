import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ICU_COMPILED_VERSION } from "@typedintl/core/syntax/icu/runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isExcludedImporter } from "../../src/precompile/redirect.js";
import {
  isUncoveredCatalog,
  loadBuildSetup,
  resolveConfigFile,
} from "../../src/precompile/setup.js";
import { isCatalogModule } from "../../src/precompile/transform.js";

const fixture = fileURLToPath(new URL("../fixtures/vite-app/", import.meta.url));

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
  // The logical path (macOS's tmpdir is behind a symlink; Windows' may be an 8.3 short name).
  tmp = mkdtempSync(path.join(tmpdir(), "typedintl-setup-"));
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

  it("leaves CommonJS catalogs alone and turns precompilation off, loudly", async () => {
    const cjs = write("ws/cjs/locales/en.cjs", 'module.exports = { hi: "Hi {name}" };\n');
    write("ws/cjs/locales/fr.ts", 'export default { hi: "Salut {name}" };\n');
    write("ws/cjs/typedintl.config.json", icuConfig(["locales/*.cjs", "locales/*.ts"]));
    const setup = await loadBuildSetup({}, path.join(tmp, "ws/cjs"));
    expect(setup.precompile).toBe(false);
    expect(setup.warnings.join("\n")).toContain("locales/en.cjs");
    expect(setup.warnings.join("\n")).toContain("CommonJS .cjs module");
    // The transforms skip it: appending ES imports to `module.exports` would break the build.
    expect(isCatalogModule(realpathSync(cjs), setup.config, setup.root, setup.workspaceRoot)).toBe(
      false,
    );
  });

  it("precompiles ../ catalogs that stay inside the workspace root", async () => {
    write("ws/shared/en.ts", 'export const a = { hi: "Hi {name}" };\n');
    write("ws/web/typedintl.config.json", icuConfig(["../shared/*.ts"]));
    const setup = await loadBuildSetup({}, path.join(tmp, "ws/web"));
    expect(setup.workspaceRoot).toBe(realpathSync.native(path.join(tmp, "ws")));
    expect(setup.precompile).toBe(true);
    expect(setup.warnings).toEqual([]);
  });

  it("fails on JSON catalogs the catalogs globs match, naming the way to convert them", async () => {
    write("ws/json/locales/en.ts", 'export default { hi: "Hi {name}" };\n');
    write("ws/json/locales/de.json", '{ "hi": "Hallo {name}" }\n');
    write(
      "ws/json/typedintl.config.json",
      JSON.stringify({ locales: ["en", "de"], syntax: "icu", catalogs: ["locales/*.{ts,json}"] }),
    );
    await expect(loadBuildSetup({}, path.join(tmp, "ws/json"))).rejects.toThrow(
      "locales/de.json is a JSON catalog, which typedintl no longer loads or precompiles. Convert them to TypeScript namespace modules with `typedintl migrate --from json --in locales --in-place`",
    );
  });

  it("fails on JSON catalogs in the simple and i18next syntaxes too", async () => {
    write("ws/json-i18next/locales/en.ts", 'export default { hi: "Hi {{name}}" };\n');
    write("ws/json-i18next/locales/de.json", '{ "hi": "Hallo {{name}}" }\n');
    write(
      "ws/json-i18next/typedintl.config.json",
      JSON.stringify({
        locales: ["en", "de"],
        syntax: "i18next",
        catalogs: ["locales/*.{ts,json}"],
      }),
    );
    await expect(loadBuildSetup({}, path.join(tmp, "ws/json-i18next"))).rejects.toThrow(
      "locales/de.json is a JSON catalog",
    );
  });

  it("ignores JSON that is no catalog, and keeps precompiling", async () => {
    write("ws/json-tooling/locales/en.ts", 'export default { hi: "Hi {name}" };\n');
    write("ws/json-tooling/locales/tsconfig.json", "{}\n");
    write("ws/json-tooling/locales/fixtures/sample.json", '{ "a": 1 }\n');
    write("ws/json-tooling/typedintl.config.json", icuConfig(["locales/**/*.{ts,json}"]));
    const setup = await loadBuildSetup({}, path.join(tmp, "ws/json-tooling"));
    expect(setup.precompile).toBe(true);
    expect(setup.catalogFiles).toEqual([path.join(setup.root, "locales/en.ts")]);
    expect(setup.warnings).toEqual([]);
    // A JSON file added in dev is no catalog either, so it does not turn precompilation off.
    expect(isUncoveredCatalog(path.join(setup.root, "locales/fr.json"), setup)).toBe(false);
  });

  it("a root under a symlinked directory behaves like its real path", async () => {
    write("real-ws/.git/HEAD", "ref: refs/heads/main\n");
    write("real-ws/shared/en.ts", 'export const a = { hi: "Hi {name}" };\n');
    write("real-ws/web/typedintl.config.json", icuConfig(["../shared/*.ts", "locales/*.ts"]));
    write("real-ws/web/locales/fr.ts", 'export const a = { hi: "Salut {name}" };\n');
    symlinkSync(path.join(tmp, "real-ws"), path.join(tmp, "link-ws"));
    const logical = path.join(tmp, "link-ws/web");
    const setup = await loadBuildSetup({ exclude: ["src/admin/**"] }, logical);
    const real = realpathSync.native(logical);
    expect(setup.root).toBe(real);
    expect(setup.workspaceRoot).toBe(path.dirname(real));
    expect(setup.precompile).toBe(true);
    expect(setup.warnings).toEqual([]);
    expect(setup.catalogFiles).toEqual([
      path.join(real, "../shared/en.ts"),
      path.join(real, "locales/fr.ts"),
    ]);
    // Module ids under either path are catalogs; other files are not.
    for (const dir of [logical, real]) {
      expect(
        isCatalogModule(
          path.join(dir, "locales/fr.ts"),
          setup.config,
          setup.root,
          setup.workspaceRoot,
        ),
      ).toBe(true);
      expect(
        isCatalogModule(
          path.join(dir, "../shared/en.ts"),
          setup.config,
          setup.root,
          setup.workspaceRoot,
        ),
      ).toBe(true);
      expect(
        isCatalogModule(
          path.join(dir, "src/app.ts"),
          setup.config,
          setup.root,
          setup.workspaceRoot,
        ),
      ).toBe(false);
      expect(
        isExcludedImporter(path.join(dir, "src/admin/page.ts"), setup.root, setup.exclude),
      ).toBe(true);
      expect(isExcludedImporter(path.join(dir, "src/page.ts"), setup.root, setup.exclude)).toBe(
        false,
      );
      expect(isUncoveredCatalog(path.join(dir, "locales/de.ts"), setup)).toBe(false);
    }
    // A logical root given to the helpers compares by real path too.
    expect(
      isCatalogModule(
        path.join(real, "locales/fr.ts"),
        setup.config,
        logical,
        path.dirname(logical),
      ),
    ).toBe(true);
    expect(isExcludedImporter(path.join(real, "src/admin/page.ts"), logical, setup.exclude)).toBe(
      true,
    );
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
