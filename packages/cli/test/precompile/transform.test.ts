import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseICU } from "@typedintl/core/syntax/icu";
import { ICU_PACKED_VERSION, packCompiled } from "@typedintl/core/syntax/icu/build";
import { hasCompiled, ICU_COMPILED_VERSION } from "@typedintl/core/syntax/icu/runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CatalogTransformError,
  cleanModuleId,
  isCatalogModule,
  isPrecompileTarget,
  jsonToModule,
  transformCatalogModule,
  transformJsonCatalog,
} from "../../src/precompile/transform.js";
import { parseCliConfig } from "../../src/project/config.js";

const config = parseCliConfig({
  locales: ["en", "de"],
  syntax: "icu",
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
});

let root = "";
const jsonCatalog = (): string => path.join(root, "locales/de.json");
const catalog = (locale: string, ns: string): string =>
  path.join(root, "src/i18n/locales", locale, `${ns}.ts`);

function write(rel: string, content: string): string {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

/** The packed `[template, message, …]` payload of the appended `registerCompiled(...)` call. */
function registered(code: string): Record<string, unknown> {
  const match = /__typedintl_registerCompiled\((\[.*\]), (\d+)\);\n$/su.exec(code);
  if (match === null) throw new Error(`no registration in:\n${code}`);
  expect(Number(match[2])).toBe(ICU_PACKED_VERSION);
  const parsed: unknown = JSON.parse(match[1] ?? "[]");
  if (!Array.isArray(parsed)) throw new TypeError("registration is not an array");
  const messages: Record<string, unknown> = {};
  for (let index = 0; index < parsed.length; index += 2) {
    messages[String(parsed[index])] = parsed[index + 1];
  }
  return messages;
}

/** The packed encoding of one template, as `packCompiled` emits it. */
function packedOf(template: string): unknown {
  const parsed: unknown = JSON.parse(packCompiled([template]).source);
  return Array.isArray(parsed) ? parsed[1] : undefined;
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "typedintl-transform-"));
  write("package.json", "{}\n");
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A catalog module of `count` ICU templates, numbered from `from`. */
const many = (from: number, count: number): string => {
  const entries = Array.from({ length: count }, (_, i) => `k${from + i}: "{v} ${from + i}"`);
  return `export const a = { ${entries.join(", ")} };\n`;
};

describe("isCatalogModule", () => {
  it("matches the catalogs pattern, minus index barrels, queries and node_modules", () => {
    expect(isCatalogModule(catalog("de", "home"), config, root)).toBe(true);
    expect(isCatalogModule(`${catalog("de", "home")}?v=123`, config, root)).toBe(true);
    expect(isCatalogModule(catalog("en", "index"), config, root)).toBe(false);
    expect(isCatalogModule(path.join(root, "src/App.tsx"), config, root)).toBe(false);
    expect(
      isCatalogModule(path.join(root, "../elsewhere/src/i18n/locales/de/a.ts"), config, root),
    ).toBe(false);
    expect(
      isCatalogModule(path.join(root, "node_modules/x/src/i18n/locales/de/a.ts"), config, root),
    ).toBe(false);
  });

  it("supports per-locale maps", () => {
    const mapped = parseCliConfig({
      syntax: "icu",
      catalogs: { en: "messages/en.ts", de: ["messages/de/*.ts"] },
    });
    expect(isCatalogModule(path.join(root, "messages/en.ts"), mapped, root)).toBe(true);
    expect(isCatalogModule(path.join(root, "messages/de/a.ts"), mapped, root)).toBe(true);
    expect(isCatalogModule(path.join(root, "messages/fr.ts"), mapped, root)).toBe(false);
  });
});

const onlyMarked = (out: { readonly code: string } | null): boolean =>
  out !== null &&
  out.code.includes("__typedintl_trustedCatalog(a)") &&
  !out.code.includes("registerCompiled");

