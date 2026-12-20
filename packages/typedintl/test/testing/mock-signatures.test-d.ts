import { createIntl, type IntlInstance } from "@typedintl/core";
import { type namespaces } from "@typedintl/core/namespace";
import {
  type NextIntlInstance,
  type useLocale as nextUseLocale,
  type useTranslations as nextUseTranslations,
} from "@typedintl/core/providers/next";
import {
  type ReactIntl,
  type ReactTranslationFn,
  type useLocale,
  type useTranslations,
} from "@typedintl/core/providers/react";
import {
  createTestIntl,
  createTypedTranslationMock,
  createUseLocaleMock,
  createUseTranslationsMock,
  echoNamespaces,
  type UseLocaleMock,
} from "@typedintl/core/testing";
// Each stand-in of `@typedintl/core/testing` against the type of the real export it replaces.
import type { ReactNode } from "react";
import { describe, expectTypeOf, it } from "vitest";

const catalog = { pages: { home: { title: "Home", greeting: "Hello {name}" } } } as const;
type Catalog = typeof catalog;
type App = ReactIntl<Catalog, "en" | "th">;
type Next = NextIntlInstance<Catalog, "en" | "th">;

const ask = (locale: "en" | "th"): string => locale;

describe("createUseLocaleMock", () => {
  it("is assignable to the generic useLocale of React and Next", () => {
    expectTypeOf(createUseLocaleMock("en")).toExtend<typeof useLocale>();
    expectTypeOf(createUseLocaleMock<"en" | "th">("en")).toExtend<typeof useLocale>();
    expectTypeOf(createUseLocaleMock<"en" | "th">("en")).toExtend<typeof nextUseLocale>();
    const free: typeof useLocale = createUseLocaleMock("en");
    const fromNext: typeof nextUseLocale = createUseLocaleMock("en");
    expectTypeOf(free<"en" | "th">()[0]).toEqualTypeOf<"en" | "th">();
    expectTypeOf(fromNext).toBeFunction();
  });

  it("is assignable to the bound useLocale, typed by its locales", () => {
    expectTypeOf(createUseLocaleMock<"en" | "th">("en")).toExtend<App["useLocale"]>();
    expectTypeOf(createUseLocaleMock<"en" | "th">("en")).toExtend<Next["useLocale"]>();
    const bound: App["useLocale"] = createUseLocaleMock<"en" | "th">("th", (locale) => {
      expectTypeOf(locale).toEqualTypeOf<"en" | "th">();
    });
    expectTypeOf(bound()).toEqualTypeOf<
      readonly ["en" | "th", (locale: "en" | "th") => Promise<void>]
    >();
  });

  it("reads the locales of the bound hook it goes in, with no type argument", () => {
    const bound: App["useLocale"] = createUseLocaleMock("th", (locale) => {
      ask(locale);
    });
    const next: Pick<Next, "useLocale"> = {
      useLocale: createUseLocaleMock("en", (locale) => {
        expectTypeOf(locale).toEqualTypeOf<"en" | "th">();
      }),
    };
    expectTypeOf(bound).toBeFunction();
    expectTypeOf(next).toBeObject();
  });

  it("refuses locales the bound hook lacks", () => {
    expectTypeOf(createUseLocaleMock<"fr">("fr")).not.toExtend<App["useLocale"]>();
    expectTypeOf(createUseLocaleMock<"en" | "th" | "de">("de")).not.toExtend<App["useLocale"]>();
    // @ts-expect-error A locale the hook lacks, with no type argument.
    const other: App["useLocale"] = createUseLocaleMock("fr");
    expectTypeOf(other).toBeFunction();
  });

  it("is assignable from a getter, and is refused there with locales the bound hook lacks", () => {
    const state: { locale: "en" | "th" } = { locale: "en" };
    const free: { readonly useLocale: typeof useLocale } = {
      get useLocale() {
        return createUseLocaleMock<"en" | "th">(state.locale);
      },
    };
    const bound: Pick<App, "useLocale"> = {
      get useLocale() {
        return createUseLocaleMock<"en" | "th">(state.locale);
      },
    };
    const french = {
      get useLocale() {
        return createUseLocaleMock<"fr">("fr");
      },
    };
    expectTypeOf(free.useLocale).toBeFunction();
    expectTypeOf(bound.useLocale).toBeFunction();
    expectTypeOf(french).not.toExtend<Pick<App, "useLocale">>();
  });

  it("takes a function that answers the locale, for a hook bound or unbound", () => {
    const state: { locale: "en" | "th" } = { locale: "en" };
    const free: typeof useLocale = createUseLocaleMock<"en" | "th">(() => state.locale);
    const fromNext: typeof nextUseLocale = createUseLocaleMock(() => state.locale);
    const bound: App["useLocale"] = createUseLocaleMock(
      () => state.locale,
      (locale) => {
        expectTypeOf(locale).toEqualTypeOf<"en" | "th">();
      },
    );
    const next: Next["useLocale"] = createUseLocaleMock<"en" | "th">(() => state.locale);
    expectTypeOf(createUseLocaleMock<"en" | "th">(() => state.locale)).toEqualTypeOf<
      UseLocaleMock<"en" | "th">
    >();
    expectTypeOf(free).toBeFunction();
    expectTypeOf(fromNext).toBeFunction();
    expectTypeOf(bound).toBeFunction();
    expectTypeOf(next).toBeFunction();
  });

  it("refuses a function that answers a locale the bound hook lacks", () => {
    // @ts-expect-error A function of locales the hook lacks, with no type argument.
    const other: App["useLocale"] = createUseLocaleMock(() => "fr" as const);
    // @ts-expect-error The type argument names the locales.
    createUseLocaleMock<"en" | "th">(() => "fr");
    expectTypeOf(createUseLocaleMock<"fr">(() => "fr")).not.toExtend<App["useLocale"]>();
    expectTypeOf(other).toBeFunction();
  });

  it("keeps its locales typed when called directly", () => {
    const mock = createUseLocaleMock<"en" | "th">("en", (locale) => {
      expectTypeOf(locale).toEqualTypeOf<"en" | "th">();
    });
    expectTypeOf(mock).toEqualTypeOf<UseLocaleMock<"en" | "th">>();
    expectTypeOf(mock()).toEqualTypeOf<
      readonly ["en" | "th", (locale: "en" | "th") => Promise<void>]
    >();
    // @ts-expect-error A locale outside the mock's.
    createUseLocaleMock<"en" | "th">("xx");
    // @ts-expect-error The setter takes the mock's locales only.
    void mock()[1]("xx");
    expectTypeOf(createUseLocaleMock("en")()[0]).toBeString();
  });
});

