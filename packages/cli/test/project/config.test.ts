import { describe, expect, it } from "vitest";
import { loadCliConfig, parseCliConfig, safeParseCliConfig } from "../../src/project/config.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

describe("CLI config schema (zod/mini)", () => {
  it("applies default values when input is empty or undefined", () => {
    const cfg = parseCliConfig();
    expect(cfg.defaultLocale).toBe("en");
    expect(cfg.syntax).toBe("icu");
    expect(cfg.duplicateMinLength).toBe(4);
    expect(cfg.ignoreComponents).toEqual(["Code", "Pre", "Icon", "Svg"]);
    expect(cfg.failOnWarnings).toBe(false);
    expect(cfg.workers).toBe(true);
  });

  it("validates custom configuration options", () => {
    const cfg = parseCliConfig({
      defaultLocale: "fr",
      locales: ["fr", "en"],
      catalogs: { fr: "i18n/fr.ts", en: "i18n/en.ts" },
      syntax: "i18next",
      dynamicPrefixes: ["errors."],
      ignoreUnused: ["legacy.*"],
      allowedStrings: ["Acme"],
      ignoreComponents: ["Code", "BrandLogo"],
      duplicateMinLength: 6,
      rules: { "extra-key": "error", "duplicate-value": "error", "hardcoded-text": "off" },
      failOnWarnings: true,
      workers: 4,
    });

    expect(cfg.defaultLocale).toBe("fr");
    expect(cfg.syntax).toBe("i18next");
    expect(cfg.workers).toBe(4);
    expect(cfg.rules?.["extra-key"]).toBe("error");
  });

  it("rejects the removed severity knobs in favour of rules", () => {
    expect(safeParseCliConfig({ hardcodedSeverity: "off" }).success).toBe(false);
    expect(safeParseCliConfig({ duplicateSeverity: "error" }).success).toBe(false);
  });

  it("rejects invalid syntax or severity values", () => {
    const res = safeParseCliConfig({ syntax: "unknown", rules: { "duplicate-value": "fatal" } });
    expect(res.success).toBe(false);
  });

  it("loads typedintl.config.json from SourceProvider", async () => {
    const provider = createMemorySourceProvider({
      "typedintl.config.json": JSON.stringify({
        defaultLocale: "de",
        syntax: "simple",
        allowedStrings: ["OK"],
      }),
    });
    const cfg = await loadCliConfig(provider);
    expect(cfg.defaultLocale).toBe("de");
    expect(cfg.syntax).toBe("simple");
    expect(cfg.allowedStrings).toEqual(["OK"]);
  });

  it("names the file and each invalid field, and the file on JSON syntax errors", async () => {
    const invalid = createMemorySourceProvider({
      "typedintl.config.json": JSON.stringify({ syntax: "yaml", rules: { "unused-key": "loud" } }),
    });
    const error = await loadCliConfig(invalid).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    const lines = error instanceof Error ? error.message.split("\n") : [];
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Invalid config typedintl\.config\.json: syntax: /u);
    expect(lines[1]).toMatch(/^Invalid config typedintl\.config\.json: rules\.unused-key: /u);

    const broken = createMemorySourceProvider({ ".typedintlrc.json": "{ nope" });
    await expect(loadCliConfig(broken)).rejects.toThrow(/^Invalid config \.typedintlrc\.json: /u);

    const bom = createMemorySourceProvider({
      "typedintl.config.json": '\uFEFF{"defaultLocale":"fr"}',
    });
    expect((await loadCliConfig(bom)).defaultLocale).toBe("fr");
  });

  it("rejects unknown keys in JSON configs with a suggestion (CLI-12)", async () => {
    const typo = createMemorySourceProvider({
      "typedintl.config.json": JSON.stringify({
        $schema: "./node_modules/@typedintl/cli/schema.json",
        ignoreUnsed: ["legacy."],
        errors: { registry: "errors.json", namespaces: "x" },
      }),
    });
    const message = await loadCliConfig(typo).then(
      () => "",
      (err: unknown) => (err instanceof Error ? err.message : ""),
    );
    const lines = message.split("\n").toSorted();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(
      /^Invalid config typedintl\.config\.json: \(root\): unknown key "ignoreUnsed" \(did you mean "ignoreUnused"\?\); valid keys: /u,
    );
    expect(lines[1]).toMatch(/errors: unknown key "namespaces" \(did you mean "namespace"\?\)/u);
    expect(safeParseCliConfig({ notAKey: true }).success).toBe(false);
  });

  it("names compileOut as removed in 0.6.0, alongside any unknown key", async () => {
    const stale = createMemorySourceProvider({
      "typedintl.config.json": JSON.stringify({
        compileOut: "src/i18n/icu.compiled.ts",
        strct: true,
      }),
    });
    const message = await loadCliConfig(stale).then(
      () => "",
      (err: unknown) => (err instanceof Error ? err.message : ""),
    );
    expect(message).toMatch(
      /^Invalid config typedintl\.config\.json: \(root\): "compileOut" was removed in 0\.6\.0 with "typedintl compile": delete it\./u,
    );
    expect(message).toContain('unknown key "strct" (did you mean "strict"?)');
    expect(message).not.toMatch(/unknown keys? "compileOut"/u);
    expect(safeParseCliConfig({ compileOut: "x.ts" }).success).toBe(false);
  });

  it("keys rules by rule ID and lists the valid ones (CLI-12)", async () => {
    const typo = createMemorySourceProvider({
      "typedintl.config.json": JSON.stringify({ rules: { "missing-keys": "off" } }),
    });
    await expect(loadCliConfig(typo)).rejects.toThrow(
      /rules: unknown rule "missing-keys" \(did you mean "missing-key"\?\); valid rules: missing-key, /u,
    );
    expect(
      parseCliConfig({ rules: { "dynamic-key": "off", "duplicate-key": "warning" } }).rules,
    ).toEqual({ "dynamic-key": "off", "duplicate-key": "warning" });
  });
});
