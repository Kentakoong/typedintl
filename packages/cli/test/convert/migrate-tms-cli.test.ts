import { parseICU } from "@typedintl/core/syntax/icu";
import { isObj } from "@typedintl/shared";

function readNestedStr(val: unknown, key: string): unknown {
  return isObj(val) ? val[key] : undefined;
}

function asStr(val: unknown): string {
  if (typeof val !== "string") throw new TypeError("Expected string");
  return val;
}
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { migrateCatalogObject, migrateCatalogs } from "../../src/convert/migrate.js";
import { exportCatalog, importCatalog } from "../../src/convert/tms.js";
import { TYPEDINTL_CLI_VERSION } from "../../src/index.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

describe("migrateCatalogs", () => {
  it("converts i18next {{var}} and _zero/_one/_other suffixes into valid ICU", () => {
    const migrated = migrateCatalogObject(
      {
        greeting: "Hello {{name}}!",
        items_zero: "No items",
        items_one: "{{count}} item",
        items_other: "{{count}} items",
        nested: {
          welcome: "Welcome to {{app}}",
        },
      },
      "i18next",
    );

    expect(migrated["greeting"]).toBe("Hello {name}!");
    const itemsMsg = asStr(migrated["items"]);
    expect(itemsMsg).toBe(
      "{count, plural, =0 {No items} one {{count} item} other {{count} items}}",
    );
    expect(readNestedStr(migrated["nested"], "welcome")).toBe("Welcome to {app}");
    // Ensure generated ICU parses cleanly with typedintl/syntax/icu
    expect(() => parseICU(itemsMsg)).not.toThrow();
  });

  it("converts unescaped, dotted and formatted i18next placeholders to valid ICU, with notes", () => {
    const notes = new Set<string>();
    const migrated = migrateCatalogObject(
      {
        raw: "Hi {{- name}}",
        dotted: "By {{user.name}} and {{user.name}}",
        num: "{{x, number}} at {{d, datetime}}",
        money: "{{v, currency(EUR)}}",
      },
      "i18next",
      notes,
    );
    expect(migrated).toEqual({
      raw: "Hi {name}",
      dotted: "By {user_name} and {user_name}",
      num: "{x, number} at {d, date}",
      money: "{v}",
    });
    for (const value of Object.values(migrated)) expect(() => parseICU(asStr(value))).not.toThrow();
    expect([...notes]).toEqual([
      'placeholder "user.name" renamed to "user_name" (ICU argument names allow only letters, digits and "_"); pass { user_name: … } at call sites.',
      'format "currency(EUR)" on "v" has no ICU equivalent and was dropped; use an ICU number/date skeleton instead.',
    ]);
  });

  it("prints migrate notes as warnings with the file path", async () => {
    const { io, stderr } = makeIo({ "locales/en.json": JSON.stringify({ a: "{{user.name}}" }) });
    expect(await runCli(["migrate", "--from", "i18next", "--to", "icu", "--dry-run"], io)).toBe(0);
    expect(stderr).toEqual([
      expect.stringMatching(/^\[typedintl\] warning: locales\/en\.json: placeholder "user\.name"/u),
    ]);
  });

  it("migrates .json catalogs to namespace language files checked against the default locale", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({ auth: { login: "Sign in" } }),
      "locales/fr.json": JSON.stringify({ auth: { login: "Connexion" } }),
    });

    const res = await migrateCatalogs({ from: "json", defaultLocale: "en" }, sources);
    expect(res.files.map((file) => file.targetPath)).toEqual([
      "locales/en/auth.ts",
      "locales/fr/auth.ts",
    ]);
    expect(await sources.readFile("locales/en/auth.ts")).toContain(
      "export default defineMessages({",
    );
    const frTs = await sources.readFile("locales/fr/auth.ts");
    expect(frTs).toContain('import type { TranslationOf } from "@typedintl/core";');
    expect(frTs).toContain('import type auth from "#locales/auth";');
    expect(frTs).toContain("} satisfies TranslationOf<typeof auth>;");
  });

  it("supports next-intl migration to .ts", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({ count: "{n, plural, one {# item} other {# items}}" }),
    });
    const res = await migrateCatalogs({ from: "next-intl" }, sources);
    expect(res.files).toHaveLength(1);
    const first = res.files[0];
    expect(first?.targetPath).toBe("locales/en/common.ts");
    expect(first?.content).toContain("{n, plural, one {# item} other {# items}}");
  });
});

