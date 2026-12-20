import { createICUSyntax, parseICU } from "@typedintl/core/syntax/icu";
import { describe, expect, it } from "vitest";
import { compileCatalogPattern } from "../../src/catalog/patterns.js";
import { runCli } from "../../src/cli.js";
import { migrateCatalogObject, migrateCatalogs } from "../../src/convert/migrate.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

const icu = createICUSyntax();

function migrate(catalog: Record<string, unknown>): {
  out: Record<string, unknown>;
  notes: string[];
} {
  const notes = new Set<string>();
  const out = migrateCatalogObject(catalog, "i18next", notes);
  return { out, notes: [...notes] };
}

function render(message: unknown, params: Record<string, unknown>, locale = "en"): string {
  if (typeof message !== "string") throw new TypeError("Expected a string message");
  return String(icu.format(message, params, locale));
}

function makeIo(files: Record<string, string>) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const memory = createMemorySourceProvider(files);
  return {
    stdout,
    stderr,
    memory,
    io: {
      stdout: (message: string) => stdout.push(message),
      stderr: (message: string) => stderr.push(message),
      createProvider: () => memory,
    },
  };
}

describe("migrate --from i18next: ICU correctness", () => {
  it("selects plurals by count, never by the first placeholder", () => {
    const { out } = migrate({
      cart_one: "{{name}} has {{count}} item",
      cart_other: "{{name}} has {{count}} items",
    });
    expect(out["cart"]).toBe(
      "{count, plural, one {{name} has {count} item} other {{name} has {count} items}}",
    );
    expect(render(out["cart"], { name: "Ada", count: 2 })).toBe("Ada has 2 items");
  });

  it("escapes literal braces, apostrophes and # so they render as written", () => {
    const { out, notes } = migrate({
      braces: "Use {braces} and }{",
      apostrophe: "It's '{{x}}'",
      hash_one: "#{{count}} item",
      hash_other: "#{{count}} items",
      plain_hash: "Tag #1",
    });
    expect(notes).toEqual([]);
    expect(render(out["braces"], {})).toBe("Use {braces} and }{");
    expect(render(out["apostrophe"], { x: "y" })).toBe("It's 'y'");
    expect(render(out["hash"], { count: 3 })).toBe("#3 items");
    expect(render(out["plain_hash"], {})).toBe("Tag #1");
  });

  it("converts ordinals to selectordinal under the base key", () => {
    const { out } = migrate({
      rank_ordinal_one: "{{count}}st",
      rank_ordinal_two: "{{count}}nd",
      rank_ordinal_few: "{{count}}rd",
      rank_ordinal_other: "{{count}}th",
    });
    expect(Object.keys(out)).toEqual(["rank"]);
    expect(out["rank"]).toBe(
      "{count, selectordinal, one {{count}st} two {{count}nd} few {{count}rd} other {{count}th}}",
    );
    expect(render(out["rank"], { count: 22 })).toBe("22nd");
    expect(render(out["rank"], { count: 11 })).toBe("11th");
  });

  it("keeps cardinal and ordinal forms of one base apart", () => {
    const { out, notes } = migrate({
      place_one: "{{count}} place",
      place_other: "{{count}} places",
      place_ordinal_one: "{{count}}st",
      place_ordinal_other: "{{count}}th",
    });
    expect(out["place"]).toMatch(/^\{count, plural,/u);
    expect(out["place_ordinal"]).toMatch(/^\{count, selectordinal,/u);
    expect(notes).toContain(
      '"place" already exists; the selectordinal forms were written to "place_ordinal".',
    );
  });

  it("converts context variants to {context, select} when the base message exists", () => {
    const { out, notes } = migrate({
      friend: "A friend",
      friend_male: "A boyfriend",
      friend_female: "A girlfriend",
    });
    expect(out).toEqual({
      friend: "{context, select, female {A girlfriend} male {A boyfriend} other {A friend}}",
    });
    expect(notes).toEqual([]);
    expect(render(out["friend"], { context: "female" })).toBe("A girlfriend");
    expect(render(out["friend"], { context: "x" })).toBe("A friend");
  });

  it("warns about $t() nesting, orphan contexts, context plurals and a missing other form", () => {
    const { out, notes } = migrate({
      nested: "See $t(common.help)",
      title_male: "Mr",
      friend: "A friend",
      friend_male_one: "{{count}} boyfriend",
      friend_male_other: "{{count}} boyfriends",
      only_one: "one thing",
    });
    expect(out["nested"]).toBe("See $t(common.help)");
    expect(notes).toEqual([
      '"title_male" looks like an i18next context variant, but "title" does not exist; it was kept as a separate key. Add the base message to convert it to {context, select, …}.',
      '"friend_male" combines an i18next context and plural forms; it was converted as a separate plural message. Merge it into {context, select, …} by hand.',
      '"only_one" end in plural categories but "only" has no "_other" form, so they were kept as separate keys. Add the "_other" form to convert them to {count, plural, …}.',
      '"nested": i18next nesting "$t(common.help)" is not supported and was kept as literal text; inline the referenced message or pass it as an argument.',
    ]);
    expect(out["only_one"]).toBe("one thing");
  });

  it("reads only its own format table: {{v, constructor}} keeps no function source", () => {
    const { out } = migrate({ a: "x {{v, constructor}} y", b: "p {{v, toString}}" });
    expect(out).toEqual({ a: "x {v} y", b: "p {v}" });
  });

  it("escapes apostrophes and ICU syntax in one pass", () => {
    const { out } = migrate({ a: "a {'} b", b: "}'{", c: "it's", d: "'{{n}}'" });
    expect(icu.format(String(out["a"]), {}, "en")).toBe("a {'} b");
    expect(icu.format(String(out["b"]), {}, "en")).toBe("}'{");
    expect(icu.format(String(out["c"]), {}, "en")).toBe("it's");
    expect(icu.format(String(out["d"]), { n: 1 }, "en")).toBe("'1'");
  });

  it("keeps a lone _other key, and category-suffixed keys without an _other form", () => {
    const { out, notes } = migrate({
      label_other: "Other",
      step_one: "Step one",
      step_two: "Step two",
      item_one: "{{count}} item",
      item_other: "{{count}} items",
    });
    expect(out).toEqual({
      label_other: "Other",
      step_one: "Step one",
      step_two: "Step two",
      item: "{count, plural, one {{count} item} other {{count} items}}",
    });
    expect(notes).toContain(
      '"label_other" is the only plural form of "label"; it was kept as a separate key. Add the other forms to convert it to {count, plural, …}.',
    );
    expect(notes).toContain(
      '"step_one", "step_two" end in plural categories but "step" has no "_other" form, so they were kept as separate keys. Add the "_other" form to convert them to {count, plural, …}.',
    );
  });

  it("never replaces an existing <base>_plural key with the plural forms", () => {
    const { out, notes } = migrate({
      item: "Item",
      item_plural: "Legacy plural",
      item_one: "{{count}} item",
      item_other: "{{count}} items",
    });
    expect(out["item"]).toBe("Item");
    expect(out["item_plural"]).toBe("Legacy plural");
    expect(out["item_plural_2"]).toBe("{count, plural, one {{count} item} other {{count} items}}");
    expect(notes).toContain(
      '"item" already exists; the plural forms were written to "item_plural_2".',
    );
  });

  it("_zero is the CLDR zero category where the locale has one", () => {
    const forms = { item_zero: "nulle", item_one: "viens", item_other: "citi" };
    expect(migrateCatalogObject(forms, "i18next", undefined, "lv")["item"]).toBe(
      "{count, plural, zero {nulle} one {viens} other {citi}}",
    );
    expect(migrateCatalogObject(forms, "i18next", undefined, "en")["item"]).toBe(
      "{count, plural, =0 {nulle} one {viens} other {citi}}",
    );
  });

  it("gives reserved-word namespaces a binding name", async () => {
    const sources = createMemorySourceProvider({
      "locales/en/import.json": '{"t":"Imp"}',
      "locales/th/import.json": '{"t":"Imp"}',
    });
    await migrateCatalogs({ from: "json" }, sources);
    expect(await sources.readFile("locales/th/import.ts")).toContain(
      'import type namespace from "#locales/import";',
    );
  });

  it("does not let a plural group silently replace a plain message with the same key", () => {
    const { out, notes } = migrate({
      item: "Item",
      item_one: "{{count}} item",
      item_other: "{{count}} items",
    });
    expect(out["item"]).toBe("Item");
    expect(out["item_plural"]).toMatch(/^\{count, plural,/u);
    expect(notes).toEqual([
      '"item" already exists; the plural forms were written to "item_plural".',
    ]);
  });

  it("validates every result with the ICU parser and warns on failures", () => {
    const notes = new Set<string>();
    migrateCatalogObject({ ok: "{n, number}", bad: "{n, plural, one {x}" }, "next-intl", notes);
    expect([...notes]).toEqual([
      expect.stringMatching(/^"bad" is not valid ICU after conversion/u),
    ]);
  });

  it("produces parseable ICU for a mixed catalog", () => {
    const { out, notes } = migrate({
      a: "{weird} '{{x}}' # {{y, number}}",
      b: { c_one: "'#' {{count}}", c_other: "{{count}} {}" },
      arr: ["{x}", "{{x}}"],
    });
    expect(notes).toEqual([]);
    const strings: string[] = [];
    const walk = (node: unknown): void => {
      if (typeof node === "string") strings.push(node);
      else if (node !== null && typeof node === "object") {
        for (const child of Object.values(node)) walk(child);
      }
    };
    walk(out);
    expect(strings).toHaveLength(4);
    for (const message of strings) expect(() => parseICU(message)).not.toThrow();
  });
});

describe("migrate output paths", () => {
  const files = {
    "locales/en/common.json": JSON.stringify({ hi: "Hi {{name}}" }),
    "locales/th/common.json": JSON.stringify({ hi: "สวัสดี {{name}}" }),
    "locales/en/auth.json": JSON.stringify({ login: "Log in" }),
  };

  it("keeps {lng}/{ns}.json paths under --out instead of colliding on the basename", async () => {
    const sources = createMemorySourceProvider(files);
    const result = await migrateCatalogs({ from: "i18next", to: "icu", outDir: "out" }, sources);
    expect(result.files.map((file) => [file.targetPath, file.locale])).toEqual([
      ["out/en/auth.json", "en"],
      ["out/en/common.json", "en"],
      ["out/th/common.json", "th"],
    ]);
    expect(JSON.parse(await sources.readFile("out/th/common.json"))).toEqual({
      hi: "สวัสดี {name}",
    });
    expect(JSON.parse(await sources.readFile("out/en/common.json"))).toEqual({ hi: "Hi {name}" });
  });

  it("writes {lng}/{ns}.json as namespace language files, the default locale defining them", async () => {
    const sources = createMemorySourceProvider(files);
    const result = await migrateCatalogs(
      { from: "i18next", outDir: "src/i18n", defaultLocale: "en" },
      sources,
    );
    expect(result.warnings).toEqual([]);
    expect(result.patterns).toEqual(["src/i18n/{locale}/{namespace}.ts"]);
    expect(await sources.readFile("src/i18n/th/common.ts")).toBe(
      [
        'import type { TranslationOf } from "@typedintl/core";',
        'import type common from "#locales/common";',
        "",
        "export default {",
        '  hi: "สวัสดี {name}"',
        "} satisfies TranslationOf<typeof common>;",
        "",
      ].join("\n"),
    );
    expect(await sources.readFile("src/i18n/en/common.ts")).toBe(
      [
        'import { defineMessages } from "@typedintl/core";',
        "",
        "export default defineMessages({",
        '  hi: "Hi {name}"',
        "});",
        "",
      ].join("\n"),
    );
  });

  it("splits a whole-locale {lng}.json into a namespace per top-level object", async () => {
    const sources = createMemorySourceProvider({
      "messages/en.json": JSON.stringify({
        title: "App",
        HomePage: { hi: "Hi" },
        Nav: { home: "Home" },
      }),
      "messages/de.json": JSON.stringify({
        title: "App",
        HomePage: { hi: "Hallo" },
        Nav: { home: "Start" },
      }),
    });
    const result = await migrateCatalogs(
      { from: "next-intl", inputPatterns: ["messages/*.json"] },
      sources,
    );
    expect(result.files.map((file) => `${file.locale}:${file.targetPath}`)).toEqual([
      "de:messages/de/HomePage.ts",
      "de:messages/de/Nav.ts",
      "de:messages/de/common.ts",
      "en:messages/en/HomePage.ts",
      "en:messages/en/Nav.ts",
      "en:messages/en/common.ts",
    ]);
    expect(result.patterns).toEqual(["messages/{locale}/{namespace}.ts"]);
    expect(result.warnings).toEqual([
      'messages/de.json: title are not below a namespace: written to the namespace "common".',
      'messages/en.json: title are not below a namespace: written to the namespace "common".',
    ]);
    expect(await sources.readFile("messages/de/HomePage.ts")).toContain(
      'import type homePage from "#locales/HomePage";',
    );
  });

  it("takes a config pattern's namespace where it matches the output", async () => {
    const sources = createMemorySourceProvider({
      "src/locales/fr/shop/cart.json": JSON.stringify({ total: "Total" }),
    });
    const result = await migrateCatalogs(
      {
        from: "json",
        inputPatterns: ["src/locales/**/*.json"],
        defaultLocale: "en",
        namespaces: [compileCatalogPattern("src/locales/{locale}/shop/{namespace}.ts")],
      },
      sources,
    );
    expect(result.patterns).toEqual([]);
    expect(await sources.readFile("src/locales/fr/shop/cart.ts")).toContain(
      "satisfies TranslationOf<typeof cart>;",
    );
    expect(result.warnings).toEqual([
      'src/locales/fr/shop/cart.ts: no en file of the namespace "cart" is migrated with it; its TranslationOf<typeof cart> needs one.',
    ]);
  });

  it("refuses a locale-first file nested below its namespace", async () => {
    const sources = createMemorySourceProvider({
      "locales/en/pages/auth.json": JSON.stringify({ a: "A" }),
    });
    await expect(
      migrateCatalogs({ from: "json", layout: "locale-first" }, sources),
    ).rejects.toThrow(/holds one namespace per locale folder, not pages\/auth\.json/u);
  });

  it("takes the locale from the directory of a single namespaced file", async () => {
    const sources = createMemorySourceProvider(files);
    const result = await migrateCatalogs(
      {
        from: "i18next",
        to: "ts",
        inputPatterns: ["locales/th/common.json"],
        outDir: "o",
        dryRun: true,
      },
      sources,
    );
    expect(result.files[0]?.locale).toBe("th");
  });

  it("migrates the namespace-first layout, the folders naming the namespace", async () => {
    const sources = createMemorySourceProvider({
      "locales/pages/auth/en.json": JSON.stringify({ title: "Sign in" }),
      "locales/pages/auth/th.json": JSON.stringify({ title: "เข้าสู่ระบบ" }),
      "locales/pages/courses/en.json": JSON.stringify({ list: "Courses" }),
      "locales/pages/courses/[courseId]/edit/en.json": JSON.stringify({ save: "Save" }),
      "locales/pages/courses/[courseId]/edit/th.json": JSON.stringify({ save: "บันทึก" }),
    });
    const result = await migrateCatalogs({ from: "json" }, sources);
    expect(result.warnings).toEqual([]);
    expect(result.files.map((file) => `${file.locale}:${file.targetPath}`)).toEqual([
      "en:locales/pages/auth/en.ts",
      "th:locales/pages/auth/th.ts",
      "en:locales/pages/courses/[courseId]/edit/en.ts",
      "th:locales/pages/courses/[courseId]/edit/th.ts",
      "en:locales/pages/courses/en.ts",
    ]);
    expect(result.patterns).toEqual(["locales/{namespace}/{locale}.ts"]);
    expect(await sources.readFile("locales/pages/auth/th.ts")).toContain(
      'import type auth from "#locales/pages/auth";',
    );
    expect(await sources.readFile("locales/pages/courses/[courseId]/edit/th.ts")).toContain(
      'import type edit from "#locales/pages/courses/[courseId]/edit";',
    );
  });

  it("names the file a JSON parse error comes from", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({ a: "A" }),
      "locales/fr.json": '{ "a": ',
    });
    await expect(migrateCatalogs({ from: "json", to: "ts" }, sources)).rejects.toThrow(
      /^locales\/fr\.json is not valid JSON: /u,
    );
  });

  it("tells a short namespace folder from a locale folder in the auto layout", async () => {
    const uiFiles = { "locales/ui/button/en.json": JSON.stringify({ ok: "OK" }) };
    const auto = await migrateCatalogs(
      { from: "json", to: "ts", dryRun: true },
      createMemorySourceProvider(uiFiles),
    );
    // "ui" is no language CLDR knows, "en" is: namespace-first.
    expect(auto.files.map((file) => `${file.locale}:${file.targetPath}`)).toEqual([
      "en:locales/ui/button/en.ts",
    ]);
    const faq = await migrateCatalogs(
      { from: "json", to: "icu", dryRun: true },
      createMemorySourceProvider({
        "locales/faq/en.json": "{}",
        "locales/nav/th.json": "{}",
        "locales/de/common.json": "{}",
      }),
    );
    expect(faq.files.map((file) => file.locale).toSorted()).toEqual(["de", "en", "th"]);
    // Configured locales decide: "ui" is one here, so the folder is the locale.
    const configured = await migrateCatalogs(
      { from: "json", to: "icu", dryRun: true, locales: ["ui", "en"] },
      createMemorySourceProvider(uiFiles),
    );
    expect(configured.files.map((file) => file.locale)).toEqual(["ui"]);
    const forced = await migrateCatalogs(
      { from: "json", to: "ts", dryRun: true, layout: "namespace-first" },
      createMemorySourceProvider(uiFiles),
    );
    expect(forced.files.map((file) => `${file.locale}:${file.targetPath}`)).toEqual([
      "en:locales/ui/button/en.ts",
    ]);
    const { io, stderr } = makeIo(uiFiles);
    expect(
      await runCli(["migrate", "--from", "json", "--layout", "sideways", "--dry-run"], io),
    ).toBe(2);
    expect(stderr.join("\n")).toContain("--layout");
  });

  it("fails before writing anything when two inputs map to one output", async () => {
    const sources = createMemorySourceProvider({
      "a/en.json": JSON.stringify({ x: "1" }),
      "b/en.json": JSON.stringify({ x: "2" }),
    });
    await expect(
      migrateCatalogs(
        { from: "json", to: "icu", inputPatterns: ["a/*.json", "b/*.json"], outDir: "out" },
        sources,
      ),
    ).rejects.toThrow(/out\/en\.json <- a\/en\.json, b\/en\.json/u);
    await expect(sources.readFile("out/en.json")).rejects.toThrow(/not found/u);
  });

  it("refuses namespaces that differ only in case", async () => {
    const sources = createMemorySourceProvider({
      "messages/en.json": JSON.stringify({ HomePage: { hi: "Hi" }, homepage: { x: "y" } }),
    });
    await expect(
      migrateCatalogs({ from: "next-intl", inputPatterns: ["messages/*.json"] }, sources),
    ).rejects.toThrow(
      /differ only in case[^]*messages\/en\/HomePage\.ts <- messages\/en\.json, messages\/en\.json \(as messages\/en\/homepage\.ts\)/u,
    );
  });

  it.each(["Home Page", "a:b", "con"])(
    "refuses the namespace %j, which cannot name files",
    async (name) => {
      const bad = createMemorySourceProvider({
        "messages/en.json": JSON.stringify({ [name]: { hi: "Hi" } }),
      });
      await expect(
        migrateCatalogs({ from: "next-intl", inputPatterns: ["messages/*.json"] }, bad),
      ).rejects.toThrow(`messages/en.json: "${name}" cannot name a namespace`);
    },
  );

  it("refuses a file whose name and folder name no locale", async () => {
    const sources = createMemorySourceProvider({ "one.json": JSON.stringify({ hi: "Coucou" }) });
    await expect(
      migrateCatalogs(
        { from: "json", inputPatterns: ["one.json"], locales: ["en", "fr"] },
        sources,
      ),
    ).rejects.toThrow('one.json: "one" names no locale of the config (en, fr)');
  });

  it("leaves language files that exist as they are, unless forced", async () => {
    const edited =
      'import { defineMessages } from "@typedintl/core";\nexport default defineMessages({ a: "Edited" });\n';
    const inputs = {
      "locales/en/common.json": JSON.stringify({ a: "A" }),
      "locales/en/common.ts": edited,
      "locales/en/nav.json": JSON.stringify({ home: "Home" }),
    };
    const sources = createMemorySourceProvider(inputs);
    const result = await migrateCatalogs({ from: "json" }, sources);
    expect(result.files.map((file) => file.targetPath)).toEqual(["locales/en/nav.ts"]);
    expect(result.warnings).toEqual([
      "locales/en/common.ts exists: locales/en/common.json's words for it were not written (pass --force to overwrite it).",
    ]);
    expect(await sources.readFile("locales/en/common.ts")).toBe(edited);
    const forced = createMemorySourceProvider(inputs);
    await migrateCatalogs({ from: "json", force: true }, forced);
    expect(await forced.readFile("locales/en/common.ts")).toContain('a: "A"');
  });

  it("leaves ICU JSON outputs that exist as they are, unless forced, but rewrites --in-place", async () => {
    const edited = `${JSON.stringify({ a: "Edited" })}\n`;
    const inputs = {
      "locales/en/common.json": JSON.stringify({ a: "A {{n}}" }),
      "out/en/common.json": edited,
      "locales/en/nav.json": JSON.stringify({ home: "Home" }),
    };
    const sources = createMemorySourceProvider(inputs);
    const result = await migrateCatalogs({ from: "i18next", to: "icu", outDir: "out" }, sources);
    expect(result.files.map((file) => file.targetPath)).toEqual(["out/en/nav.json"]);
    expect(result.warnings).toEqual([
      "out/en/common.json exists: locales/en/common.json's words for it were not written (pass --force to overwrite it).",
    ]);
    expect(await sources.readFile("out/en/common.json")).toBe(edited);
    const forced = createMemorySourceProvider(inputs);
    await migrateCatalogs({ from: "i18next", to: "icu", outDir: "out", force: true }, forced);
    expect(JSON.parse(await forced.readFile("out/en/common.json"))).toEqual({ a: "A {n}" });
    // An --out directory that is the input's own is an output that exists: left as it is.
    const same = createMemorySourceProvider(inputs);
    const kept = await migrateCatalogs({ from: "i18next", to: "icu", outDir: "locales" }, same);
    expect(kept.files).toEqual([]);
    expect(kept.warnings[0]).toContain("locales/en/common.json exists");
    expect(JSON.parse(await same.readFile("locales/en/common.json"))).toEqual({ a: "A {{n}}" });
    // In place, each input is its own output: rewriting it is what was asked.
    const inPlace = createMemorySourceProvider(inputs);
    await migrateCatalogs({ from: "i18next", to: "icu" }, inPlace);
    expect(JSON.parse(await inPlace.readFile("locales/en/common.json"))).toEqual({ a: "A {n}" });
  });
});

