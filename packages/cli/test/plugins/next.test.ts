import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import typedintlLoader, {
  type TypedintlLoaderContext,
  type TypedintlLoaderOptions,
} from "../../src/plugins/next-loader.js";
import { withTypedintl } from "../../src/plugins/next.js";

const fixture = fileURLToPath(new URL("../fixtures/vite-app/", import.meta.url));
const deHome = path.join(fixture, "src/i18n/locales/de/home.ts");

interface LoaderRun {
  readonly error: Error | null;
  readonly content: string | undefined;
  readonly map: object | undefined;
  readonly warnings: readonly Error[];
}

/** Whether `text` holds a raw C0 or C1 control character. */
function isRaw(text: string | undefined): boolean {
  const value = text ?? "";
  for (let index = 0; index < value.length; index++) {
    const code = value.codePointAt(index) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/** Run the loader against a minimal webpack loader context. */
function runLoader(
  resourcePath: string,
  source: string,
  register = true,
  extra: Partial<TypedintlLoaderOptions> & { readonly resourceQuery?: string } = {},
): Promise<LoaderRun> {
  return new Promise((resolve) => {
    const warnings: Error[] = [];
    const { resourceQuery, ...rest } = extra;
    const options: TypedintlLoaderOptions = { root: fixture, register, ...rest };
    const context: TypedintlLoaderContext = {
      resourcePath,
      resourceQuery,
      getOptions: () => options,
      emitWarning: (warning) => {
        warnings.push(warning);
      },
      async: () => (error, content, map) => {
        resolve({ error, content, map, warnings });
      },
    };
    typedintlLoader.call(context, source, undefined);
  });
}

describe("next loader", () => {
  it("appends the registration to catalog modules, with a source map", async () => {
    const source = 'export const home = { title: "Hallo {name}" };\n';
    const run = await runLoader(deHome, source);
    expect(run.error).toBeNull();
    expect(run.content?.startsWith(source)).toBe(true);
    expect(run.content).toContain('__typedintl_registerCompiled(["Hallo {name}",[');
    // Source maps list POSIX paths on every platform.
    expect(run.map).toMatchObject({ sources: [deHome.replaceAll("\\", "/")] });
  });

  it("passes other modules through unchanged", async () => {
    const source = 'export const x = "{a}";\n';
    const run = await runLoader(path.join(fixture, "src/entry.ts"), source);
    expect([run.error, run.content, run.map]).toEqual([null, source, undefined]);
  });

  it("marks a static default export trusted and fails the module on an unsafe key", async () => {
    const trusted = await runLoader(
      deHome,
      'export default { home: { title: "Hallo {name}" } };\n',
    );
    expect(trusted.content).toContain("__typedintl_trustedCatalog(__typedintl_default);");
    const poisoned = await runLoader(
      deHome,
      'export default {\n  home: { ["__proto__"]: "x" },\n};\n',
    );
    expect(poisoned.error?.message).toContain(
      'Unsafe catalog key "__proto__" at src/i18n/locales/de/home.ts:2:12',
    );
  });

  it("fails the module on an invalid ICU message, with its location", async () => {
    const run = await runLoader(deHome, 'export const home = {\n  title: "Hallo {name",\n};\n');
    expect(run.error?.message).toContain("src/i18n/locales/de/home.ts:2:10");
  });

  it("emits a warning for a module it cannot resolve statically", async () => {
    const run = await runLoader(deHome, "export const home = { title: globalThis.x };\n");
    expect(run.error).toBeNull();
    expect(run.warnings[0]?.message).toContain("cannot be precompiled statically");
    expect(run.content).toContain("__typedintl_parseICU");
  });

  it("escapes terminal control sequences of file names and messages in warnings and errors", async () => {
    // ESC starts an ANSI/OSC sequence (here a hyperlink and a colour), BEL ends it.
    const evil = path.join(fixture, "src/i18n/locales/de", "x\u001B]8;;evil\u0007\u001B[31m.ts");
    const warned = await runLoader(evil, "export const home = { title: globalThis.x };\n");
    expect(warned.warnings.length).toBeGreaterThan(0);
    for (const warning of warned.warnings) {
      expect(isRaw(warning.message)).toBe(false);
      expect(warning.message).toContain("x\\u001B]8;;evil\\u0007\\u001B[31m.ts");
    }
    const failed = await runLoader(
      evil,
      'export const home = { title: "{n, plural, \\u001B[2J" };\n',
    );
    expect(failed.error?.message).toContain("\\u001B[31m.ts");
    expect(isRaw(failed.error?.message)).toBe(false);
  });

  it("only validates and marks when register is false", async () => {
    const source = 'export const home = { title: "Hallo {name}" };\n';
    const run = await runLoader(deHome, source, false);
    expect(run.content).toContain("__typedintl_trustedCatalog(home)");
    expect(run.content).not.toContain("registerCompiled");
    const dynamic = "export const home = makeHome();\n";
    expect((await runLoader(deHome, dynamic, false)).content).toBe(dynamic);
  });
});

/** Read a nested property of an untyped config without assertions. */
const get = (value: unknown, ...keys: readonly (string | number)[]): unknown =>
  keys.reduce<unknown>(
    (current, key) =>
      typeof current === "object" && current !== null ? Reflect.get(current, key) : undefined,
    value,
  );

interface WebpackTestConfig {
  module: {
    rules: {
      test: (file: string) => boolean;
      enforce: string;
      use: { loader: string; options: unknown }[];
    }[];
  };
  resolve: { alias: Record<string, string> };
}

describe("withTypedintl", () => {
  const ctx = { defaultConfig: {} };

  it("adds a webpack pre-loader for catalogs and an exact alias, keeping the user's webpack()", async () => {
    let userCalled = false;
    const make = withTypedintl(
      {
        reactStrictMode: true,
        webpack: (config: { resolve: { alias: Record<string, string> } }) => {
          userCalled = true;
          config.resolve.alias["mine"] = "x";
          return config;
        },
      },
      { root: fixture },
    );
    const config = await make("phase-production-build", ctx);
    expect(config.reactStrictMode).toBe(true);
    const webpackConfig: WebpackTestConfig = { module: { rules: [] }, resolve: { alias: {} } };
    const webpack = get(config, "webpack");
    if (typeof webpack !== "function") throw new TypeError("webpack() is missing");
    Reflect.apply(webpack, undefined, [webpackConfig, { isServer: false }]);
    expect(userCalled).toBe(true);
    expect(webpackConfig.resolve.alias).toEqual({
      mine: "x",
      "@typedintl/core/syntax/icu$": "@typedintl/core/syntax/icu/precompiled",
    });
    const [rule] = webpackConfig.module.rules;
    expect(rule?.enforce).toBe("pre");
    expect(rule?.test(deHome)).toBe(true);
    expect(rule?.test(path.join(fixture, "src/entry.ts"))).toBe(false);
    expect(rule?.use[0]?.loader).toMatch(/next-loader\.[jt]s$/u);
    expect(rule?.use[0]?.options).toEqual({ root: fixture.replace(/[/\\]$/u, ""), register: true });
  });

  it("marks the dev server for typedintl's development checks, and only the dev server", async () => {
    const make = withTypedintl(
      { compiler: { define: { MINE: "x" }, removeConsole: false } },
      { root: fixture },
    );
    const dev = await make("phase-development-server", ctx);
    expect(get(dev, "compiler")).toEqual({
      define: { MINE: "x", __TYPEDINTL_DEV__: true },
      removeConsole: false,
    });
    const build = await make("phase-production-build", ctx);
    expect(get(build, "compiler")).toEqual({ define: { MINE: "x" }, removeConsole: false });
    expect(
      get(await withTypedintl({}, { root: fixture })("phase-production-build", ctx), "compiler"),
    ).toBeUndefined();
  });

  it("adds a Turbopack rule (JSON options, path condition) and an exact resolveAlias", async () => {
    const make = withTypedintl(
      {
        turbopack: { rules: { "*": { loaders: ["other-loader"] } }, resolveAlias: { a: "b" } },
      },
      { root: fixture },
    );
    const config = await make("phase-development-server", ctx);
    expect(get(config, "turbopack", "resolveAlias")).toEqual({
      a: "b",
      "@typedintl/core/syntax/icu": "@typedintl/core/syntax/icu/precompiled",
    });
    expect(get(config, "turbopack", "rules", "*", 0)).toEqual({ loaders: ["other-loader"] });
    const ours = get(config, "turbopack", "rules", "*", 1);
    expect(get(ours, "condition", "all", 0)).toEqual({ not: "foreign" });
    expect(get(ours, "condition", "all", 1)).toEqual({ not: { path: /\.json$/u } });
    const pattern = get(ours, "condition", "all", 2, "path");
    if (!(pattern instanceof RegExp)) throw new TypeError("no path condition");
    expect(pattern.test("src/i18n/locales/de/home.ts")).toBe(true);
    expect(pattern.test("apps/web/src/i18n/locales/de/home.ts")).toBe(true);
    expect(pattern.test("src/i18n/locales/de/home.tsx")).toBe(false);
    const loaders = get(ours, "loaders");
    const roundTrip: unknown = JSON.parse(JSON.stringify(loaders));
    expect(roundTrip).toEqual(loaders);
  });

  it('precompile: "client": webpack precompiles the client compilation only', async () => {
    const config = await withTypedintl({}, { root: fixture, precompile: "client" })(
      "phase-production-build",
      ctx,
    );
    const webpack = get(config, "webpack");
    if (typeof webpack !== "function") throw new TypeError("webpack() is missing");
    const compile = (isServer: boolean): WebpackTestConfig => {
      const out: WebpackTestConfig = { module: { rules: [] }, resolve: { alias: {} } };
      Reflect.apply(webpack, undefined, [out, { isServer }]);
      return out;
    };
    const client = compile(false);
    expect(client.resolve.alias).toEqual({
      "@typedintl/core/syntax/icu$": "@typedintl/core/syntax/icu/precompiled",
    });
    expect(get(client.module.rules[0], "use", 0, "options", "register")).toBe(true);
    const server = compile(true);
    expect(server.resolve.alias).toEqual({});
    // The catalog and JSON loaders only: no redirect, since nothing is aliased.
    const serverRules = withoutNamespaceRules(server.module.rules);
    expect(serverRules).toHaveLength(2);
    expect(serverRules.map((rule) => get(rule, "use", 0, "options", "register"))).toEqual([
      false,
      false,
    ]);
    expect(server.module.rules[0]?.test(deHome)).toBe(true);
    // The server's importer loader parses a route's words for the precompiled browser.
    const importerOf = (rules: readonly unknown[]): unknown =>
      rules.find((rule) => get(rule, "use", 0, "options", "mode") === "importer");
    expect(get(importerOf(server.module.rules), "use", 0, "options", "clientPrecompiled")).toBe(
      true,
    );
    expect(
      get(importerOf(client.module.rules), "use", 0, "options", "clientPrecompiled"),
    ).toBeUndefined();
  });

  it('precompile: "client": Turbopack scopes its rules and alias to the browser', async () => {
    const config = await withTypedintl({}, { root: fixture, precompile: "client" })(
      "phase-development-server",
      ctx,
    );
    expect(get(config, "turbopack", "resolveAlias")).toEqual({
      "@typedintl/core/syntax/icu": { browser: "@typedintl/core/syntax/icu/precompiled" },
    });
    const all = get(config, "turbopack", "rules", "*");
    if (!Array.isArray(all)) throw new TypeError("no * rules");
    const rules = withoutNamespaceRules(all);
    // The browser's catalog and redirect rules, then the server's catalog rule.
    expect(rules.map((rule) => get(rule, "loaders", 0, "options", "mode"))).toEqual([
      undefined,
      "redirect",
      undefined,
    ]);
    const catalogRules = [rules[0], rules[2]];
    expect(catalogRules.map((rule) => get(rule, "condition", "all", 0))).toEqual([
      "browser",
      { not: "browser" },
    ]);
    expect(catalogRules.map((rule) => get(rule, "loaders", 0, "options", "register"))).toEqual([
      true,
      false,
    ]);
    const jsonRules = get(config, "turbopack", "rules", "*.json");
    expect(get(jsonRules, 0, "condition", "all", 0)).toBe("browser");
    expect(get(jsonRules, 1, "condition", "all", 0)).toEqual({ not: "browser" });
    expect(get(jsonRules, 1, "loaders", 0, "options", "register")).toBe(false);
  });

  it("accepts a config function and precompile: false", async () => {
    const make = withTypedintl(() => ({ poweredByHeader: false }), {
      precompile: false,
      root: fixture,
    });
    const config = await make("phase-production-build", ctx);
    expect(config.poweredByHeader).toBe(false);
    expect(get(config, "turbopack", "resolveAlias")).toBeUndefined();
    expect(get(config, "turbopack", "rules", "*", 0, "loaders", 0, "options", "register")).toBe(
      false,
    );
  });
});

/**
 * The rules other than the namespace ones: the fixture sits in this repository's workspace, whose
 * other projects have namespace modules, so its config gets those rules too.
 */
const withoutNamespaceRules = <TRule>(rules: readonly TRule[]): TRule[] =>
  rules.filter((rule) => {
    const mode: unknown =
      get(rule, "use", 0, "options", "mode") ?? get(rule, "loaders", 0, "options", "mode");
    return mode !== "importer" && mode !== "namespace";
  });

let tmp = "";

function write(rel: string, content: string): string {
  const file = path.join(tmp, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "typedintl-next-"));
});
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const simpleCatalogs = (glob: string): string =>
  JSON.stringify({ syntax: "simple", catalogs: [glob] });