describe("stateless TMS exportCatalog & importCatalog", () => {
  const sample = {
    auth: {
      login: "Sign in",
      greeting: "Hello, <bold>{name}</bold>!",
    },
    steps: ["First step", "Second step"],
  };

  it("round-trips JSON cleanly", () => {
    const exported = exportCatalog({ locale: "en", messages: sample, format: "json" });
    const imported = importCatalog(exported, "json");
    expect(imported.messages).toEqual(sample);
  });

  it("round-trips Gettext PO cleanly", () => {
    const exported = exportCatalog({
      locale: "fr",
      defaultLocale: "en",
      messages: {
        auth: {
          login: "Connexion",
          greeting: "Bonjour, <bold>{name}</bold> !",
        },
        steps: ["Première étape", "Deuxième étape"],
      },
      sourceMessages: sample,
      format: "po",
    });

    expect(exported).toContain("#. source: Sign in");
    const imported = importCatalog(exported, "po");
    expect(imported.locale).toBe("fr");
    expect(imported.messages).toEqual({
      auth: {
        login: "Connexion",
        greeting: "Bonjour, <bold>{name}</bold> !",
      },
      steps: ["Première étape", "Deuxième étape"],
    });
  });

  it.each(["po", "xliff"] as const)(
    "round-trips flat dotted keys and nested keys losslessly through %s",
    (format) => {
      const mixed = {
        "dot.key": "Flat",
        nested: { key: "Nested", "inner.dot": "Mixed" },
        "back\\slash": "B",
        list: ["a", "b"],
      };
      const exported = exportCatalog({ locale: "fr", messages: mixed, format });
      expect(importCatalog(exported, format).messages).toEqual(mixed);
      expect(importCatalog(exported, format, { unflatten: false }).messages).toEqual({
        "dot.key": "Flat",
        "nested.key": "Nested",
        "nested.inner.dot": "Mixed",
        "back\\slash": "B",
        "list.0": "a",
        "list.1": "b",
      });
    },
  );

  it.each(["po", "xliff", "json"] as const)(
    "keeps numeric object keys as keys through %s (no sparse array)",
    (format) => {
      const messages = {
        status: { "404": "Not found", "500": "Server error" },
        list: ["a", "b"],
        mixed: { "0": "zero", "2": "two" },
      };
      const exported = exportCatalog({ locale: "fr", messages, format });
      const imported = importCatalog(exported, format).messages;
      expect(imported).toEqual(messages);
      expect(Array.isArray(readNestedStr(imported, "status"))).toBe(false);
      expect(Array.isArray(readNestedStr(imported, "list"))).toBe(true);
    },
  );

  it("round-trips XLIFF 1.2 cleanly including ICU markup tags", () => {
    const exported = exportCatalog({
      locale: "de",
      defaultLocale: "en",
      messages: {
        auth: {
          login: "Anmelden",
          greeting: "Hallo, <bold>{name}</bold>!",
        },
        steps: ["Erster Schritt", "Zweiter Schritt"],
      },
      sourceMessages: sample,
      format: "xliff",
    });

    expect(exported).toContain('target-language="de"');
    expect(exported).toContain("&lt;bold&gt;{name}&lt;/bold&gt;");
    const imported = importCatalog(exported, "xliff");
    expect(imported.locale).toBe("de");
    expect(imported.messages).toEqual({
      auth: {
        login: "Anmelden",
        greeting: "Hallo, <bold>{name}</bold>!",
      },
      steps: ["Erster Schritt", "Zweiter Schritt"],
    });
  });
});

