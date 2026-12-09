import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import { createICUSyntax } from "@typedintl/core/syntax/icu/precompiled";
import { hasCompiled } from "@typedintl/core/syntax/icu/runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { transformCatalogModule, transformJsonCatalog } from "../../src/precompile/transform.js";
import { parseCliConfig } from "../../src/project/config.js";

// Refs replace a template in the registration with an expression that reads the catalog's own
// binding (`home.title`). These tests EVALUATE the transformed modules and check that every
// template is registered under itself, so a wrong ref cannot slip through.

/**
 * Refs only pay once a literal is beyond gzip's 32 KB window of the registration (closer, gzip
 * stores the repeated literal as a back-reference), so the modules here end with padding.
 */
const PAD = `/* ${"-".repeat(33_000)} */\n`;

const config = parseCliConfig({ syntax: "icu", catalogs: ["src/**/*.{ts,js}", "locales/*.json"] });
const precompiled = createICUSyntax();
let root = "";
let evaluated = 0;

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "typedintl-refs-"));
  writeFileSync(path.join(root, "package.json"), "{}\n");
  mkdirSync(path.join(root, "src"), { recursive: true });
  mkdirSync(path.join(root, "locales"), { recursive: true });
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Write `code` as a module next to the catalogs and import it. */
function evaluate(code: string, ext: string): Promise<unknown> {
  evaluated += 1;
  const file = path.join(root, "src", `eval-${evaluated}${ext}`);
  writeFileSync(file, code);
  return import(pathToFileURL(file).href);
}

/** Refs used by a registration: entries whose template is not a string literal. */
function refsIn(code: string): string[] {
  const tail = code.slice(code.lastIndexOf("__typedintl_registerCompiled("));
  return [...tail.matchAll(/(?<=[[\],])([A-Za-z_$][\w$]*(?:\.[\w$]+|\[[^\]]+\])*),\[/gu)].map(
    (match) => match[1] ?? "",
  );
}

/** Refs in the registration of `code` transformed as a catalog module. */
const refsOf = (code: string): string[] =>
  refsIn(
    transformCatalogModule({ code, id: path.join(root, "src/shake.ts"), config, root })?.code ?? "",
  );

const PARAMS = { name: "Ada", n: 2, b: (chunks: unknown) => `*${String(chunks)}*` };

/** Every template is registered under itself and formats as the full parser formats it. */
function expectRegistered(templates: readonly string[]): void {
  for (const template of templates) {
    expect([template, hasCompiled(template)]).toEqual([template, true]);
    expect(precompiled.format(template, PARAMS, "en")).toEqual(
      icuSyntax.format(template, PARAMS, "en"),
    );
  }
}

/** Distinct templates per test: the registry is realm-global. */
const tag =
  (label: string): ((text: string) => string) =>
  (text) =>
    `${text} [${label}]`;

