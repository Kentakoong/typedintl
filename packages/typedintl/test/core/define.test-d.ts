import type { ReactNode } from "react";
import { describe, expectTypeOf, it } from "vitest";
import { defineConfig, type TypedintlConfig } from "../../src/config/index.js";
import {
  defineI18n,
  glob,
  type AssertLocales,
  type DefaultLocaleOf,
  type IntlInstance,
  type LocaleOf,
  type LocaleParity,
} from "../../src/core/index.js";
import { bindErrors, type ErrorClient } from "../../src/errors/index.js";
import { defineI18n as defineReactI18n } from "../../src/providers/react/index.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { createICUSyntax as createPrecompiledSyntax } from "../../src/syntax/icu/precompiled/index.js";
import { apiErrors, enErrors, type ApiErrors } from "../fixtures/error-contract.js";

const en = {
  hello: "Hello, {name}!",
  inbox: "{count, plural, one {# message} other {# messages}}",
  nav: { home: "Home" },
} as const;

describe("defineConfig", () => {
  it("keeps literal locales", () => {
    const config = defineConfig({ locales: ["en", "de"], lazy: ["checkout"] });
    expectTypeOf<LocaleOf<typeof config>>().toEqualTypeOf<"en" | "de">();
    expectTypeOf<DefaultLocaleOf<typeof config>>().toEqualTypeOf<"en">();
    expectTypeOf(config).toExtend<TypedintlConfig>();
  });

  it("types defaultLocale against locales", () => {
    const config = defineConfig({ locales: ["en", "de"], defaultLocale: "de" });
    expectTypeOf<DefaultLocaleOf<typeof config>>().toEqualTypeOf<"de">();
    // @ts-expect-error -- "fr" is not one of locales
    defineConfig({ locales: ["en", "de"], defaultLocale: "fr" });
    // @ts-expect-error -- at least one locale
    defineConfig({ locales: [] });
  });

  it("a catalogs entry is a pattern", () => {
    const pattern = "locales/{namespace}/{locale}.ts";
    defineConfig({ locales: ["en"], catalogs: [{ pattern }] });
  });

  it("leaves locales, and every other field, to the bases a config extends", () => {
    const pattern = "locales/{namespace}/{locale}.ts";
    const config = defineConfig({ extends: "./base.ts", catalogs: [{ pattern }] });
    expectTypeOf(config.extends).toEqualTypeOf<"./base.ts">();
    defineConfig({ extends: ["./a.json", "./b.json"] });
    // A default locale the base's locales hold, which this file cannot see.
    defineConfig({ extends: "./base.ts", defaultLocale: "th" });
    // Locales of its own still bound its default locale.
    // @ts-expect-error -- "fr" is not one of locales
    defineConfig({ extends: "./base.ts", locales: ["en"], defaultLocale: "fr" });
    // @ts-expect-error -- no locales and no base to take them from
    defineConfig({ catalogs: [{ pattern }] });
    // A config that leaves locales to its base is the CLI's: the app's runtime cannot read it.
    // @ts-expect-error -- defineI18n needs locales
    defineI18n({ config, messages: en });
    // Bases listed elsewhere, as a plain string array.
    const bases: string[] = ["./a.json"];
    defineConfig({ extends: bases, defaultLocale: "th" });
  });

  it("refuses a field a config does not have, such as a misspelt one", () => {
    // @ts-expect-error -- `local` is not a config field
    defineConfig({ locales: ["en"], local: "en" });
    // @ts-expect-error -- `catalog` is not a config field
    defineConfig({ extends: "./base.ts", catalog: "locales/{locale}.ts" });
    expectTypeOf(defineConfig({ locales: ["en"], defaultLocale: "en" }).locales).toEqualTypeOf<
      readonly ["en"]
    >();
  });
});