describe("runCli commands", () => {
  it("refuses unexpected positionals and reads -v only as the first argument", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const io = {
      stdout: (m: string) => stdout.push(m),
      stderr: (m: string) => stderr.push(m),
      createProvider: () =>
        createMemorySourceProvider({
          "locales/en.json": JSON.stringify({ hello: "Hello" }),
          "src/app.ts": `t("hello");`,
        }),
    };
    expect(await runCli(["check", "apps/web"], io)).toBe(2);
    expect(stderr.at(-1)).toContain('Unexpected argument "apps/web" for "check".');
    expect(await runCli(["gen", "errors", "extra"], io)).toBe(2);
    expect(stderr.at(-1)).toContain('Unexpected argument "extra" for "gen".');
    expect(await runCli(["contract", "diff", "a.json", "b.json", "c.json"], io)).toBe(2);
    expect(stderr.at(-1)).toContain('Unexpected argument "c.json" for "contract diff".');
    expect(await runCli(["import-registry", "a", "b", "--from", "typedintl"], io)).toBe(2);
    expect(stderr.at(-1)).toContain('Unexpected argument "b" for "import-registry".');

    // `-v` after a command is not --version: it is an unknown option there.
    stdout.length = 0;
    expect(await runCli(["check", "-v"], io)).toBe(2);
    expect(stdout).not.toContain(TYPEDINTL_CLI_VERSION);
    expect(await runCli(["-v"], io)).toBe(0);
    expect(stdout.at(-1)).toBe(TYPEDINTL_CLI_VERSION);
  });

  it("handles --version and check/migrate/export/import subcommands", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const memory = createMemorySourceProvider({
      "package.json": JSON.stringify({
        name: "app",
        imports: { "#locales/*": "./locales/en/*.ts" },
      }),
      "typedintl.config.json": JSON.stringify({ catalogs: "locales/{locale}/{namespace}.json" }),
      "locales/en/common.json": JSON.stringify({ hello: "Hello {{name}}" }),
      "src/app.ts": [
        'import common from "#locales/common";',
        'export const a = useTranslations(common)("hello", { name: "Ada" });',
        "",
      ].join("\n"),
    });

    const io = {
      stdout: (m: string) => stdout.push(m),
      stderr: (m: string) => stderr.push(m),
      createProvider: () => memory,
    };

    expect(await runCli(["--version"], io)).toBe(0);
    expect(stdout.at(-1)).toBe(TYPEDINTL_CLI_VERSION);

    // Check fails before migration: the catalog is JSON.
    expect(await runCli(["check", "--format", "json"], io)).toBe(1);
    expect(stdout.at(-1)).toContain("is a JSON catalog");

    // Migrate i18next -> namespace modules
    expect(await runCli(["migrate", "--from", "i18next", "--in-place"], io)).toBe(0);
    const migrated = await memory.readFile("locales/en/common.ts");
    expect(migrated).toContain('hello: "Hello {name}"');
    expect(stdout.at(-2)).toBe(
      'Set "catalogs": "locales/{locale}/{namespace}.ts" in the typedintl config.',
    );
    const config = { catalogs: "locales/{locale}/{namespace}.ts" };
    await memory.writeFile("typedintl.config.json", JSON.stringify(config));

    // Check passes after migration
    expect(await runCli(["check", "--format", "json"], io)).toBe(0);

    // Export PO from the project & import it back into the language file
    expect(
      await runCli(["export", "--format", "po", "--locale", "en", "--out", "out.po"], io),
    ).toBe(0);
    expect(await runCli(["import", "--format", "po", "--in", "out.po", "--locale", "en"], io)).toBe(
      0,
    );
    expect(await memory.readFile("locales/en/common.ts")).toBe(migrated);
    expect(stderr).toEqual([]);
  });
});

