import {
  defineI18n as defineCoreI18n,
  type LocalizedString,
  type SyntaxAdapter,
} from "@typedintl/core";
import { bindErrors, type ErrorClient } from "@typedintl/core/errors";
import { createReactI18n } from "@typedintl/core/providers/react";
import { i18nextSyntax } from "@typedintl/core/syntax/i18next";
import { createIntl, defineI18n, icuSyntax } from "@typedintl/core/syntax/icu";
import * as precompiled from "@typedintl/core/syntax/icu/precompiled";
import { describe, expectTypeOf, it } from "vitest";
import { apiErrors, enErrors, type ApiErrors } from "../fixtures/error-contract.js";

const en = { items: "{count, plural, one {# item} other {# items}}", hi: "Hi {name}" } as const;

describe("createIntl / defineI18n from the ICU entries", () => {
  it("type params with the ICU syntax when syntax is omitted", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en } });
    expectTypeOf(intl.t("items", { count: 2 })).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error -- count is a number in ICU
    intl.t("items", { count: "2" });

    const i18n = defineI18n({ messages: en, locales: ["en", "de"] });
    expectTypeOf(i18n.intl.t("hi", { name: "Ada" })).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error -- count is a number in ICU
    i18n.intl.t("items", { count: "2" });
    expectTypeOf(precompiled.defineI18n).toEqualTypeOf(defineI18n);
    expectTypeOf(precompiled.createIntl).toEqualTypeOf(createIntl);
  });

  it("checks config.syntax against the ICU default", () => {
    defineI18n({ config: { locales: ["en"], syntax: "icu" }, messages: en });
    // @ts-expect-error -- the default is ICU, the config names i18next
    defineI18n({ config: { locales: ["en"], syntax: "i18next" }, messages: en });
    defineI18n({
      config: { locales: ["en"], syntax: "i18next" },
      messages: { hi: "Hi {{name}}" },
      syntax: i18nextSyntax(),
    });
    // @ts-expect-error -- only an adapter: "simple" would bundle the simple syntax
    defineI18n({ messages: en, syntax: "simple" });
    // Review finding M4: the ICU entry formats with ICU, so a "simple" config is an error too.
    // @ts-expect-error -- config.syntax "simple" with the ICU entry
    defineI18n({ config: { locales: ["en"], syntax: "simple" }, messages: en });
    // @ts-expect-error -- config.syntax "simple" with the precompiled ICU entry
    precompiled.defineI18n({ config: { locales: ["en"], syntax: "simple" }, messages: en });
    defineCoreI18n({
      config: { locales: ["en"], syntax: "simple" },
      messages: { hi: "Hi {name}" },
    });
  });

  it("matches defineI18n from the core entry given icuSyntax", () => {
    const lean = defineI18n({ messages: en, locales: ["en", "de"] });
    const core = defineCoreI18n({ messages: en, locales: ["en", "de"], syntax: icuSyntax });
    expectTypeOf(lean).toEqualTypeOf(core);
    expectTypeOf(icuSyntax).toExtend<SyntaxAdapter<"icu">>();
  });

  it("createReactI18n types the hooks from a defineI18n result", () => {
    const i18n = createReactI18n(defineI18n({ messages: en, locales: ["en", "de"] }));
    expectTypeOf(i18n.locales).toEqualTypeOf<readonly ("en" | "de")[]>();
    expectTypeOf(i18n.useLocale).returns.toEqualTypeOf<
      readonly ["en" | "de", (locale: "en" | "de") => Promise<void>]
    >();
    expectTypeOf(i18n).not.toHaveProperty("useErrorClient");
  });

  // Review finding L9: keys and params through the bound hooks.
  it("createReactI18n types keys and params of the bound translator", () => {
    const { useTranslations } = createReactI18n(defineI18n({ messages: en, locales: ["en"] }));
    const t = useTranslations();
    expectTypeOf(t("items", { count: 2 })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(t("hi", { name: "Ada" })).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error -- unknown key
    t("missing");
    // @ts-expect-error -- count is a number in ICU
    t("items", { count: "2" });
    // @ts-expect-error -- name is required
    t("hi");
  });

  it("createReactI18n adds a typed useErrorClient with an errors binding", () => {
    const i18n = createReactI18n(
      defineI18n({
        messages: { errors: enErrors },
        locales: ["en"],
        errors: bindErrors(apiErrors),
      }),
    );
    expectTypeOf(i18n.useErrorClient).returns.toEqualTypeOf<ErrorClient<ApiErrors>>();
    expectTypeOf(i18n.errors).toEqualTypeOf<ErrorClient<ApiErrors>>();
  });
});
