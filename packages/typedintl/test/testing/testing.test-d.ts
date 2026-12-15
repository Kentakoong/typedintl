import { describe, expectTypeOf, it } from "vitest";
import type { LocalizedString, TranslationFn } from "../../src/core/index.js";
import { createTranslationMock, createTypedTranslationMock } from "../../src/testing/index.js";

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

describe("createTypedTranslationMock types", () => {
  const catalog = { home: { title: "Home", greeting: "Hello {name}" } } as const;
  type Home = (typeof catalog)["home"];
  const t = createTypedTranslationMock<Home>({ namespace: "home" });

  it("is typed as the catalog's translator", () => {
    expectTypeOf(t).toEqualTypeOf<TranslationFn<Home>>();
    expectTypeOf(t("title")).toEqualTypeOf<LocalizedString>();
  });

  it("refuses what the real translator refuses", () => {
    // @ts-expect-error A key the catalog lacks.
    t("titel");
    // @ts-expect-error A message with a param called without it.
    t("greeting");
    // @ts-expect-error A param the message does not take.
    t("greeting", { nam: "Ada" });
  });
});