describe("migrate CLI: explicit output mode", () => {
  it("requires --out, --in-place or --dry-run (the in-place rewrite is opt-in)", async () => {
    const original = JSON.stringify({ hello: "Hello {{name}}" });
    const { io, stderr, memory } = makeIo({ "locales/en.json": original });
    expect(await runCli(["migrate", "--from", "i18next"], io)).toBe(2);
    expect(stderr.join("\n")).toContain("--in-place");
    expect(await memory.readFile("locales/en.json")).toBe(original);

    expect(await runCli(["migrate", "--from", "i18next", "--out", "o", "--in-place"], io)).toBe(2);
    expect(await runCli(["migrate", "--from", "i18next", "--dry-run"], io)).toBe(0);
    expect(await memory.readFile("locales/en.json")).toBe(original);
    expect(await runCli(["migrate", "--from", "i18next", "--to", "icu", "--in-place"], io)).toBe(0);
    expect(JSON.parse(await memory.readFile("locales/en.json"))).toEqual({ hello: "Hello {name}" });
  });

  it("goes from i18next JSON to namespace modules in one run, and prints the setup they need", async () => {
    const { io, stdout, memory } = makeIo({
      "public/locales/en/common.json": JSON.stringify({ hi: "Hi {{name}}" }),
      "public/locales/de/common.json": JSON.stringify({ hi: "Hallo {{name}}" }),
    });
    const args = ["migrate", "--from", "i18next", "--in", "public/locales", "--out", "src/locales"];
    expect(await runCli(args, io)).toBe(0);
    expect(await memory.readFile("src/locales/en/common.ts")).toContain("defineMessages({");
    expect(await memory.readFile("src/locales/de/common.ts")).toContain(
      "satisfies TranslationOf<typeof common>;",
    );
    expect(stdout).toEqual([
      "public/locales/de/common.json -> src/locales/de/common.ts",
      "public/locales/en/common.json -> src/locales/en/common.ts",
      'Set "catalogs": "src/locales/{locale}/{namespace}.ts" in the typedintl config.',
      'Set "imports": { "#locales/*": "./src/locales/en/*.ts" } in package.json, so code imports a namespace as "#locales/<namespace>".',
    ]);
  });
});