describe("defineI18n (core)", () => {
  it("resolves locales from the config", () => {
    const config = defineConfig({ locales: ["en", "de", "th"] });
    const i18n = defineI18n({ config, messages: en });
    expectTypeOf<LocaleOf<typeof i18n>>().toEqualTypeOf<"en" | "de" | "th">();
    expectTypeOf(i18n.defaultLocale).toEqualTypeOf<"en">();
    expectTypeOf(i18n.intl).toEqualTypeOf<IntlInstance<typeof en, "en" | "de" | "th">>();
    expectTypeOf(i18n.forLocale).parameter(0).toEqualTypeOf<"en" | "de" | "th">();
  });

  it("resolves locales from inline options and the load map", () => {
    const inline = defineI18n({ locales: ["fr", "en"], messages: en });
    expectTypeOf<LocaleOf<typeof inline>>().toEqualTypeOf<"fr" | "en">();
    expectTypeOf(inline.defaultLocale).toEqualTypeOf<"fr">();
    const mapped = defineI18n({ messages: en, load: { de: en, th: () => Promise.resolve(en) } });
    expectTypeOf<LocaleOf<typeof mapped>>().toEqualTypeOf<"en" | "de" | "th">();
    const custom = defineI18n({ defaultLocale: "de", messages: en });
    expectTypeOf<LocaleOf<typeof custom>>().toEqualTypeOf<"de">();
  });

  it("defaults to the simple syntax and opts into ICU with an adapter", () => {
    const simpleDefault = defineI18n({ messages: en });
    expectTypeOf(simpleDefault.intl).toEqualTypeOf<IntlInstance<typeof en, "en">>();
    simpleDefault.intl.t("hello", { name: "Ada" });
    // @ts-expect-error -- missing param
    simpleDefault.intl.t("hello");
    const icu = defineI18n({ messages: en, syntax: icuSyntax });
    expectTypeOf(icu.intl).toEqualTypeOf<IntlInstance<typeof en, "en", "icu">>();
    icu.intl.t("hello", { name: "Ada" });
    icu.intl.t("inbox", { count: 2 });
    // @ts-expect-error -- missing ICU param
    icu.intl.t("hello");
    // @ts-expect-error -- unknown key
    icu.intl.t("nope");
    const simple = defineI18n({
      config: defineConfig({ locales: ["en"], syntax: "simple" }),
      messages: { hi: "Hi {name}" },
    });
    expectTypeOf(simple.intl).toEqualTypeOf<IntlInstance<{ readonly hi: "Hi {name}" }, "en">>();
    const adapter = defineI18n({
      syntax: { id: "upper", format: (template: string) => template },
      messages: { hi: "Hi" },
    });
    expectTypeOf(adapter.intl).toEqualTypeOf<IntlInstance<{ readonly hi: "Hi" }, "en", "upper">>();
  });

  it("requires the adapter when the config names icu or i18next", () => {
    const config = defineConfig({ locales: ["en"], syntax: "icu" });
    // @ts-expect-error -- config.syntax is "icu": pass syntax: icuSyntax
    defineI18n({ config, messages: en });
    const withIcu = defineI18n({ config, messages: en, syntax: icuSyntax });
    expectTypeOf(withIcu.intl).toEqualTypeOf<IntlInstance<typeof en, "en", "icu">>();
    defineI18n({ config, messages: en, syntax: createPrecompiledSyntax() });
    // @ts-expect-error -- the adapter id must match config.syntax
    defineI18n({ config, messages: en, syntax: i18nextSyntax });
    const i18next = defineConfig({ locales: ["en"], syntax: "i18next" });
    // @ts-expect-error -- config.syntax is "i18next": pass syntax: i18nextSyntax
    defineI18n({ config: i18next, messages: { hi: "Hi {{name}}" } });
    defineI18n({ config: i18next, messages: { hi: "Hi {{name}}" }, syntax: i18nextSyntax });
    // @ts-expect-error -- syntax names other than "simple" need their adapter
    defineI18n({ messages: en, syntax: "icu" });
  });

  it("checks eager load-map catalogs against the default catalog", () => {
    // @ts-expect-error -- `nav` is missing from the German catalog
    defineI18n({ messages: en, load: { de: { hello: "Hallo", inbox: "x" } } });
    defineI18n({ messages: en, load: glob({}) });
  });

  it("isLocale narrows", () => {
    const i18n = defineI18n({ messages: en, load: { de: en } });
    const value: unknown = "de";
    if (i18n.isLocale(value)) expectTypeOf(value).toEqualTypeOf<"en" | "de">();
  });
});