describe("refs: evaluated modules", () => {
  // The first test in the file pays for loading the parser and evaluating modules (over 5 s on a
  // cold Windows runner); the rest take well under a second.
  it(
    "TypeScript: wrappers, nesting, arrays, quoted keys, standalone strings",
    { timeout: 30_000 },
    async () => {
      const t = tag("ts");
      const templates = [
        t("Hallo {name}, willkommen zurück in deinem Konto"),
        t("{n, plural, one {# neue Nachricht} other {# neue Nachrichten}}"),
        t("Lies die <b>Bedingungen</b> sorgfältig"),
        t("Melde dich an, {name}, um fortzufahren"),
        t("Hole dir {n, number} Punkte für jede Bestellung"),
        t("Zeile zwei von {n} in der Liste der Elemente"),
        t("Template literal {name} ohne Ausdrücke drin"),
        t("Überschrieben {name} vom späteren Schlüssel"),
        t("Ersetzt {name} durch den späteren Wert hier"),
        t("Gefrorene {name} Nachricht im Objekt drin"),
        t("Eingeklammert {name} und nicht-null behauptet"),
        t("Schlüssel mit Leerzeichen {name} lang genug"),
        t("Numerischer Schlüssel {name} lang genug hier"),
        t("Unicode Schlüssel {name} lang genug hier"),
      ];
      const [greet, count, terms, signUp, points, row, tpl, early, late, frozen, wrapped] =
        templates;
      const [spaced, numeric, unicode] = templates.slice(11);
      const code = [
        'import type { LocaleShape } from "@typedintl/core";',
        `const standalone = ${JSON.stringify(signUp)};`,
        "export const home = {",
        `  greet: ${JSON.stringify(greet)},`,
        `  nested: { deeper: { count: ${JSON.stringify(count)} as string } },`,
        `  list: [, ${JSON.stringify(terms)}, "plain", [${JSON.stringify(row)}]],`,
        `  "sign-up": standalone,`,
        `  "with space": ${JSON.stringify(spaced)},`,
        `  7: ${JSON.stringify(numeric)},`,
        `  überschrift: ${JSON.stringify(unicode)},`,
        `  tpl: \`${tpl}\`,`,
        `  dup: ${JSON.stringify(early)},`,
        `  dup: ${JSON.stringify(late)},`,
        `  frozen: Object.freeze({ inner: ${JSON.stringify(frozen)} }),`,
        `  wrapped: (${JSON.stringify(wrapped)})!,`,
        `} as const satisfies LocaleShape<Record<string, unknown>>;`,
        `export const points = Object.freeze({ value: ${JSON.stringify(points)} } as const);`,
        "export default { home, points };",
        PAD,
      ].join("\n");
      const out = transformCatalogModule({
        code,
        id: path.join(root, "src/home.ts"),
        config,
        root,
      });
      const refs = refsIn(out?.code ?? "");
      expect(refs).toEqual(
        expect.arrayContaining([
          "standalone",
          "home.greet",
          "home.nested.deeper.count",
          "home.list[1]",
          "home.list[3][0]",
          'home["with space"]',
          "home[7]",
          'home["überschrift"]',
          "home.tpl",
          "home.dup",
          "home.frozen.inner",
          "points.value",
        ]),
      );
      await evaluate(out?.code ?? "", ".ts");
      expectRegistered(templates.filter((template) => template !== early));
    },
  );

  it("JavaScript: export default object literal is bound to a const and re-exported", async () => {
    const t = tag("js-default");
    const templates = [
      t("Willkommen {name} auf der Startseite heute"),
      t("{n, plural, one {# Artikel} other {# Artikel}} im Warenkorb gesamt"),
    ];
    const code = `export default {\n  welcome: ${JSON.stringify(templates[0])},\n  cart: { items: ${JSON.stringify(templates[1])} },\n}\n${PAD}`;
    const out = transformCatalogModule({
      code,
      id: path.join(root, "src/default.js"),
      config,
      root,
    });
    expect(out?.code).toContain("const __typedintl_default = {");
    expect(out?.code).toContain("export { __typedintl_default as default };");
    expect(refsIn(out?.code ?? "")).toEqual([
      "__typedintl_default.welcome",
      "__typedintl_default.cart.items",
    ]);
    const mod = await evaluate(out?.code ?? "", ".js");
    expect(typeof mod === "object" && mod !== null ? Reflect.get(mod, "default") : mod).toEqual({
      welcome: templates[0],
      cart: { items: templates[1] },
    });
    expectRegistered(templates);
  });

  it("JSON: refs read the module's JSON binding, or the bundler's named exports", async () => {
    const t = tag("json");
    const templates = [
      t("JSON Hallo {name}, schön dich wiederzusehen"),
      t("JSON {n, plural, one {# Eintrag} other {# Einträge}} gefunden"),
    ];
    const json = JSON.stringify({ home: { title: templates[0] }, "a-b": [templates[1]], pad: PAD });
    const id = path.join(root, "locales/de.json");
    const own = transformJsonCatalog({ json, id, config, root });
    expect(refsIn(own?.code ?? "")).toEqual([
      "__typedintl_json.home.title",
      '__typedintl_json["a-b"][0]',
    ]);
    await evaluate(own?.code ?? "", ".js");
    expectRegistered(templates);

    const viteTemplates = [t("Vite JSON {name} benannter Export hier"), t("Vite {n} Standard")];
    const viteJson = JSON.stringify({ home: { title: viteTemplates[0] }, "x-y": viteTemplates[1] });
    const module = [
      `export const home = { "title": ${JSON.stringify(viteTemplates[0])} };`,
      `export default { home, "x-y": ${JSON.stringify(viteTemplates[1])} };`,
      PAD,
    ].join("\n");
    const vite = transformJsonCatalog({ json: viteJson, module, id, config, root });
    expect(refsIn(vite?.code ?? "")).toEqual(["home.title", '__typedintl_default["x-y"]']);
    await evaluate(vite?.code ?? "", ".js");
    expectRegistered(viteTemplates);
  });

  it("never looks through calls, and no refs at all when the module may change a binding", async () => {
    const t = tag("calls");
    const templates = [
      t("Komponiert {name} aus zwei Katalogen hier"),
      t("Fehler {name} aus errorMessages gelesen"),
      t("Lokal {name} definiert und dann komponiert"),
    ];
    const code = [
      'import { composeCatalogs } from "@typedintl/core";',
      'import { errorMessages } from "@typedintl/core/errors";',
      `const local = { item: ${JSON.stringify(templates[2])} };`,
      `export default composeCatalogs(local, { more: ${JSON.stringify(templates[0])} });`,
      `export const errors = errorMessages({})({ e: { message: ${JSON.stringify(templates[1])} } });`,
      PAD,
    ].join("\n");
    const out = transformCatalogModule({ code, id: path.join(root, "src/calls.ts"), config, root });
    expect(refsIn(out?.code ?? "")).toEqual(["local.item"]);
    await evaluate(out?.code ?? "", ".ts");
    expectRegistered(templates);

    const mutated = t("Vorher {name} und lang genug für einen Ref");
    const unsafe = [
      `export const home = { title: ${JSON.stringify(mutated)} };`,
      "class Mutator { static { home.title = home.title.toUpperCase(); } }",
      "void Mutator;",
      PAD,
    ].join("\n");
    for (const source of [unsafe, unsafe.replace("void Mutator;\n", "")]) {
      expect(source.length).toBeGreaterThan(33_000);
      const result = transformCatalogModule({
        code: source,
        id: path.join(root, "src/unsafe.ts"),
        config,
        root,
        parserImport: "@typedintl/core/syntax/icu",
      });
      expect(refsIn(result?.code ?? "")).toEqual([]);
    }
  });

  it("data helpers only read this module's literals: an imported getter could change a ref", () => {
    // `evil.k` would set `cat.t` through a circular import while `composeCatalogs` reads it, so
    // the ref `cat.t` would register the wrong text under a slice of the original key.
    const original = tag("getter")("Original {name} lang genug für einen Ref hier");
    const code = [
      'import { composeCatalogs } from "@typedintl/core";',
      'import { evil } from "./getter-dep.mjs";',
      `export const cat = { t: ${JSON.stringify(original)} };`,
      "export default composeCatalogs(cat, evil);",
      PAD,
    ].join("\n");
    const id = path.join(root, "src/getter-target.ts");
    const out = transformCatalogModule({ code, id, config, root });
    expect(refsIn(out?.code ?? "")).toEqual([]);
    expect(out?.code.slice(out.code.lastIndexOf("__typedintl_registerCompiled("))).toContain(
      JSON.stringify(original),
    );
    // Nested: `composeCatalogs` deep-clones, so an import anywhere in its arguments counts.
    for (const arg of ["{ nested: evil }", "[evil]", "{ ...{ deep: { evil } } }"]) {
      const nested = transformCatalogModule({
        code: code.replace("composeCatalogs(cat, evil)", `composeCatalogs(cat, ${arg})`),
        id,
        config,
        root,
      });
      expect(refsIn(nested?.code ?? "")).toEqual([]);
    }
    const local = transformCatalogModule({
      code: code.replace("composeCatalogs(cat, evil)", "composeCatalogs(cat, { fn: () => evil })"),
      id,
      config,
      root,
    });
    expect(refsIn(local?.code ?? "")).toEqual(["cat.t"]);
  });

  it("refs only roots the bundler keeps: never an export it may tree-shake", () => {
    const t = tag("shake");
    const [en, fr, extra, single] = [
      t("Englisch {name} lang genug für einen Ref hier"),
      t("Französisch {name} lang genug für einen Ref hier"),
      t("Extra {name} lang genug für einen Ref hier"),
      t("Einzeln {name} lang genug für einen Ref hier"),
    ];
    const both = `export const en = { t: ${JSON.stringify(en)} };\nexport const fr = { t: ${JSON.stringify(fr)} };\n${PAD}`;
    expect(refsOf(both)).toEqual([]);
    const withDefault = [
      `const shared = { t: ${JSON.stringify(en)} };`,
      `export const extra = { t: ${JSON.stringify(extra)} };`,
      `export default composeCatalogs(shared, { fr: ${JSON.stringify(fr)} });`,
      PAD,
    ].join("\n");
    expect(
      refsOf(`import { composeCatalogs } from "@typedintl/core";\n${withDefault}`).toSorted(),
    ).toEqual(["shared.t"]);
    const one = `const s = { t: ${JSON.stringify(single)} };\nexport const only = { s, u: ${JSON.stringify(extra)} };\n${PAD}`;
    expect(refsOf(one).toSorted()).toEqual(["only.u", "s.t"]);
    expect(refsOf(`${one}export function helper() {}\n`)).toEqual([]);
    expect(refsOf(`${one}export type Shape = typeof only;\n`).toSorted()).toEqual([
      "only.u",
      "s.t",
    ]);
  });

  it("keeps literals within gzip's window, where they compress to back-references", () => {
    const template = tag("near")("Nah {name} am Ende des Moduls und lang genug");
    const code = `export const near = { title: ${JSON.stringify(template)} };\n`;
    const out = transformCatalogModule({ code, id: path.join(root, "src/near.ts"), config, root });
    expect(refsIn(out?.code ?? "")).toEqual([]);
    const bare = `const t = ${JSON.stringify(template)};\nexport const near = { title: t };\n`;
    const short = transformCatalogModule({
      code: bare,
      id: path.join(root, "src/bare.ts"),
      config,
      root,
    });
    expect(refsIn(short?.code ?? "")).toEqual(["t"]);
  });

  it("reuses the result for unchanged content, and returns a fresh source map each time", () => {
    const code = `export const a = { hi: ${JSON.stringify(tag("cache")("Hallo {name} aus dem Cache"))} };\n`;
    const id = path.join(root, "src/cached.ts");
    const first = transformCatalogModule({ code, id, config, root });
    const second = transformCatalogModule({ code, id, config, root });
    expect(second?.code).toBe(first?.code);
    expect(second?.map).not.toBe(first?.map);
    expect(second?.map.toString()).toBe(first?.map.toString());
    const edited = transformCatalogModule({ code: `${code}// edit\n`, id, config, root });
    expect(edited?.code).toContain("// edit");
  });
});
