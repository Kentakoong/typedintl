import { describe, expectTypeOf, it } from "vitest";
import { defineConfig, extendConfig } from "../../../src/config/index.js";

const base = defineConfig({
  locales: ["en", "de"],
  requiredLocales: ["en"],
  rules: { "unused-key": "off" },
  overrides: [{ files: ["a/**"], rules: { "hardcoded-text": "off" } }],
});

describe("extendConfig types", () => {
  it("merges rules and joins overrides and requiredLocales", () => {
    const config = extendConfig(base, {
      locales: ["en", "de", "fr"],
      rules: { "extra-key": "error" },
      requiredLocales: ["de"],
    });
    expectTypeOf(config.locales).toEqualTypeOf<readonly ["en", "de", "fr"]>();
    expectTypeOf(config.rules).toHaveProperty("unused-key");
    expectTypeOf(config.rules).toHaveProperty("extra-key");
    expectTypeOf(config.requiredLocales).items.toEqualTypeOf<"en" | "de">();
    expectTypeOf(config.overrides).not.toBeNever();
  });

  it("keeps the base's fields the config leaves out", () => {
    const config = extendConfig(base, { include: ["src/**"] });
    expectTypeOf(config.locales).toEqualTypeOf<readonly ["en", "de"]>();
    expectTypeOf(config.include).toEqualTypeOf<readonly ["src/**"]>();
  });
});