function makeIo(files: Record<string, string> = {}) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const memory = createMemorySourceProvider(files);
  return {
    stdout,
    stderr,
    io: {
      stdout: (message: string) => stdout.push(message),
      stderr: (message: string) => stderr.push(message),
      createProvider: () => memory,
    },
  };
}

describe("runCli UX", () => {
  it.each([
    ["check", "--fail-on-warnings"],
    ["migrate", "--dry-run"],
    ["export", "--source"],
    ["import", "--flat"],
  ])("prints per-command help for %s", async (command, flag) => {
    const { io, stdout } = makeIo();
    expect(await runCli([command, "--help"], io)).toBe(0);
    expect(stdout[0]).toContain(`Usage: typedintl ${command}`);
    expect(stdout[0]).toContain(flag);
    expect(stdout[0]).toContain("Example:");
  });

  it("names compile as removed in 0.6.0 instead of an unknown command", async () => {
    const { io, stderr } = makeIo();
    expect(await runCli(["compile", "--check"], io)).toBe(2);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toMatch(/^\[typedintl\] "typedintl compile" was removed in 0\.6\.0\./u);
    expect(stderr[0]).not.toContain("Unknown command");
  });

  it("wraps unknown options with a friendly, prefixed message", async () => {
    const { io, stderr } = makeIo();
    expect(await runCli(["check", "--bogus"], io)).toBe(2);
    expect(stderr).toEqual([
      '[typedintl] Unknown option "--bogus" for "check". Run "typedintl check --help".',
    ]);
  });

  it("prints one prefixed line per invalid config field and exits 2", async () => {
    const { io, stderr } = makeIo({
      "typedintl.config.json": JSON.stringify({ syntax: "yaml", workers: "many" }),
    });
    expect(await runCli(["check"], io)).toBe(2);
    const lines = stderr.join("\n").split("\n");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toMatch(/^\[typedintl\] Invalid config typedintl\.config\.json: \w+: /u);
    }
  });

  it("export and migrate default to the config defaultLocale", async () => {
    const { io, stdout } = makeIo({
      "typedintl.config.json": JSON.stringify({ defaultLocale: "de" }),
      "locales/de.json": JSON.stringify({ a: "A" }),
    });
    expect(await runCli(["export", "--format", "xliff", "--in", "locales/de.json"], io)).toBe(0);
    expect(stdout.at(-1)).toContain('source-language="de"');
    expect(stdout.at(-1)).toContain('target-language="de"');
    expect(
      await runCli(["export", "--format", "po", "--in", "locales/de.json", "-l", "fr"], io),
    ).toBe(0);
    expect(stdout.at(-1)).toContain("Language: fr");

    const migrate = makeIo({
      "typedintl.config.json": JSON.stringify({ defaultLocale: "de" }),
      "locales/de.json": JSON.stringify({ a: "A" }),
      "locales/fr.json": JSON.stringify({ a: "A" }),
    });
    expect(await runCli(["migrate", "--from", "json", "--in-place"], migrate.io)).toBe(0);
    const written = migrate.io.createProvider();
    expect(await written.readFile("locales/de/common.ts")).toContain("defineMessages({");
    expect(await written.readFile("locales/fr/common.ts")).toContain(
      "satisfies TranslationOf<typeof common>",
    );
  });

  it("prefixes validation errors", async () => {
    const { io, stderr } = makeIo();
    expect(await runCli(["check", "--format", "xml"], io)).toBe(2);
    expect(stderr[0]?.startsWith("[typedintl] ")).toBe(true);
  });

  it("fails with a warning when no source files match, unless --allow-empty", async () => {
    const files = { "locales/en.ts": 'export default { hello: "Hello" };\n' };
    const strict = makeIo(files);
    expect(await runCli(["check", "--format", "json"], strict.io)).toBe(1);
    expect(strict.stdout.join("")).toContain("no-files");

    const lenient = makeIo(files);
    expect(await runCli(["check", "--format", "json", "--allow-empty"], lenient.io)).toBe(0);
    expect(lenient.stdout.join("")).not.toContain("no-files");
  });

  it("says why an empty run fails, and passes when the config turns no-files off", async () => {
    const files = { "locales/en.ts": 'export default { hello: "Hello" };\n' };
    const strict = makeIo(files);
    expect(await runCli(["check"], strict.io)).toBe(1);
    expect(strict.stderr.join("\n")).toContain("No source files matched the include patterns");

    const off = makeIo({
      ...files,
      "typedintl.config.json": JSON.stringify({
        rules: { "no-files": "off", "unused-key": "off" },
      }),
    });
    expect(await runCli(["check"], off.io)).toBe(0);
    expect(off.stderr).toEqual([]);
  });
});

