import type { ReactNode } from "react";
import { describe, expectTypeOf, it } from "vitest";
import {
  createIntl,
  type CatalogObject,
  type LocalizedString,
  type RegisteredCatalog,
  type RegisteredLocale,
  type RegisteredSyntax,
} from "../../src/core/index.js";
import type { GetTranslationsFn } from "../../src/providers/next/client.js";
import {
  createReactIntl,
  T,
  useLocale,
  useTranslations,
  type IntlContextValue,
  type ReactTranslationFn,
  type TProps,
} from "../../src/providers/react/index.js";

const en = {
  greeting: "Hello {name}",
  plain: "Plain",
  rich: "Read <b>{topic}</b>",
  status: { on: "<b>On</b>", off: "Off" },
  cart: { total: "Total {sum}", empty: "Empty" },
} as const;

const intl = createIntl({ defaultLocale: "en", locales: { en, fr: en } });
const bound = createReactIntl(intl);
declare const getTranslations: GetTranslationsFn;

describe("typedintl/providers/react types", () => {
  it("binds useTranslations, useLocale, and useOnLocaleChange to the intl instance", () => {
    const t = bound.useTranslations();
    expectTypeOf(t("plain")).toEqualTypeOf<LocalizedString>();
    t("greeting", { name: "Ada" });

    // @ts-expect-error unknown key
    t("nope");

    // @ts-expect-error missing required params
    t("greeting");

    // @ts-expect-error extra params
    t("greeting", { name: "Ada", extra: 1 });

    const tCart = bound.useTranslations("cart");
    tCart("total", { sum: "1" });
    // @ts-expect-error a placeholder takes a string, not a number
    tCart("total", { sum: 1 });
    expectTypeOf(tCart("empty")).toEqualTypeOf<LocalizedString>();

    // @ts-expect-error scope is inferred from the literal, so root keys are not in scope
    tCart("greeting", { name: "Ada" });

    // @ts-expect-error unknown scope
    bound.useTranslations("nope");

    const [locale, setLocale] = bound.useLocale();
    expectTypeOf(locale).toEqualTypeOf<"en" | "fr">();

    // @ts-expect-error unknown locale
    void setLocale("de");

    bound.useOnLocaleChange((l) => {
      expectTypeOf(l).toEqualTypeOf<"en" | "fr">();
    });
    expectTypeOf(bound.useNow()).toEqualTypeOf<Date>();
  });

  it("exposes descriptive IntlContextValue fields", () => {
    expectTypeOf<IntlContextValue>().toHaveProperty("intl");
    expectTypeOf<IntlContextValue["now"]>().toEqualTypeOf<Date | number | undefined>();
    // @ts-expect-error renamed from `i` to `intl`
    expectTypeOf<IntlContextValue>().toHaveProperty("i");
  });

  it("returns ReactNode for rich messages rendered through the rich-text wrapper", () => {
    const t = bound.useTranslations();
    expectTypeOf(t("rich", { topic: "x", b: (c): ReactNode => c })).toEqualTypeOf<ReactNode>();
    expectTypeOf(t("rich", { topic: "x", b: (c) => `*${c}*` })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(
      t(($) => $.rich, { topic: "x", b: (c): ReactNode => c }),
    ).toEqualTypeOf<ReactNode>();
    expectTypeOf(t.match("status", "on", { b: (c): ReactNode => c })).toEqualTypeOf<ReactNode>();
  });

  it("requires <T> params exactly when the message has required params", () => {
    void bound.T({ id: "plain" });
    void bound.T({ id: "greeting", params: { name: "Ada" } });

    // @ts-expect-error missing required params
    void bound.T({ id: "greeting" });

    // @ts-expect-error unknown key
    void bound.T({ id: "nope" });

    // @ts-expect-error extra param
    void bound.T({ id: "greeting", params: { name: "Ada", extra: 1 } });

    const props: TProps<typeof en, "greeting"> = { id: "greeting", params: { name: "Ada" } };
    void props;

    // @ts-expect-error generic TProps also requires params
    const missing: TProps<typeof en, "greeting"> = { id: "greeting" };
    void missing;
  });

  it("keeps unbound hooks untyped when Register is not augmented", async () => {
    // Augmented registries are covered by test/fixtures/register (a separate program).
    expectTypeOf<RegisteredCatalog>().toEqualTypeOf<CatalogObject>();
    expectTypeOf<RegisteredLocale>().toEqualTypeOf<string>();
    expectTypeOf<RegisteredSyntax>().toEqualTypeOf<"simple">();
    const t = useTranslations();
    expectTypeOf(t).toEqualTypeOf<ReactTranslationFn<CatalogObject>>();
    t("any.dynamic.key");
    t.match("status", "active");
    t.match("errors.http", 404, { url: "/" });
    if (t.has("any.key")) t("any.key");
    const [locale] = useLocale();
    expectTypeOf(locale).toEqualTypeOf<string>();
    void T({ id: "any.dynamic.key" });
    const tServer = await getTranslations();
    expectTypeOf(tServer).toEqualTypeOf<ReactTranslationFn<CatalogObject>>();
  });
});