describe("next loader modes", () => {
  it("leaves ?raw and other queries alone", async () => {
    const source = 'export const home = { title: "Hallo {name}" };\n';
    const run = await runLoader(deHome, source, true, { resourceQuery: "?raw" });
    expect(run.content).toBe(source);
  });

  it("json: emits a module that registers the IR; non-catalog JSON still becomes JavaScript", async () => {
    const json = '{ "home": { "title": "Hallo {name}" } }';
    write(
      "jsonapp/typedintl.config.json",
      JSON.stringify({ syntax: "icu", catalogs: ["locales/*.json"] }),
    );
    const root = path.join(tmp, "jsonapp");
    const run = await runLoader(path.join(root, "locales/de.json"), json, true, {
      mode: "json",
      root,
    });
    expect(run.error).toBeNull();
    expect(run.content).toContain("const __typedintl_json = ");
    expect(run.content).toContain("export default __typedintl_json;");
    expect(run.content).toContain('__typedintl_registerCompiled(["Hallo {name}",[');
    // Verified at build time: loading it skips the runtime key scan.
    expect(run.content).toContain("__typedintl_trustedCatalog(__typedintl_json);");
    const other = await runLoader(path.join(fixture, "src/data.json"), json, true, {
      mode: "json",
    });
    expect(other.content).toContain("export default __typedintl_json;");
    expect(other.content).not.toContain("registerCompiled");
  });

  // Review finding L1: the key check and the mark do not depend on the syntax or precompile.
  it("checks keys and marks catalogs for a non-ICU config, with JSON and module loaders", async () => {
    write(
      "simpleapp/typedintl.config.json",
      JSON.stringify({ syntax: "simple", catalogs: ["locales/*.json", "src/locales/*.ts"] }),
    );
    const root = path.join(tmp, "simpleapp");
    const config = await withTypedintl({}, { root })("phase-production-build", {
      defaultConfig: {},
    });
    expect(get(config, "turbopack", "resolveAlias")).toBeUndefined();
    const rules = get(config, "turbopack", "rules");
    expect(get(rules, "*.json", "loaders", 0, "options", "mode")).toBe("json");
    const json = await runLoader(path.join(root, "locales/de.json"), '{"hi":"Hallo"}', false, {
      mode: "json",
      root,
    });
    expect(json.content).toContain("__typedintl_trustedCatalog(__typedintl_json);");
    expect(json.content).not.toContain("registerCompiled");
    const unsafe = await runLoader(
      path.join(root, "locales/de.json"),
      '{"a":{"constructor":"x"}}',
      false,
      {
        mode: "json",
        root,
      },
    );
    expect(unsafe.error?.name).toBe("UnsafeCatalogKeyError");
    const mod = await runLoader(
      path.join(root, "src/locales/de.ts"),
      'export default { hi: "Hallo" };\n',
      false,
      {
        root,
      },
    );
    expect(mod.content).toContain("__typedintl_trustedCatalog(__typedintl_default);");
  });

  it("reloads the setup when a base the config extends changes, not only the config file", async () => {
    write("extload/base.json", simpleCatalogs("locales/**/*.json"));
    write("extload/typedintl.config.json", JSON.stringify({ extends: "./base.json" }));
    write("extload/locales/en/common.json", '{"title":"Hello"}');
    write("extload/elsewhere/de.json", '{"title":"Hallo"}');
    const root = path.join(tmp, "extload");
    const file = path.join(root, "locales/en/common.json");
    const run = (): Promise<LoaderRun> =>
      runLoader(file, '{"title":"Hello"}', false, { mode: "json", root });
    expect((await run()).content).toContain("__typedintl_trustedCatalog(");
    // Only the base changes: the config file the loader watches is untouched.
    const base = path.join(root, "base.json");
    writeFileSync(base, simpleCatalogs("elsewhere/*.json"));
    const later = new Date(Date.now() + 10_000);
    utimesSync(base, later, later);
    expect((await run()).content).not.toContain("__typedintl_trustedCatalog(");
  });

  it("recovers when a broken base is fixed: the files a failed load reached stay watched", async () => {
    write("extbroken/base.json", "{ not json");
    write("extbroken/typedintl.config.json", JSON.stringify({ extends: "./base.json" }));
    write("extbroken/locales/en/common.json", '{"title":"Hello"}');
    const root = path.join(tmp, "extbroken");
    const run = (): Promise<LoaderRun> =>
      runLoader(path.join(root, "locales/en/common.json"), '{"title":"Hello"}', false, {
        mode: "json",
        root,
      });
    expect((await run()).error).toBeInstanceOf(Error);
    const base = path.join(root, "base.json");
    writeFileSync(base, simpleCatalogs("locales/**/*.json"));
    const later = new Date(Date.now() + 10_000);
    utimesSync(base, later, later);
    const fixed = await run();
    expect(fixed.error).toBeNull();
    expect(fixed.content).toContain("__typedintl_trustedCatalog(");
  });

  it("json: a file that is not JSON fails the module instead of becoming JavaScript", async () => {
    write(
      "jsonbad/typedintl.config.json",
      JSON.stringify({ syntax: "icu", catalogs: ["locales/{locale}/{namespace}.json"] }),
    );
    const root = path.join(tmp, "jsonbad");
    const payload = '{"title": "Hello {name}"}\n;globalThis.__typedintlPwned = true;\n';
    for (const file of [path.join(root, "locales/fr/common.json"), path.join(root, "data.json")]) {
      for (const register of [true, false]) {
        // oxlint-disable-next-line no-await-in-loop -- One loader run at a time.
        const run = await runLoader(file, payload, register, { mode: "json", root });
        expect(run.content).toBeUndefined();
        expect(run.error?.message).toContain(`${file.replaceAll("\\", "/")} is not valid JSON`);
      }
    }
  });

  it("json: emits the parsed value as data, never the file's text", async () => {
    const json = '{ "__proto__": { "x": "y" }, "a": "\\u2028</script>" }';
    const run = await runLoader(path.join(fixture, "src/data.json"), json, true, { mode: "json" });
    expect(run.error).toBeNull();
    const expected = JSON.stringify(JSON.stringify(JSON.parse(json)));
    expect(run.content).toBe(
      `const __typedintl_json = JSON.parse(${expected});\nexport default __typedintl_json;\n` +
        'export const __proto__ = __typedintl_json["__proto__"];\n' +
        'export const a = __typedintl_json["a"];\n',
    );
  });

  it("calls back with the error when getOptions() throws", async () => {
    const error = await new Promise<Error | null>((resolve) => {
      const context: TypedintlLoaderContext = {
        resourcePath: deHome,
        getOptions: () => {
          throw new Error("bad options");
        },
        emitWarning: () => undefined,
        async: () => (err) => {
          resolve(err);
        },
      };
      typedintlLoader.call(context, "", undefined);
    });
    expect(error?.message).toBe("bad options");
  });

  it("redirect: points an excluded importer at the real parser", async () => {
    const source = 'import { icuSyntax } from "@typedintl/core/syntax/icu";\n';
    const exclude = ["src/admin/**"];
    const run = await runLoader(path.join(fixture, "src/admin/a.ts"), source, true, {
      mode: "redirect",
      exclude,
    });
    expect(run.content).toMatch(/from ".*\/syntax\/icu\/index\.js";/u);
    const kept = await runLoader(path.join(fixture, "src/app.ts"), source, true, {
      mode: "redirect",
      exclude,
    });
    expect(kept.content).toBe(source);
  });

  it("reloads its setup when the config file changes", async () => {
    const config = write(
      "cache/typedintl.config.json",
      JSON.stringify({ syntax: "icu", catalogs: ["a/*.ts"] }),
    );
    const file = write("cache/a/de.ts", 'export const a = { hi: "Hi {name}" };\n');
    const source = 'export const a = { hi: "Hi {name}" };\n';
    const root = path.join(tmp, "cache");
    const first = await runLoader(file, source, true, { root });
    expect(first.content).toContain("registerCompiled");
    writeFileSync(config, JSON.stringify({ syntax: "icu", catalogs: ["b/*.ts"] }));
    const later = new Date(Date.now() + 10_000);
    utimesSync(config, later, later);
    const second = await runLoader(file, source, true, { root });
    expect(second.content).toBe(source);
  });
});