describe("transformCatalogModule", () => {
  it("appends the IR of every template that needs parsing, keyed by template", () => {
    const code = [
      'import type { LocaleShape } from "@typedintl/core";',
      'const shared = { bye: "Tschüss {name}" };',
      "export const home = {",
      '  plain: "Hallo",',
      '  greet: "Hallo {name}!",',
      "  nested: { count: `{n, plural, one {# Nachricht} other {# Nachrichten}}` },",
      '  list: ["a", "<b>fett</b>"],',
      "  ...shared,",
      "} satisfies Record<string, unknown>;",
      "",
    ].join("\n");
    const out = transformCatalogModule({ code, id: catalog("de", "home"), config, root });
    expect(out).not.toBeNull();
    expect(out?.code.startsWith(code)).toBe(true);
    expect(out?.code).toContain(
      'import { registerCompiled as __typedintl_registerCompiled } from "@typedintl/core/syntax/icu/runtime";',
    );
    const messages = registered(out?.code ?? "");
    expect(Object.keys(messages)).toEqual([
      "<b>fett</b>",
      "Hallo {name}!",
      "Tschüss {name}",
      "{n, plural, one {# Nachricht} other {# Nachrichten}}",
    ]);
    expect(messages["Hallo {name}!"]).toEqual(packedOf("Hallo {name}!"));
  });

  it("returns a source map that keeps the original lines", () => {
    const code = 'export const a = {\n  greet: "Hi {name}",\n};\n';
    const out = transformCatalogModule({ code, id: catalog("en", "a"), config, root });
    expect(out?.map.sources).toEqual([catalog("en", "a").replaceAll("\\", "/")]);
    expect(out?.map.sourcesContent).toEqual([code]);
    expect(out?.map.mappings.split(";").length).toBeGreaterThanOrEqual(3);
  });

  it("unwraps errorMessages and composeCatalogs, and reads default exports", () => {
    const code = [
      'import { errorMessages } from "@typedintl/core/errors";',
      'import { apiErrors } from "../../contract";',
      'export default errorMessages(apiErrors)({ taken: { title: "{email} ist vergeben" } });',
      "",
    ].join("\n");
    const out = transformCatalogModule({ code, id: catalog("de", "errors"), config, root });
    expect(Object.keys(registered(out?.code ?? ""))).toEqual(["{email} ist vergeben"]);
  });

  it("leaves non-catalogs alone; only marks non-ICU, plain-text and register: false catalogs", () => {
    const code = 'export const a = { greet: "Hi {name}" };\n';
    expect(
      transformCatalogModule({ code, id: path.join(root, "src/App.ts"), config, root }),
    ).toBeNull();
    const simple = parseCliConfig({ ...config, syntax: "simple" });
    expect(
      onlyMarked(transformCatalogModule({ code, id: catalog("en", "a"), config: simple, root })),
    ).toBe(true);
    const plain = 'export const a = { hi: "Hello" };\n';
    expect(
      onlyMarked(transformCatalogModule({ code: plain, id: catalog("en", "a"), config, root })),
    ).toBe(true);
    expect(
      onlyMarked(
        transformCatalogModule({ code, id: catalog("en", "a"), config, root, register: false }),
      ),
    ).toBe(true);
    // Nothing to register and nothing provably static: untouched.
    const dynamic = "export const a = makeCatalog();\n";
    expect(
      transformCatalogModule({ code: dynamic, id: catalog("en", "a"), config: simple, root }),
    ).toBeNull();
  });

  it("throws a CatalogTransformError at the message's file:line:column", () => {
    const code = 'export const a = {\n  ok: "Hi {name}",\n  bad: "Hi {name",\n};\n';
    let caught: unknown;
    try {
      transformCatalogModule({ code, id: catalog("de", "a"), config, root, register: false });
    } catch (error) {
      caught = error;
    }
    if (!(caught instanceof CatalogTransformError))
      throw new TypeError("expected a CatalogTransformError");
    expect([caught.line, caught.column, caught.template]).toEqual([3, 8, "Hi {name"]);
    expect(caught.message).toContain("src/i18n/locales/de/a.ts:3:8");
  });

  it("accepts values imported from and re-exported by other catalog modules", () => {
    write("src/i18n/locales/en/base.ts", 'export const base = { hi: "Hi {name}" };\n');
    const code = [
      'import { base } from "./base";',
      'export * from "./base";',
      'export const ext = { ...base, more: "{n} more" };',
      "",
    ].join("\n");
    const warnings: string[] = [];
    const out = transformCatalogModule({
      code,
      id: catalog("en", "ext"),
      config,
      root,
      onWarning: (message) => {
        warnings.push(message);
      },
    });
    expect(warnings).toEqual([]);
    expect(Object.keys(registered(out?.code ?? ""))).toEqual(["{n} more"]);
  });

  it("warns and keeps the parser for a module it cannot resolve statically", () => {
    write("src/i18n/shared.ts", 'export const shared = { hi: "Hi {name}" };\n');
    const code = [
      'import { shared } from "../../../shared";',
      "const n = 3;",
      'export default { ...shared, count: `${n} items`, ok: "{x} ok" };',
      "",
    ].join("\n");
    const warnings: string[] = [];
    const out = transformCatalogModule({
      code,
      id: catalog("en", "dyn"),
      config,
      root,
      parserImport: "/parser.js",
      onWarning: (message) => {
        warnings.push(message);
      },
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("src/i18n/locales/en/dyn.ts cannot be precompiled statically");
    expect(warnings[0]).toContain(
      '"shared" is not a top-level constant (src/i18n/locales/en/dyn.ts:3:21)',
    );
    expect(warnings[0]).toContain("template literal with expressions");
    expect(out?.code).toContain("const __typedintl_default = { ...shared");
    expect(out?.code).toContain('import { parseICU as __typedintl_parseICU } from "/parser.js";');
    expect(out?.code).toContain(`__typedintl_compileValues([__typedintl_default], {"{x} ok":`);
    expect(out?.code).toContain("export { __typedintl_default as default };");
  });

  it("emits a fallback that registers the module's templates when it runs", async () => {
    const code = [
      'const extra = Reflect.get(globalThis, "__typedintlExtra");',
      'export const a = { greet: "Fallback {name}", extra };',
      "",
    ].join("\n");
    const out = transformCatalogModule({
      code,
      id: catalog("en", "rt"),
      config,
      root,
      parserImport: fileURLToPath(
        new URL("../../../typedintl/src/syntax/icu/index.ts", import.meta.url),
      ),
    });
    // Run the generated module inside the repo, where the typedintl imports resolve.
    const file = fileURLToPath(new URL("../fixtures/fallback-runtime.tmp.ts", import.meta.url));
    writeFileSync(file, out?.code ?? "");
    Reflect.set(globalThis, "__typedintlExtra", {
      deep: ["{n, plural, other {# fallback}}", "plain"],
    });
    try {
      await import(pathToFileURL(file).href);
    } finally {
      Reflect.deleteProperty(globalThis, "__typedintlExtra");
      rmSync(file, { force: true });
    }
    expect(hasCompiled("Fallback {name}")).toBe(true);
    expect(hasCompiled("{n, plural, other {# fallback}}")).toBe(true);
    expect(hasCompiled("plain")).toBe(false);
  });

  it("returns null for a module that does not parse (the bundler reports it)", () => {
    expect(
      transformCatalogModule({ code: "export const = {", id: catalog("en", "x"), config, root }),
    ).toBeNull();
  });
});

describe("module ids", () => {
  it("transforms plain ids and cache busters, not ?raw, ?url, ?inline or ?worker", () => {
    const de = catalog("de", "home");
    for (const query of ["", "?v=123", "?t=1700000000", "?import&v=1"]) {
      expect(isCatalogModule(`${de}${query}`, config, root)).toBe(true);
    }
    for (const query of ["?raw", "?url", "?inline", "?worker", "?worker&url", "?v=1&raw"]) {
      expect(isCatalogModule(`${de}${query}`, config, root)).toBe(false);
      const code = 'export const a = { greet: "Hi {name}" };\n';
      expect(transformCatalogModule({ code, id: `${de}${query}`, config, root })).toBeNull();
    }
  });

  it("keeps a # or ? that is part of a directory name", () => {
    // Windows forbids `?` in file names; `#` still exercises the suffix handling there.
    const dir = process.platform === "win32" ? "weird#dir/what" : "weird#dir/what?";
    const file = write(`${dir}/en/a.ts`, 'export const a = { hi: "Hi {name}" };\n');
    const weird = parseCliConfig({ syntax: "icu", catalogs: ["weird#dir/*/en/*.ts"] });
    expect(cleanModuleId(file)).toBe(file);
    expect(cleanModuleId(`${file}?v=1`)).toBe(file);
    expect(isCatalogModule(file, weird, root)).toBe(true);
    expect(isCatalogModule(`${file}?v=1#x`, weird, root)).toBe(false);
  });
});

describe("catalogs outside the root", () => {
  const shared = parseCliConfig({ syntax: "icu", catalogs: ["../shared/locales/**/*.ts"] });

  it("accepts ../ catalogs inside the workspace root, not outside it or in node_modules", () => {
    const app = path.join(root, "apps/web");
    const inside = path.join(root, "apps/shared/locales/en/a.ts");
    expect(isCatalogModule(inside, shared, app)).toBe(false); // no workspace root given
    expect(isCatalogModule(inside, shared, app, root)).toBe(true);
    expect(isCatalogModule(path.join(root, "../shared/locales/en/a.ts"), shared, root, root)).toBe(
      false,
    );
    const nested = parseCliConfig({ syntax: "icu", catalogs: ["../**/locales/**/*.ts"] });
    expect(
      isCatalogModule(path.join(root, "apps/node_modules/x/locales/en/a.ts"), nested, app, root),
    ).toBe(false);
  });

  it("transforms them with the workspace root", () => {
    const app = path.join(root, "apps/web");
    const file = path.join(root, "apps/shared/locales/en/a.ts");
    const code = 'export const a = { hi: "Hi {name}" };\n';
    const out = transformCatalogModule({
      code,
      id: file,
      config: shared,
      root: app,
      workspaceRoot: root,
    });
    expect(Object.keys(registered(out?.code ?? ""))).toEqual(["Hi {name}"]);
  });
});

describe("barrels", () => {
  it("precompiles messages written inline in an index barrel", () => {
    write("src/i18n/locales/en/home.ts", 'export const home = { hi: "Hi {name}" };\n');
    const barrel = catalog("en", "index");
    expect(isCatalogModule(barrel, config, root)).toBe(false);
    expect(isPrecompileTarget(barrel, { config, root })).toBe(true);
    const code = [
      'export { home } from "./home";',
      'export const extra = { bye: "Bye {name}" };',
      "",
    ].join("\n");
    const warnings: string[] = [];
    const out = transformCatalogModule({
      code,
      id: barrel,
      config,
      root,
      onWarning: (message) => {
        warnings.push(message);
      },
    });
    expect(warnings).toEqual([]);
    expect(Object.keys(registered(out?.code ?? ""))).toEqual(["Bye {name}"]);
  });
});

describe("extraction misses", () => {
  // Each of these could change an exported value when the module runs: warn and fall back.
  const fallbacks: Record<string, string> = {
    destructuredExport: `const all = { a: "Hi {name}" };\nexport const { a } = all;`,
    mutationAfterDecl: `export const m = { a: "plain" };\nm.b = "Hi {name}";`,
    objectAssign: `export const m = { a: "plain" };\nObject.assign(m, { b: "Hi {name}" });`,
    tsEnum: `export enum M { A = "Hi {name}" }`,
    letReassigned: `export let x = "Hi {name}";\nx = "Bye {name}";`,
    varNoInit: `export let m: Record<string, string>;\nm = { a: "Hi {name}" };`,
    classStatic: `export class M { static a = "Hi {name}"; }`,
    defaultClass: `export default class M { static a = "Hi {name}"; }\nexport const n = M;`,
    exportDefaultLet: `let m = { a: "x" };\nm = { a: "Hi {name}" };\nexport default m;`,
    topLevelIf: `export const m: Record<string, string> = {};\nif (Math.random()) m.a = "Hi {name}";`,
    namespace: `export namespace N { export const a = "Hi {name}"; }`,
  };

  it.each(Object.entries(fallbacks))("%s: warns and parses at runtime", (name, code) => {
    const warnings: string[] = [];
    const out = transformCatalogModule({
      code,
      id: catalog("en", name),
      config,
      root,
      parserImport: "/parser.js",
      onWarning: (message) => {
        warnings.push(message);
      },
    });
    expect(warnings).toHaveLength(1);
    expect(out?.code).toContain("__typedintl_compileValues([");
  });

  it("follows Object.freeze, skips function declarations and harmless statements", () => {
    const code = [
      '"use strict";',
      'import type { X } from "./types";',
      "export type Y = X;",
      "interface Z { a: string }",
      "function helper() { return 1; }",
      'export const m = Object.freeze({ a: "Hi {name}", helper });',
      "export function make() { return m; }",
      "",
    ].join("\n");
    const warnings: string[] = [];
    const out = transformCatalogModule({
      code,
      id: catalog("en", "frozen"),
      config,
      root,
      onWarning: (message) => {
        warnings.push(message);
      },
    });
    expect(warnings).toEqual([]);
    expect(Object.keys(registered(out?.code ?? ""))).toEqual(["Hi {name}"]);
  });

  it("the fallback registers the statically compiled strings and parses only the rest", () => {
    const code = 'const later = globalThis.x;\nexport const m = { a: "Seen {name}", later };\n';
    const out = transformCatalogModule({
      code,
      id: catalog("en", "seed"),
      config,
      root,
      parserImport: "/parser.js",
    });
    expect(out?.code).toContain(
      `__typedintl_compileValues([m], ${JSON.stringify({ "Seen {name}": parseICU("Seen {name}").ir })}), ${ICU_COMPILED_VERSION});`,
    );
  });
});

describe("transformJsonCatalog", () => {
  const jsonConfig = parseCliConfig({ syntax: "icu", catalogs: ["locales/*.json"] });
  const json = '{\n  "home": { "title": "Hallo {name}", "plain": "Hallo" },\n  "a-b": "x"\n}\n';

  it("appends the registration to the bundler's module", () => {
    const module = "export default { home: {} };\n";
    const out = transformJsonCatalog({ json, module, id: jsonCatalog(), config: jsonConfig, root });
    expect(out?.code.startsWith(module)).toBe(true);
    expect(Object.keys(registered(out?.code ?? ""))).toEqual(["Hallo {name}"]);
  });

  it("emits a module with a default export and identifier-safe named exports", async () => {
    const out = transformJsonCatalog({ json, id: jsonCatalog(), config: jsonConfig, root });
    const code = out?.code ?? "";
    expect(code).toContain("export default __typedintl_json;");
    expect(code).toContain('export const home = __typedintl_json["home"];');
    expect(code).not.toContain("a-b =");
    expect(Object.keys(registered(code))).toEqual(["Hallo {name}"]);
    const file = fileURLToPath(new URL("../fixtures/json-module.tmp.ts", import.meta.url));
    writeFileSync(file, code);
    try {
      const mod: unknown = await import(pathToFileURL(file).href);
      expect(
        typeof mod === "object" && mod !== null ? Reflect.get(mod, "home") : undefined,
      ).toEqual({
        title: "Hallo {name}",
        plain: "Hallo",
      });
    } finally {
      rmSync(file, { force: true });
    }
    expect(hasCompiled("Hallo {name}")).toBe(true);
  });

  it("throws at the JSON line and column; skips non-catalogs; register: false only marks", () => {
    const bad = '{\n  "title": "Hallo {name"\n}\n';
    expect(() =>
      transformJsonCatalog({ json: bad, id: jsonCatalog(), config: jsonConfig, root }),
    ).toThrow("locales/de.json:2:12");
    const other = path.join(root, "src/data.json");
    expect(transformJsonCatalog({ json, id: other, config: jsonConfig, root })).toBeNull();
    const unregistered = transformJsonCatalog({
      json,
      id: jsonCatalog(),
      config: jsonConfig,
      root,
      register: false,
    });
    expect(unregistered?.code).toContain("__typedintl_trustedCatalog(__typedintl_json)");
    expect(unregistered?.code).not.toContain("registerCompiled");
    expect(jsonToModule("[1]", jsonCatalog()).code).toContain("export default __typedintl_json;");
  });
});

describe("compiler and parser import", () => {
  it("compiles with the given compiler and registers its IR version", () => {
    const compiler = { parse: (template: string) => ({ custom: template }), version: 99 };
    const code = 'export const a = { hi: "Hi {name}" };\n';
    const out = transformCatalogModule({
      code,
      id: catalog("en", "custom"),
      config,
      root,
      compiler,
    });
    expect(out?.code).toContain(
      '__typedintl_registerCompiled({"Hi {name}":{"custom":"Hi {name}"}}, 99);',
    );
  });

  it("keeps recently used templates when the IR cache passes its bound", () => {
    const parsed = new Map<string, number>();
    const compiler = {
      parse: (template: string) => {
        parsed.set(template, (parsed.get(template) ?? 0) + 1);
        return {};
      },
      version: 99,
    };
    const hot = 'export const a = { hot: "Hot {name}" };\n';
    const run = (ns: string, code: string): void => {
      transformCatalogModule({ code, id: catalog("en", ns), config, root, compiler });
    };
    run("lru0", hot);
    run("lru1", many(0, 15_000));
    run("lru2", hot);
    run("lru3", many(15_000, 10_000));
    run("lru4", hot);
    expect(parsed.get("Hot {name}")).toBe(1);
    // The least recently used templates went first.
    run("lru5", many(0, 1));
    expect(parsed.get("{v} 0")).toBe(2);
  });
});
