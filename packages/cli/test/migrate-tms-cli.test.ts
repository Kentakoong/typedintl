import { isObj } from "@typedintl/shared";
import { parseICU } from "typedintl/syntax/icu";

function readNestedStr(val: unknown, key: string): unknown {
  return isObj(val) ? val[key] : undefined;
}

function asStr(val: unknown): string {
  if (typeof val !== "string") throw new TypeError("Expected string");
  return val;
}
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { TYPEDINTL_CLI_VERSION } from "../src/index.js";
import { migrateCatalogObject, migrateCatalogs } from "../src/migrate.js";
import { createMemorySourceProvider } from "../src/source-provider.js";
import { exportCatalog, importCatalog } from "../src/tms.js";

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

  it("migrates .json catalogs to .ts with as const satisfies LocaleShape<typeof en>", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({ auth: { login: "Sign in" } }),
      "locales/fr.json": JSON.stringify({ auth: { login: "Connexion" } }),
    });

    const res = await migrateCatalogs({ from: "json", to: "ts", defaultLocale: "en" }, sources);
    expect(res.files).toHaveLength(2);

    const enTs = await sources.readFile("locales/en.ts");
    const frTs = await sources.readFile("locales/fr.ts");
    expect(enTs).toContain("export const en =");
    expect(enTs).toContain("as const;");
    expect(frTs).toContain('import type { LocaleShape } from "typedintl";');
    expect(frTs).toContain("as const satisfies LocaleShape<typeof en>;");
  });

  it("supports next-intl migration to .ts", async () => {
    const sources = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({ count: "{n, plural, one {# item} other {# items}}" }),
    });
    const res = await migrateCatalogs({ from: "next-intl", to: "ts" }, sources);
    expect(res.files).toHaveLength(1);
    const first = res.files[0];
    expect(first?.targetPath).toBe("locales/en.ts");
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
  it("handles --version and check/migrate/export/import subcommands", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const memory = createMemorySourceProvider({
      "locales/en.json": JSON.stringify({ hello: "Hello {{name}}" }),
      "src/app.ts": `t("hello", { name: "Ada" });`,
    });

    const io = {
      stdout: (m: string) => stdout.push(m),
      stderr: (m: string) => stderr.push(m),
      createProvider: () => memory,
    };

    expect(await runCli(["--version"], io)).toBe(0);
    expect(stdout.at(-1)).toBe(TYPEDINTL_CLI_VERSION);

    // Check fails before migration because {{name}} is not valid ICU
    expect(await runCli(["check", "--format", "json"], io)).toBe(1);

    // Migrate i18next -> icu
    expect(await runCli(["migrate", "--from", "i18next", "--to", "icu"], io)).toBe(0);
    expect(JSON.parse(await memory.readFile("locales/en.json"))).toEqual({
      hello: "Hello {name}",
    });

    // Check passes after migration
    expect(await runCli(["check", "--format", "json"], io)).toBe(0);

    // Export PO & import back
    expect(
      await runCli(
        [
          "export",
          "--format",
          "po",
          "--locale",
          "en",
          "--in",
          "locales/en.json",
          "--out",
          "out.po",
        ],
        io,
      ),
    ).toBe(0);
    expect(
      await runCli(["import", "--format", "po", "--in", "out.po", "--out", "roundtrip.json"], io),
    ).toBe(0);
    expect(JSON.parse(await memory.readFile("roundtrip.json"))).toEqual({
      hello: "Hello {name}",
    });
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

  it("wraps unknown options with a friendly, prefixed message", async () => {
    const { io, stderr } = makeIo();
    expect(await runCli(["check", "--bogus"], io)).toBe(2);
    expect(stderr).toEqual([
      '[typedintl] Unknown option "--bogus" for "check". Run "typedintl check --help".',
    ]);
  });

  it("prefixes validation errors", async () => {
    const { io, stderr } = makeIo();
    expect(await runCli(["check", "--format", "xml"], io)).toBe(2);
    expect(stderr[0]?.startsWith("[typedintl] ")).toBe(true);
  });

  it("fails with a warning when no source files match, unless --allow-empty", async () => {
    const files = { "locales/en.json": JSON.stringify({ hello: "Hello" }) };
    const strict = makeIo(files);
    expect(await runCli(["check", "--format", "json"], strict.io)).toBe(1);
    expect(strict.stdout.join("")).toContain("no-files");

    const lenient = makeIo(files);
    expect(await runCli(["check", "--format", "json", "--allow-empty"], lenient.io)).toBe(0);
    expect(lenient.stdout.join("")).not.toContain("no-files");
  });
});
