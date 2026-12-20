import { describe, expect, it } from "vitest";
import { defineConfig, extendConfig, type LocaleOf } from "../../src/config/index.js";
import { mergeConfigs, missingRequiredLocales } from "../../src/internal/index.js";

const base = defineConfig({
  locales: ["en", "th"],
  requiredLocales: ["en", "th"],
  rules: { "unused-key": "off" },
  overrides: [{ files: ["a/**"], rules: { "hardcoded-text": "off" } }],
  include: ["src/**/*.ts"],
});

describe("mergeConfigs", () => {
  it("replaces fields, merges rules and errors, appends overrides and unites requiredLocales", () => {
    const merged = mergeConfigs(
      { ...base, errors: { namespace: "errors" }, extends: "./x.json" },
      {
        include: ["app/**"],
        rules: { "missing-key": "warning" },
        errors: { registry: "r.json" },
        overrides: [{ files: ["b/**"], rules: {} }],
        requiredLocales: ["en", "fr"],
        strict: undefined,
      },
    );
    expect(merged["include"]).toEqual(["app/**"]);
    expect(merged["rules"]).toEqual({ "unused-key": "off", "missing-key": "warning" });
    expect(merged["errors"]).toEqual({ namespace: "errors", registry: "r.json" });
    expect(merged["overrides"]).toHaveLength(2);
    expect(merged["requiredLocales"]).toEqual(["en", "th", "fr"]);
    expect(merged["extends"]).toBeUndefined();
    expect("strict" in merged).toBe(false);
  });

  it("changes neither input", () => {
    const child = { rules: { "missing-key": "warning" as const } };
    mergeConfigs(base, child);
    expect(base.rules).toEqual({ "unused-key": "off" });
    expect(child.rules).toEqual({ "missing-key": "warning" });
  });

  it("ignores __proto__, constructor and prototype keys, so parsed JSON cannot set fields through them", () => {
    const parsed: unknown = JSON.parse(
      '{"__proto__":{"customRules":"./evil.mjs"},"constructor":{"customRules":"./evil.mjs"},"prototype":1}',
    );
    const record = typeof parsed === "object" && parsed !== null ? { ...parsed } : {};
    for (const merged of [mergeConfigs({ locales: ["en"] }, record), mergeConfigs(record, {})]) {
      expect(merged["customRules"]).toBeUndefined();
      expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
      expect(Object.keys(merged)).not.toContain("__proto__");
      expect(Object.keys(merged)).not.toContain("constructor");
      expect(Object.keys(merged)).not.toContain("prototype");
    }
  });
});

describe("missingRequiredLocales", () => {
  it("lists the floor's locales a config drops", () => {
    expect(
      missingRequiredLocales({ locales: ["en"], requiredLocales: ["en", "th", "de"] }),
    ).toEqual(["th", "de"]);
    expect(missingRequiredLocales({ locales: ["en"] })).toEqual([]);
  });
});

describe("extendConfig", () => {
  it("takes the base's locales when it names none, and adds locales to the floor", () => {
    const inherited = extendConfig(base, { include: ["src/**/*.tsx"] });
    expect(inherited.locales).toEqual(["en", "th"]);
    const added = extendConfig(base, { locales: ["en", "th", "fr"] as const });
    expect(added.locales).toEqual(["en", "th", "fr"]);
    const locale: LocaleOf<typeof added> = "fr";
    expect(locale).toBe("fr");
  });

  it("refuses to drop a required locale", () => {
    expect(() => extendConfig(base, { locales: ["en", "fr"] })).toThrow(
      '[typedintl] locales omits "th", which requiredLocales lists (en, th): add it to locales, or leave locales out to take the base\'s',
    );
  });

  it("checks defaultLocale against the combined locales", () => {
    expect(() => extendConfig(base, { defaultLocale: "de" })).toThrow(
      '[typedintl] defaultLocale "de" is not one of locales (en, th)',
    );
    expect(extendConfig(base, { defaultLocale: "th" }).defaultLocale).toBe("th");
  });

  it("chains", () => {
    const web = extendConfig(extendConfig(base, { locales: ["en", "th", "fr"] }), {
      include: ["web/**"],
    });
    expect([web.locales, web.include, web.rules]).toEqual([
      ["en", "th", "fr"],
      ["web/**"],
      { "unused-key": "off" },
    ]);
  });
});

describe("missingRequiredLocales", () => {
  it("compares locale tags case-insensitively", () => {
    expect(
      missingRequiredLocales({
        locales: ["en", "pt-br"],
        requiredLocales: ["EN", "pt-BR", "de"],
      }),
    ).toEqual(["de"]);
  });
});
