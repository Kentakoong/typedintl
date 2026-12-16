import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { trustedCatalogs } from "../../../typedintl/src/core/trust.js";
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

const transformModule = (code: string, register = true) =>
  transformCatalogModule({
    code,
    id: moduleId(),
    config,
    root,
    register,
    parserImport: "@typedintl/core/syntax/icu",
  });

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
    expect(out?.code).toContain('from "@typedintl/core"');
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
      // Named exports only: nothing to mark.
      'export const home = { title: "Hallo {name}" };\n',
    ];
    for (const source of sources)
      expect(transformModule(source)?.code ?? "").not.toContain(TRUST_CALL);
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

  it("emits nothing with register: false (the plugin only validates)", () => {
    expect(transformModule('export default { title: "Hallo {name}" };\n', false)).toBeNull();
  });
});