const mainLanguageFile = (words: string): string =>
  `import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages(${words});\n`;

/** A namespace-first app of namespace modules with one namespace still in JSON. */
const namespaceProject = (): Record<string, string> => ({
  "package.json": JSON.stringify({ name: "app", imports: { "#locales/*": "./locales/*/en.ts" } }),
  "typedintl.config.json": JSON.stringify({
    defaultLocale: "en",
    locales: ["en", "th"],
    catalogs: "locales/{namespace}/{locale}.ts",
    include: ["src/**/*.tsx"],
  }),
  // A sibling namespace, converted before.
  "locales/pages/auth/en.ts": mainLanguageFile(`{ title: "Sign in" }`),
  "locales/pages/auth/th.ts": [
    'import type { TranslationOf } from "@typedintl/core";',
    'import type pagesAuth from "#locales/pages/auth";',
    "",
    'export default { title: "เข้าสู่ระบบ" } satisfies TranslationOf<typeof pagesAuth>;',
    "",
  ].join("\n"),
  // The new namespace, in JSON.
  "locales/pages/courses/en.json": JSON.stringify({ list: "Courses", count: "{n} courses" }),
  "locales/pages/courses/th.json": JSON.stringify({ list: "คอร์ส", count: "{n} คอร์ส" }),
  "src/App.tsx": [
    'import auth from "#locales/pages/auth";',
    'import courses from "#locales/pages/courses";',
    'export const a = useTranslations(auth)("title");',
    'export const b = useTranslations(courses)("list");',
    'export const c = useTranslations(courses)("count", { n: 2 });',
    "",
  ].join("\n"),
});

describe("migrate --from json in a project of namespace modules", () => {
  it.each([["locales"], ["locales/pages/courses"]])(
    "writes only the namespace's language files, as its siblings are (--in %s)",
    async (input) => {
      const { io, stderr } = makeIo(namespaceProject());
      const memory = io.createProvider();
      expect(await runCli(["migrate", "--from", "json", "--in", input, "--in-place"], io)).toBe(0);
      expect(stderr).toEqual([]);
      // No aggregate index: nothing would import it.
      const written = await memory.listFiles(["**/*.ts"]);
      expect(written.toSorted()).toEqual([
        "locales/pages/auth/en.ts",
        "locales/pages/auth/th.ts",
        "locales/pages/courses/en.ts",
        "locales/pages/courses/th.ts",
      ]);
      expect(await memory.readFile("locales/pages/courses/en.ts")).toContain(
        "export default defineMessages({",
      );
      const thai = await memory.readFile("locales/pages/courses/th.ts");
      expect(thai).toContain('from "#locales/pages/courses";');
      expect(thai).toMatch(/\} satisfies TranslationOf<typeof \w+>;/u);
      // The JSON stays (migrate never deletes its inputs); the project checks clean.
      expect(await runCli(["check"], io)).toBe(0);
    },
  );
});
