import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { trustedCatalogs } from "../../../typedintl/src/core/trust.js";
import { firstUnsafeKey, NOT_VERIFIED, staticExports } from "../../src/precompile/json-module.js";
import {
  transformCatalogModule,
  transformJsonCatalog,
  UnsafeCatalogKeyError,
} from "../../src/precompile/transform.js";
import { parseCliConfig } from "../../src/project/config.js";

const config = parseCliConfig({
  locales: ["en", "de"],
  syntax: "icu",
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
});
const jsonConfig = parseCliConfig({ syntax: "icu", catalogs: ["locales/*.json"] });
const TRUST_CALL = "__typedintl_trustedCatalog(";
const fixtures = fileURLToPath(new URL("../fixtures/", import.meta.url));

let root = "";
const moduleId = (): string => path.join(root, "src/i18n/locales/de/home.ts");
const jsonId = (): string => path.join(root, "locales/de.json");

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "typedintl-trusted-"));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const transformModule = (code: string, register = true, moduleConfig = config) =>
  transformCatalogModule({
    code,
    id: moduleId(),
    config: moduleConfig,
    root,
    register,
    parserImport: "@typedintl/core/syntax/icu",
  });

/** `JSON.parse` of an object nested `depth` levels below `{ a: … }`, holding `inner`. */
const nestedJson = (depth: number, inner: string): string => {
  let json = inner;
  for (let level = 0; level < depth; level++) json = `{"a":${json}}`;
  return json;
};

/** The error a transform throws, or `undefined`. */
function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** Import transformed code (written next to the fixtures, so `@typedintl/core` resolves). */
async function importCode(code: string, name: string): Promise<unknown> {
  const file = path.join(fixtures, `${name}.tmp.ts`);
  writeFileSync(file, code);
  try {
    const mod: unknown = await import(pathToFileURL(file).href);
    return typeof mod === "object" && mod !== null ? Reflect.get(mod, "default") : undefined;
  } finally {
    rmSync(file, { force: true });
  }
}

describe("build-time key check", () => {
  const poisonedModules: readonly (readonly [source: string, key: string, at: string])[] = [
    ['export default { a: { __proto__: { x: "y" } } };\n', "__proto__", "1:23"],
    ['export default { a: { "__proto__": "x" } };\n', "__proto__", "1:23"],
    ['export default { a: { ["__proto__"]: "x" } };\n', "__proto__", "1:24"],
    ['export default { a: { [`constructor`]: "x" } };\n', "constructor", "1:24"],
    [
      'export const home = {\n  b: { c: { prototype: "Hallo {name}" } },\n};\n',
      "prototype",
      "2:13",
    ],
    ['export default { list: [{ constructor: "x" }] };\n', "constructor", "1:27"],
    [
      'const shared = { "constructor": "x" };\nexport default { ...shared };\n',
      "constructor",
      "1:18",
    ],
    [
      'import { composeCatalogs } from "@typedintl/core";\nexport default composeCatalogs({ ok: "x" }, { prototype: "y" });\n',
      "prototype",
      "2:47",
    ],
    ['export default { constructor() { return "x"; } };\n', "constructor", "1:18"],
    ['export default { get prototype() { return "x"; } };\n', "prototype", "1:22"],
  ];

  it("refuses __proto__, constructor and prototype in catalog modules, in every key form", () => {
    for (const [source, key, at] of poisonedModules) {
      for (const register of [true, false]) {
        const error = thrown(() => transformModule(source, register));
        expect(error).toBeInstanceOf(UnsafeCatalogKeyError);
        const message = error instanceof Error ? error.message : "";
        expect(message).toContain(`Unsafe catalog key "${key}"`);
        expect(message).toContain(`src/i18n/locales/de/home.ts:${at}`);
      }
    }
  });

  it("refuses them in JSON catalogs at any depth, with or without the bundler's module", () => {
    const poisoned: readonly (readonly [json: string, key: string])[] = [
      ['{"a":{"b":{"__proto__":{"x":"y"}}}}', "__proto__"],
      ['{"constructor":"x"}', "constructor"],
      ['{"a":[{"b":{"prototype":"Hallo {name}"}}]}', "prototype"],
    ];
    const runs = poisoned.flatMap(([json, key]) =>
      [undefined, `export default ${json};\n`].flatMap((module) =>
        [true, false].map((register) => ({ json, key, module, register })),
      ),
    );
    for (const { json, key, module, register } of runs) {
      const options = { json, module, id: jsonId(), config: jsonConfig, root, register };
      const error = thrown(() => transformJsonCatalog(options));
      expect(error).toBeInstanceOf(UnsafeCatalogKeyError);
      expect(error instanceof Error ? error.message : "").toContain(
        `Unsafe catalog key "${key}" at locales/de.json:`,
      );
    }
  });

  it("accepts keys that only look like the unsafe ones", () => {
    const out = transformModule(
      'export default { proto: "a", constructors: "b", Prototype: "{n}", __proto: "c" };\n',
    );
    expect(out?.code).toContain(TRUST_CALL);
  });
});

