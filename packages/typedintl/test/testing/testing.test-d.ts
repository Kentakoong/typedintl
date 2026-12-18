import type { ReactNode } from "react";
import { describe, expectTypeOf, it } from "vitest";
import { createIntl, defineI18n, defineMessages } from "../../src/core/index.js";
import type { LocalizedString, TranslationFn } from "../../src/core/index.js";
import { namespaces } from "../../src/namespace/index.js";
import type { ReactIntl } from "../../src/providers/react/index.js";
import {
  createTranslationMock,
  createTypedTranslationMock,
  createUseLocaleMock,
  createUseTranslationsMock,
} from "../../src/testing/index.js";
import type { TranslationsHookMock } from "../../src/testing/index.js";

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

const routedCatalog = { pages: { home: { title: "Home", greeting: "Hello {name}" } } } as const;

/** `vi.mock(import(path), factory)`: the factory returns part of the module, maybe async. */
declare function mockModule<TModule>(
  module: Promise<TModule>,
  factory: () => Partial<TModule> | Promise<Partial<TModule>>,
): void;

/** `import("@/i18n")` of an app whose adapter exports the bound hooks. */
declare const appModule: Promise<
  Pick<ReactIntl<typeof routedCatalog, "en" | "th">, "useTranslations" | "useLocale">
>;

