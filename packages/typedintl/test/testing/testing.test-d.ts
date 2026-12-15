import type { ReactNode } from "react";
import { describe, expectTypeOf, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import type { LocalizedString, TranslationFn } from "../../src/core/index.js";
import type { ReactIntl } from "../../src/providers/react/index.js";
import {
  createTranslationMock,
  createTypedTranslationMock,
  createUseLocaleMock,
  createUseTranslationsMock,
} from "../../src/testing/index.js";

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

describe("hook mock types", () => {
  const catalog = { pages: { home: { title: "Home", greeting: "Hello {name}" } } } as const;
  type App = ReactIntl<typeof catalog, "en" | "th">;

  it("stand where the bound hooks go", () => {
    const useTranslations: App["useTranslations"] = createUseTranslationsMock<
      typeof catalog,
      "simple",
      ReactNode
    >();
    const useLocale: App["useLocale"] = createUseLocaleMock<"en" | "th">("en");
    expectTypeOf(useLocale()[0]).toEqualTypeOf<"en" | "th">();
    expectTypeOf(useTranslations).toBeFunction();
  });

  it("refuses what the bound hooks refuse", () => {
    const useTranslations = createUseTranslationsMock<typeof catalog>();
    const t = useTranslations("pages.home");
    // @ts-expect-error A namespace the catalog lacks.
    useTranslations("pages.about");
    // @ts-expect-error A key outside the namespace.
    t("subtitle");
    // @ts-expect-error A message with a param called without it.
    t("greeting");
    // @ts-expect-error A locale the app lacks.
    createUseLocaleMock<"en" | "th">("xx");
  });
});

describe("hook mock with intl types", () => {
  const catalog = { pages: { home: { title: "Home" } } } as const;
  const other = { other: { title: "Other" } } as const;
  type App = ReactIntl<typeof catalog, "en">;

  it("stands where the bound hook goes, and takes only an instance of the same catalog", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
    const otherIntl = createIntl({ defaultLocale: "en", locales: { en: other } });
    const useTranslations: App["useTranslations"] = createUseTranslationsMock<
      typeof catalog,
      "simple",
      ReactNode
    >({ intl });
    expectTypeOf(useTranslations).toBeFunction();
    // @ts-expect-error An instance of another catalog.
    createUseTranslationsMock<typeof catalog>({ intl: otherIntl });
  });
});