describe("withTypedintl: JSON catalogs, exclude and Next 15", () => {
  const ctx = { defaultConfig: {} };

  it("webpack: a javascript/auto rule for JSON catalogs and a redirect rule for exclude", async () => {
    const make = withTypedintl({}, { root: fixture, exclude: ["src/admin/**"] });
    const config = await make("phase-production-build", ctx);
    const webpackConfig: WebpackTestConfig = { module: { rules: [] }, resolve: { alias: {} } };
    const webpack = get(config, "webpack");
    if (typeof webpack !== "function") throw new TypeError("webpack() is missing");
    Reflect.apply(webpack, undefined, [webpackConfig, {}]);
    const [catalogRule, jsonRule, redirectRule] = webpackConfig.module.rules;
    const deJson = path.join(fixture, "src/i18n/locales/de/home.json");
    expect(catalogRule?.test(deJson)).toBe(false);
    expect(jsonRule?.test(deJson)).toBe(false); // the fixture's globs only list .ts catalogs
    expect(get(jsonRule, "type")).toBe("javascript/auto");
    expect(get(jsonRule, "use", 0, "options", "mode")).toBe("json");
    expect(redirectRule?.test(path.join(fixture, "src/admin/a.ts"))).toBe(true);
    expect(redirectRule?.test(path.join(fixture, "src/app.ts"))).toBe(false);
    // Dependencies keep the parser, as with the Vite plugin.
    expect(redirectRule?.test(path.join(fixture, "node_modules/ui-kit/index.js"))).toBe(true);
  });

  it("Turbopack 16: a *.json rule emitting JavaScript and a redirect rule", async () => {
    const make = withTypedintl({}, { root: fixture, exclude: ["src/admin/**"] });
    const config = await make("phase-production-build", ctx);
    const json = get(config, "turbopack", "rules", "*.json");
    expect(get(json, "as")).toBe("*.js");
    expect(get(json, "condition", "all", 0)).toEqual({ not: "foreign" });
    const redirect = get(config, "turbopack", "rules", "*", 1);
    const pattern = get(redirect, "condition", "path");
    if (!(pattern instanceof RegExp)) throw new TypeError("no redirect condition");
    expect(pattern.test("src/admin/a.ts")).toBe(true);
    expect(get(redirect, "loaders", 0, "options", "mode")).toBe("redirect");
    const foreign = get(config, "turbopack", "rules", "*", 2, "condition", "all");
    expect(get(foreign, 0)).toBe("foreign");
    const content = get(foreign, 1, "content");
    if (!(content instanceof RegExp)) throw new TypeError("no content condition");
    expect(content.test('import { icuSyntax } from "@typedintl/core/syntax/icu";')).toBe(true);
    expect(content.test('import "@typedintl/core/syntax/icu/precompiled";')).toBe(false);
  });

  it("redirect: a node_modules importer keeps the parser without exclude globs", async () => {
    const source = 'import { icuSyntax } from "@typedintl/core/syntax/icu";\n';
    const run = await runLoader(path.join(fixture, "node_modules/ui-kit/index.js"), source, true, {
      mode: "redirect",
    });
    expect(run.content).toMatch(/from ".*\/syntax\/icu\/index\.js";/u);
  });

  it("Turbopack 15: one rule per glob, without condition", async () => {
    write(
      "next15/node_modules/next/package.json",
      JSON.stringify({ name: "next", version: "15.5.29" }),
    );
    write(
      "next15/typedintl.config.json",
      JSON.stringify({
        syntax: "icu",
        catalogs: ["./src/locales/*/*.ts", "src/json/*.json", "src/any/*"],
      }),
    );
    const make = withTypedintl({}, { root: path.join(tmp, "next15"), exclude: ["src/admin/**"] });
    const config = await make("phase-production-build", ctx);
    const rules = get(config, "turbopack", "rules");
    if (typeof rules !== "object" || rules === null) throw new TypeError("no rules");
    expect(Object.keys(rules).toSorted()).toEqual([
      "./src/admin/**",
      "./src/any/*.json",
      "./src/any/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
      "./src/json/*.json",
      "./src/locales/*/*.ts",
    ]);
    expect(get(rules, "./src/locales/*/*.ts", "condition")).toBeUndefined();
    expect(get(rules, "./src/json/*.json", "as")).toBe("*.js");
    expect(get(rules, "./src/admin/**", "loaders", 0, "options", "mode")).toBe("redirect");
  });

  it("Turbopack 15 warns an app with namespace modules that every locale renders the default one", async () => {
    write(
      "next15ns/node_modules/next/package.json",
      JSON.stringify({ name: "next", version: "15.5.29" }),
    );
    write(
      "next15ns/typedintl.config.json",
      JSON.stringify({ syntax: "icu", catalogs: ["src/locales/*/*.ts"] }),
    );
    write(
      "next15ns/src/locales/en/home.ts",
      'import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ title: "Home" });\n',
    );
    write("next15ns/src/locales/de/home.ts", 'export default { title: "Start" };\n');
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const warnings = async (turbopack: string | undefined): Promise<string[]> => {
      warn.mockClear();
      vi.stubEnv("TURBOPACK", turbopack);
      await withTypedintl({}, { root: path.join(tmp, "next15ns") })("phase-production-build", ctx);
      vi.unstubAllEnvs();
      return warn.mock.calls.map((call) => String(call[0]));
    };
    try {
      expect(await warnings("1")).toEqual([
        expect.stringMatching(/^\[typedintl\] Turbopack on Next\.js 15 .*default locale/u),
      ]);
      // webpack (Next sets TURBOPACK for Turbopack only): nothing to say.
      expect(await warnings(undefined)).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});

/** A workspace with a catalog above the app, and the app's Next.js `version`. */
const setUp = (name: string, version: string): string => {
  write(`${name}/pnpm-workspace.yaml`, "packages: [app, shared]\n");
  write(`${name}/shared/locales/en.json`, JSON.stringify({ hi: "Hi {name}" }));
  write(`${name}/app/node_modules/next/package.json`, JSON.stringify({ name: "next", version }));
  write(
    `${name}/app/typedintl.config.json`,
    JSON.stringify({ syntax: "icu", catalogs: ["../shared/locales/*.json"] }),
  );
  // The logical path: macOS's tmpdir is behind a symlink, which the setup resolves.
  return path.join(tmp, name, "app");
};

describe("withTypedintl: catalogs above the project, inside the workspace", () => {
  const ctx = { defaultConfig: {} };

  it("Turbopack 15: the rule key keeps its `../`, as Turbopack writes the path", async () => {
    const make = withTypedintl({}, { root: setUp("up15", "15.5.29") });
    const rules = get(await make("phase-production-build", ctx), "turbopack", "rules");
    if (typeof rules !== "object" || rules === null) throw new TypeError("no rules");
    expect(Object.keys(rules)).toEqual(["../shared/locales/*.json"]);
  });

  it("Turbopack 16: the path condition matches the file above the project", async () => {
    const make = withTypedintl({}, { root: setUp("up16", "16.5.1") });
    const config = await make("phase-production-build", ctx);
    const pattern = get(config, "turbopack", "rules", "*.json", "condition", "all", 1, "path");
    if (!(pattern instanceof RegExp)) throw new TypeError("no path condition");
    expect(pattern.test("../shared/locales/en.json")).toBe(true);
    expect(pattern.test("shared/locales/en.json")).toBe(true);
    expect(pattern.test("../shared/other/en.json")).toBe(false);
  });
});

describe("withTypedintl: leading `/` and `./` globs", () => {
  const ctx = { defaultConfig: {} };
  const catalogs = ["/locales/*.json", "./src/i18n/*.ts", "//deep/*.ts"];

  it("Turbopack 15: rule keys are `./<glob>` relative to the root", async () => {
    write(
      "slash15/node_modules/next/package.json",
      JSON.stringify({ name: "next", version: "15.5.29" }),
    );
    write("slash15/typedintl.config.json", JSON.stringify({ syntax: "icu", catalogs }));
    const exclude = ["/src/admin/**"];
    const make = withTypedintl({}, { root: path.join(tmp, "slash15"), exclude });
    const rules = get(await make("phase-production-build", ctx), "turbopack", "rules");
    if (typeof rules !== "object" || rules === null) throw new TypeError("no rules");
    expect(Object.keys(rules).toSorted()).toEqual([
      "./deep/*.ts",
      "./locales/*.json",
      "./src/admin/**",
      "./src/i18n/*.ts",
    ]);
    expect(get(rules, "./locales/*.json", "as")).toBe("*.js");
  });

  it("Turbopack 16: the path condition reads them relative to the root", async () => {
    write("slash16/typedintl.config.json", JSON.stringify({ syntax: "icu", catalogs }));
    const make = withTypedintl(
      {},
      { root: path.join(tmp, "slash16"), exclude: ["./src/admin/**"] },
    );
    const config = await make("phase-production-build", ctx);
    const pattern = get(config, "turbopack", "rules", "*.json", "condition", "all", 1, "path");
    if (!(pattern instanceof RegExp)) throw new TypeError("no path condition");
    expect(pattern.test("locales/en.json")).toBe(true);
    expect(pattern.test("src/i18n/en.ts")).toBe(true);
    expect(pattern.test("deep/en.ts")).toBe(true);
    expect(pattern.test("src/other/en.ts")).toBe(false);
    const redirect = get(config, "turbopack", "rules", "*", 1, "condition", "path");
    if (!(redirect instanceof RegExp)) throw new TypeError("no redirect condition");
    expect(redirect.test("src/admin/page.ts")).toBe(true);
  });
});