describe("hook mock typed by where it goes", () => {
  const catalog = routedCatalog;
  type App = ReactIntl<typeof catalog, "en" | "th">;

  it("takes the hook's own type from an annotation or a vi.mock-style module", () => {
    const useTranslations: App["useTranslations"] = createUseTranslationsMock({ values: "echo" });
    expectTypeOf(createUseTranslationsMock<App["useTranslations"]>()).toEqualTypeOf<
      App["useTranslations"]
    >();
    const module: Partial<Pick<App, "useTranslations">> = {
      useTranslations: createUseTranslationsMock({ values: "echo" }),
    };
    expectTypeOf(module).not.toBeAny();
    const t = useTranslations("pages.home");
    // @ts-expect-error A key outside the namespace.
    t("subtitle");
    // @ts-expect-error A namespace the catalog lacks.
    useTranslations("pages.about");
  });

  it("keeps an unknown catalog with nowhere to read a hook from", () => {
    expectTypeOf(createUseTranslationsMock()).toEqualTypeOf<TranslationsHookMock<unknown>>();
  });

  it("refuses a place that is not a translations hook", () => {
    // @ts-expect-error useLocale is not a translations hook.
    const useLocale: App["useLocale"] = createUseTranslationsMock({ values: "echo" });
    expectTypeOf(useLocale).toBeFunction();
  });

  it("takes the hook's type in a vi.mock-style factory, and refuses useLocale there", () => {
    mockModule(appModule, () => ({
      useTranslations: createUseTranslationsMock({ values: "echo" }),
    }));
    mockModule(appModule, async () => ({
      ...(await appModule),
      useTranslations: createUseTranslationsMock({ values: "echo" }),
    }));
    mockModule(appModule, () => ({
      // @ts-expect-error useLocale is not a translations hook.
      useLocale: createUseTranslationsMock({ values: "echo" }),
    }));
  });

  it("keeps explicit type arguments typed by the catalog", () => {
    expectTypeOf(createUseTranslationsMock<typeof catalog>()).toEqualTypeOf<
      TranslationsHookMock<typeof catalog>
    >();
    expectTypeOf(
      createUseTranslationsMock<typeof catalog, "simple", ReactNode>({ values: "echo" }),
    ).toEqualTypeOf<TranslationsHookMock<typeof catalog, "simple", ReactNode>>();
    const useTranslations: App["useTranslations"] = createUseTranslationsMock<
      typeof catalog,
      "simple",
      ReactNode
    >({ values: "echo" });
    expectTypeOf(useTranslations).toEqualTypeOf<App["useTranslations"]>();
  });

  it("checks an intl option against the catalog where the hook goes", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
    const otherIntl = createIntl({
      defaultLocale: "en",
      locales: { en: { other: { title: "Other" } } as const },
    });
    const useTranslations: App["useTranslations"] = createUseTranslationsMock({ intl });
    expectTypeOf(useTranslations("pages.home")("title")).toBeString();
    // @ts-expect-error An instance of another catalog.
    const wrong: App["useTranslations"] = createUseTranslationsMock({ intl: otherIntl });
    expectTypeOf(wrong).toBeFunction();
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

describe("hook mock with intl, no type arguments", () => {
  const catalog = routedCatalog;
  type App = ReactIntl<typeof catalog, "en" | "th">;
  const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });

  it("fits the React hook (rich ReactNode) even when stored before it goes there", () => {
    const hooks = { en: createUseTranslationsMock({ intl }) };
    const useTranslations: App["useTranslations"] = hooks.en;
    expectTypeOf(useTranslations("pages.home")("title")).toBeString();
    mockModule(appModule, async () => ({
      ...(await appModule),
      get useTranslations() {
        return hooks.en;
      },
    }));
  });

  it("is a plain translator called directly", () => {
    const useTranslations = createUseTranslationsMock({ intl });
    expectTypeOf(useTranslations("pages.home")).toEqualTypeOf<
      TranslationFn<(typeof catalog)["pages"]["home"]>
    >();
    expectTypeOf(useTranslations()).toEqualTypeOf<TranslationFn<typeof catalog>>();
    // @ts-expect-error A namespace the catalog lacks.
    useTranslations("pages.about");
  });

  it("still refuses an instance of another catalog", () => {
    const otherIntl = createIntl({
      defaultLocale: "en",
      locales: { en: { other: { title: "Other" } } as const },
    });
    const hooks = { en: createUseTranslationsMock({ intl: otherIntl }) };
    // @ts-expect-error An instance of another catalog.
    const wrong: App["useTranslations"] = hooks.en;
    expectTypeOf(wrong).toBeFunction();
  });
});

/** The catalog of an app without messages (its `t` is typed by namespaces). */
type NoKeys = Readonly<Record<"", never>>;

describe("mocks over namespaces (imports of catalog modules)", () => {
  const checkout = defineMessages({
    title: "Checkout",
    payment: { card: { label: "Card number", expired: "Expired {days} days ago" } },
  });

  it("type a namespace and its subtree as the real hook does", () => {
    const useTranslations = createUseTranslationsMock({ values: "echo" });
    const t = useTranslations(checkout);
    expectTypeOf(t).toBeCallableWith("title");
    // @ts-expect-error A key the namespace lacks.
    t("nope");
    const card = useTranslations(checkout, "payment.card");
    expectTypeOf(card).toBeCallableWith("expired", { days: 1 });
    // @ts-expect-error A key outside the subtree.
    card("title");
    // @ts-expect-error A message with a param called without it.
    card("expired");
    // @ts-expect-error A path the namespace lacks.
    useTranslations(checkout, "nope");
    expectTypeOf(t.scope(checkout, "payment.card")).toBeCallableWith("label");
  });

  it("stand where a namespaces app's bound hook goes", () => {
    type App = ReactIntl<NoKeys, "en" | "th">;
    const useTranslations: App["useTranslations"] = createUseTranslationsMock({ values: "echo" });
    expectTypeOf(useTranslations(checkout, "payment.card")).toBeCallableWith("label");
    const typed: App["useTranslations"] = createUseTranslationsMock<NoKeys, "simple", ReactNode>();
    expectTypeOf(typed(checkout)).toBeCallableWith("title");
  });

  it("type the intl form by a namespace", () => {
    const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
    const useTranslations = createUseTranslationsMock({ intl: i18n.forLocale("en") });
    expectTypeOf(useTranslations(checkout, "payment.card")).toBeCallableWith("expired", {
      days: 1,
    });
    // @ts-expect-error A key outside the subtree.
    useTranslations(checkout, "payment.card")("title");
  });

  it("type createTypedTranslationMock and createTranslationMock by a namespace", () => {
    const t = createTypedTranslationMock<typeof checkout>();
    expectTypeOf(t).toBeCallableWith("payment.card.label");
    // @ts-expect-error A key the namespace lacks.
    t("nope");
    createTranslationMock({ namespace: checkout });
  });
});