describe("createUseTranslationsMock", () => {
  const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });

  it("is assignable to the generic useTranslations of React and Next", () => {
    const free: typeof useTranslations = createUseTranslationsMock({ values: "echo" });
    const fromNext: typeof nextUseTranslations = createUseTranslationsMock();
    const real: typeof useTranslations = createUseTranslationsMock({ intl });
    expectTypeOf(free).toBeFunction();
    expectTypeOf(fromNext).toBeFunction();
    expectTypeOf(real).toBeFunction();
    expectTypeOf(createUseTranslationsMock<Catalog, "simple", ReactNode>()).toExtend<
      App["useTranslations"]
    >();
    expectTypeOf(createUseTranslationsMock({ intl })).toExtend<App["useTranslations"]>();
  });

  it("is assignable to the bound useTranslations", () => {
    const bound: App["useTranslations"] = createUseTranslationsMock();
    const next: Next["useTranslations"] = createUseTranslationsMock({ intl });
    expectTypeOf(bound("pages.home")).toEqualTypeOf<ReactTranslationFn<Catalog["pages"]["home"]>>();
    expectTypeOf(next).toBeFunction();
  });
});

describe("createTypedTranslationMock", () => {
  it("is assignable to the translators it stands in for", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
    const pages = intl.t.scope("pages");
    expectTypeOf(createTypedTranslationMock<Catalog>()).toExtend<
      IntlInstance<Catalog, "en">["t"]
    >();
    expectTypeOf(createTypedTranslationMock<Catalog["pages"]>({ namespace: "pages" })).toExtend<
      typeof pages
    >();
    expectTypeOf(
      createTypedTranslationMock<Catalog["pages"]["home"], "simple", ReactNode>(),
    ).toExtend<ReactTranslationFn<Catalog["pages"]["home"]>>();
  });
});

describe("createTestIntl and echoNamespaces", () => {
  it("are assignable to createIntl and namespaces", () => {
    expectTypeOf(createTestIntl).toExtend<typeof createIntl>();
    expectTypeOf(echoNamespaces).toExtend<typeof namespaces>();
  });
});
