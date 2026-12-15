import { describe, expectTypeOf, it } from "vitest";
import { createTranslationMock } from "../../src/testing/index.js";

describe("createTranslationMock types", () => {
  const t = createTranslationMock({ namespace: "pages.home" });

  it("returns a string for a key with no renderer", () => {
    expectTypeOf(t("title")).toEqualTypeOf<string>();
    expectTypeOf(t("greeting", { name: "Ada", count: 2 })).toEqualTypeOf<string>();
    expectTypeOf(t.scope("hero")("title")).toEqualTypeOf<string>();
  });

  it("may return rendered parts when a renderer is passed or the input is a descriptor", () => {
    expectTypeOf(t("terms", { link: (chunks: string) => chunks })).toEqualTypeOf<
      string | readonly unknown[]
    >();
    expectTypeOf(t({ key: "terms" })).toEqualTypeOf<string | readonly unknown[]>();
  });
});
