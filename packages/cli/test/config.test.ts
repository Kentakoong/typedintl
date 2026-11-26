import { describe, expect, it } from "vitest";
import { loadCliConfig, parseCliConfig, safeParseCliConfig } from "../src/config.js";
import { createMemorySourceProvider } from "../src/source-provider.js";

describe("CLI config schema (zod/mini)", () => {
  it("applies default values when input is empty or undefined", () => {
    const cfg = parseCliConfig();
    expect(cfg.defaultLocale).toBe("en");
    expect(cfg.syntax).toBe("icu");
    expect(cfg.duplicateSeverity).toBe("warning");
    expect(cfg.duplicateMinLength).toBe(4);
    expect(cfg.hardcodedSeverity).toBe("warning");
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
      duplicateSeverity: "error",
      duplicateMinLength: 6,
      hardcodedSeverity: "off",
      failOnWarnings: true,
      workers: 4,
      rules: { "extra-key": "error" },
    });

    expect(cfg.defaultLocale).toBe("fr");
    expect(cfg.syntax).toBe("i18next");
    expect(cfg.workers).toBe(4);
    expect(cfg.rules?.["extra-key"]).toBe("error");
  });

  it("rejects invalid syntax or severity values", () => {
    const res = safeParseCliConfig({ syntax: "unknown", duplicateSeverity: "fatal" });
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
});