describe("trusted catalogs", () => {
  it("marks a static catalog module's default export, which the runtime then trusts", async () => {
    const source = 'export default { home: { title: "Hallo {name}", plain: "Hallo" } };\n';
    const out = transformModule(source);
    expect(out?.code).toContain(`${TRUST_CALL}__typedintl_default)`);
    // The tiny subpath, never the barrel: a catalog chunk must not pull all of @typedintl/core.
    expect(out?.code).toContain('from "@typedintl/core/trust"');
    expect(out?.code).not.toContain('from "@typedintl/core";');
    const value = await importCode(out?.code ?? "", "trusted-module");
    expect(typeof value === "object" && value !== null && trustedCatalogs.has(value)).toBe(true);
    expect(value).toEqual({ home: { title: "Hallo {name}", plain: "Hallo" } });
  });

  it("marks TypeScript catalogs (type imports, satisfies, as const, template literals)", () => {
    const source = [
      'import type { Messages } from "./types";',
      "type Shape = Record<string, unknown>;",
      "const common = { ok: `OK` } as const;",
      'export default { common, home: { title: "Hallo {name}" } } satisfies Shape as Messages;',
      "",
    ].join("\n");
    expect(transformModule(source)?.code).toContain(TRUST_CALL);
  });

  it("marks a catalog without ICU messages too", () => {
    expect(transformModule('export default { plain: "Hallo" };\n')?.code).toContain(TRUST_CALL);
  });

  it("does not mark a module the build cannot prove static", () => {
    const sources = [
      // Value import from another module, spread: its keys were not checked here.
      'import base from "./base";\nexport default { ...base, title: "Hallo {name}" };\n',
      // A call the build does not evaluate.
      'export default makeCatalog({ title: "Hallo {name}" });\n',
      // composeCatalogs builds a new object at runtime (the runtime check covers it).
      'import { composeCatalogs } from "@typedintl/core";\nexport default composeCatalogs({ title: "Hallo {name}" });\n',
      // Mutable or mutated bindings.
      'let home = { title: "Hallo {name}" };\nexport default home;\n',
      'const home = { title: "Hallo {name}" };\nhome.extra = "x";\nexport default home;\n',
      // A computed key that is not a literal.
      'const k = "title";\nexport default { [k]: "Hallo {name}" };\n',
    ];
    for (const source of sources)
      expect(transformModule(source)?.code ?? "").not.toContain(TRUST_CALL);
  });

  // Review finding 68-1: an unused `const` still runs when the module loads.
  it("does not mark a module whose unused const initializer runs code", () => {
    const sources = [
      'const en = { a: { b: "x" } };\nconst _ = Object.defineProperty(en.a, "__proto__", { value: 1, enumerable: true });\nexport default en;\n',
      'const en = { title: "Hallo {name}" };\nconst _ = Object.assign(en, globalThis.runtimeData);\nexport default en;\n',
      'const en = { title: "Hallo {name}" };\nconst _ = (en.extra = JSON.parse(globalThis.text));\nexport default en;\n',
      'const en = { title: "Hallo {name}" };\nconst _ = (() => { en.constructor = "c"; })();\nexport default en;\n',
      'const en = { title: "Hallo {name}" };\nconst mod = await import("./other");\nexport default en;\n',
      'export const home = { title: "Hallo {name}" };\nconst _ = fetch("/x").then((r) => r.json()).then((d) => Object.assign(home, d));\n',
    ];
    for (const source of sources) {
      expect(staticExports("home.ts", source)).toBeUndefined();
      expect(transformModule(source)?.code ?? "").not.toContain(TRUST_CALL);
    }
    // Static helpers stay fine: every const evaluates.
    const ok =
      'const common = { ok: "OK" };\nconst unused = JSON.parse("{\\"a\\":1}");\nexport default { common };\n';
    expect(transformModule(ok)?.code).toContain(TRUST_CALL);
  });

  it("does not mark the bundler's JSON module when an unused const runs code", () => {
    const json = '{ "home": { "title": "Hallo {name}" } }';
    const module = `const home = { title: "Hallo {name}" };\nconst _ = Object.assign(home, globalThis.extra);\nexport default { home };\n`;
    const out = transformJsonCatalog({ json, module, id: jsonId(), config: jsonConfig, root });
    expect(out?.code ?? "").not.toContain(TRUST_CALL);
  });

  // Review finding 68-3: past 64 levels the keys were not checked, so "no unsafe key" is unknown.
  it("does not mark a static value nested deeper than it verifies", () => {
    const deep = JSON.parse(nestedJson(70, '{"m":"hi"}')) as unknown;
    expect(firstUnsafeKey(deep)).toBe(NOT_VERIFIED);
    expect(firstUnsafeKey(JSON.parse(nestedJson(10, '{"m":"hi"}')) as unknown)).toBeUndefined();
    const source = `export default JSON.parse(${JSON.stringify(nestedJson(70, '{"m":"hi {n}"}'))});\n`;
    expect(transformModule(source)?.code ?? "").not.toContain(TRUST_CALL);
  });

  // The runtime refuses a trusted catalog nested deeper than 64 levels: the build refuses it first.
  it("refuses catalogs nested deeper than the runtime's 64 levels, and accepts 64", () => {
    const tooDeep = nestedJson(65, '{"m":"hi"}');
    const deepest = nestedJson(64, '{"m":"hi"}');
    for (const register of [true, false]) {
      const json = { id: jsonId(), config: jsonConfig, root, register };
      const jsonError = thrown(() => transformJsonCatalog({ ...json, json: tooDeep }));
      expect(jsonError).toBeInstanceOf(UnsafeCatalogKeyError);
      expect(jsonError instanceof Error ? jsonError.message : "").toContain(
        "Catalog nests deeper than 64 levels",
      );
      expect(transformJsonCatalog({ ...json, json: deepest })?.code ?? "").toContain(TRUST_CALL);
      const moduleError = thrown(() => transformModule(`export default ${tooDeep};\n`, register));
      expect(moduleError).toBeInstanceOf(UnsafeCatalogKeyError);
      expect(moduleError instanceof Error ? moduleError.message : "").toContain(
        "src/i18n/locales/de/home.ts:1:",
      );
      // Accepted (the static evaluator's own limit may leave it unmarked: the runtime scan then runs).
      expect(
        thrown(() => transformModule(`export default ${deepest};\n`, register)),
      ).toBeUndefined();
    }
  });

  // Review finding L1: named-export catalogs are marked too.
  it("marks the exported const objects of a static module", async () => {
    const out = transformModule(
      'export const home = { title: "Hallo {name}" };\nconst about = { body: "B" };\nexport { about };\nexport const label = "x";\n',
    );
    expect(out?.code).toContain(`${TRUST_CALL}home)`);
    expect(out?.code).toContain(`${TRUST_CALL}about)`);
    expect(out?.code).not.toContain(`${TRUST_CALL}label)`);
    const file = path.join(fixtures, "trusted-named.tmp.ts");
    writeFileSync(file, out?.code ?? "");
    try {
      const mod: unknown = await import(pathToFileURL(file).href);
      const home: unknown =
        typeof mod === "object" && mod !== null ? Reflect.get(mod, "home") : undefined;
      expect(typeof home === "object" && home !== null && trustedCatalogs.has(home)).toBe(true);
    } finally {
      rmSync(file, { force: true });
    }
  });

  it("marks a JSON catalog module it emits", async () => {
    const json = '{ "home": { "title": "Hallo {name}" } }';
    const out = transformJsonCatalog({ json, id: jsonId(), config: jsonConfig, root });
    expect(out?.code).toContain(`${TRUST_CALL}__typedintl_json)`);
    const value = await importCode(out?.code ?? "", "trusted-json");
    expect(typeof value === "object" && value !== null && trustedCatalogs.has(value)).toBe(true);
  });

  it("marks the bundler's JSON module only when its default export is provably the JSON", () => {
    const json = '{ "home": { "title": "Hallo {name}", "plain": "Hallo" } }';
    const exact =
      'export const home = { title: "Hallo {name}", plain: "Hallo" };\nexport default { home };\n';
    const out = transformJsonCatalog({
      json,
      module: exact,
      id: jsonId(),
      config: jsonConfig,
      root,
    });
    expect(out?.code).toContain(`${TRUST_CALL}__typedintl_default)`);
    const parsed = `export default JSON.parse(${JSON.stringify(json)});\n`;
    expect(
      transformJsonCatalog({ json, module: parsed, id: jsonId(), config: jsonConfig, root })?.code,
    ).toContain(TRUST_CALL);
    for (const module of [
      "export default { home: {} };\n",
      "export default globalThis.catalog;\n",
      'export default JSON.parse(localStorage.getItem("catalog"));\n',
    ]) {
      const other = transformJsonCatalog({ json, module, id: jsonId(), config: jsonConfig, root });
      expect(other?.code ?? "").not.toContain(TRUST_CALL);
    }
  });

  it("marks without registering with register: false (precompile off)", () => {
    const out = transformModule('export default { title: "Hallo {name}" };\n', false);
    expect(out?.code).toContain(TRUST_CALL);
    expect(out?.code).not.toContain("registerCompiled");
    expect(transformModule("export default makeCatalog();\n", false)).toBeNull();
    const json = transformJsonCatalog({
      json: '{ "title": "Hallo {name}" }',
      id: jsonId(),
      config: jsonConfig,
      root,
      register: false,
    });
    expect(json?.code).toContain(TRUST_CALL);
    expect(json?.code).not.toContain("registerCompiled");
  });
});