describe("defineI18n errors", () => {
  const errors = bindErrors(apiErrors);

  it("binds an error client to the instance and its pinned views", () => {
    const i18n = defineI18n({
      locales: ["en", "th"],
      messages: { errors: enErrors },
      syntax: icuSyntax,
      errors,
    });
    expectTypeOf(i18n.errors).toEqualTypeOf<ErrorClient<ApiErrors>>();
    expectTypeOf(i18n.forLocale("th").errors).toEqualTypeOf<ErrorClient<ApiErrors>>();
    const plain = defineI18n({ messages: en });
    expectTypeOf(plain).not.toHaveProperty("errors");
  });

  it("checks the default catalog's errors section against the registry", () => {
    // @ts-expect-error -- messages for most codes are missing
    defineI18n({
      messages: { errors: { generic: enErrors.generic, support: enErrors.support } },
      syntax: icuSyntax,
      errors,
    });
    // @ts-expect-error -- no errors section at all
    defineI18n({ messages: { hello: "Hi" }, syntax: icuSyntax, errors });
    const { useErrorClient } = defineReactI18n({
      messages: { errors: enErrors },
      syntax: icuSyntax,
      errors,
    });
    expectTypeOf(useErrorClient).returns.toEqualTypeOf<ErrorClient<ApiErrors>>();
  });

  it("checks the errors section with the instance's syntax", () => {
    // Plain objects are enough: defineI18n checks them, so errorMessages() is optional here.
    const errorsSection = { ...enErrors };
    defineI18n({ messages: { errors: errorsSection }, syntax: icuSyntax, errors });
    const icuConfig = defineConfig({ locales: ["en"], syntax: "icu" });
    defineI18n({
      config: icuConfig,
      messages: { errors: errorsSection },
      syntax: icuSyntax,
      errors,
    });
    // @ts-expect-error -- ICU plurals and formats are not simple-syntax params
    defineI18n({ messages: { errors: errorsSection }, errors });
  });

  it("checks the section named by the binding's namespace", () => {
    const apiBinding = bindErrors(apiErrors, { namespace: "apiErrors" });
    defineI18n({ messages: { apiErrors: enErrors }, syntax: icuSyntax, errors: apiBinding });
    // @ts-expect-error -- the binding reads "apiErrors", the messages only have "errors"
    defineI18n({ messages: { errors: enErrors }, syntax: icuSyntax, errors: apiBinding });
    // @ts-expect-error -- "apiErrors" is incomplete for the registry
    defineI18n({
      messages: { apiErrors: { generic: enErrors.generic, support: enErrors.support } },
      syntax: icuSyntax,
      errors: apiBinding,
    });
  });
});

describe("defineI18n (React)", () => {
  it("returns hooks typed without Register", () => {
    const { useTranslations, useLocale, T, IntlProvider, ready } = defineReactI18n({
      messages: en,
      load: { de: en },
    });
    const t = useTranslations();
    expectTypeOf(t("hello", { name: "Ada" })).toExtend<ReactNode>();
    // @ts-expect-error -- missing param
    t("hello");
    const nav = useTranslations("nav");
    nav("home");
    // @ts-expect-error -- key outside the scope
    nav("hello");
    expectTypeOf(useLocale()[0]).toEqualTypeOf<"en" | "de">();
    void T({ id: "nav.home" });
    void T({ id: "hello", params: { name: "Ada" } });
    // @ts-expect-error -- required params missing
    void T({ id: "hello" });
    expectTypeOf(IntlProvider).toBeFunction();
    expectTypeOf(ready).returns.toEqualTypeOf<Promise<void>>();
  });
});

describe("AssertLocales", () => {
  it("accepts matching catalogs", () => {
    expectTypeOf<
      AssertLocales<typeof en, { de: { hello: string; inbox: string; nav: { home: string } } }>
    >().toEqualTypeOf<true>();
  });

  it("rejects drift with the missing and unknown keys", () => {
    type Drift = { hello: string; inbox: string; nav: { start: string } };
    // @ts-expect-error -- `nav.home` missing, `nav.start` unknown
    type _Fails = AssertLocales<typeof en, { de: Drift }>;
    type Report = Exclude<LocaleParity<typeof en, { de: Drift }>, true>;
    expectTypeOf<Report["missingKeys"]>().toEqualTypeOf<"nav.home">();
    expectTypeOf<Report["unknownKeys"]>().toEqualTypeOf<"nav.start">();
  });

  it("reports keys as deep as t() types them", () => {
    // Eight segments: the default depth of `LeafPaths`.
    type Deep<T> = { a: { b: { c: { d: { e: { f: { g: T } } } } } } };
    type Report = Exclude<LocaleParity<Deep<{ h: "H" }>, { de: Deep<{ i: string }> }>, true>;
    expectTypeOf<Report["missingKeys"]>().toEqualTypeOf<"a.b.c.d.e.f.g.h">();
    expectTypeOf<Report["unknownKeys"]>().toEqualTypeOf<"a.b.c.d.e.f.g.i">();
  });
});