// Review finding L1: the key check and the mark do not depend on the syntax.
describe("other syntaxes", () => {
  it.each(["simple", "i18next"] as const)(
    "refuses unsafe keys and marks static catalogs (%s)",
    (syntax) => {
      const moduleConfig = parseCliConfig({
        locales: ["en", "de"],
        syntax,
        catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
      });
      const json = parseCliConfig({ syntax, catalogs: ["locales/*.json"] });

      expect(
        thrown(() =>
          transformModule('export default { a: { constructor: "x" } };\n', true, moduleConfig),
        ),
      ).toBeInstanceOf(UnsafeCatalogKeyError);
      const out = transformModule('export default { hi: "Hi {name}" };\n', true, moduleConfig);
      expect(out?.code).toContain(TRUST_CALL);
      expect(out?.code).not.toContain("registerCompiled");
      expect(
        thrown(() =>
          transformJsonCatalog({
            json: '{"a":{"prototype":"x"}}',
            id: jsonId(),
            config: json,
            root,
          }),
        ),
      ).toBeInstanceOf(UnsafeCatalogKeyError);
      const fromJson = transformJsonCatalog({
        json: '{"hi":"Hi {{name}}"}',
        id: jsonId(),
        config: json,
        root,
      });
      expect(fromJson?.code).toContain(TRUST_CALL);
      expect(fromJson?.code).not.toContain("registerCompiled");
    },
  );
});
