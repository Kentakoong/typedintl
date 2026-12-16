import { describe, expectTypeOf, it } from "vitest";
import {
  createIntl,
  type IntlInstance,
  type LocalizedString,
  type TranslationFn,
} from "../../src/core/index.js";
import { defineI18n, type ReactTranslationFn } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

/*
 * A shared package's catalog mounted in every app's catalog at the same paths: the shared code
 * takes any app's instance and translates only the shared messages.
 */
const shared = {
  components: {
    ui: {
      errors: { quota: "Out of quota", late: "Late by {days, number} days" },
    },
  },
} as const;
type Shared = typeof shared;
type Locale = "en" | "th";
type CatalogIntl<C> = IntlInstance<C, Locale, "icu">;
type SharedIntl = Pick<CatalogIntl<Shared>, "getLocale" | "has" | "t">;

const appCatalog = { ...shared, app: { title: "App", hello: "Hi {name}" } } as const;
const app = createIntl({
  defaultLocale: "en",
  locales: { en: appCatalog, th: undefined },
  syntax: icuSyntax,
});

/** The same key as the shared catalog's, with other params. */
const clashing = createIntl({
  defaultLocale: "en",
  locales: {
    en: { components: { ui: { errors: { quota: "Out of quota", late: "Late by {who}" } } } },
    th: undefined,
  },
  syntax: icuSyntax,
});

/** The receiver a shared package writes: generic in the app's catalog, no cast. */
const narrow = <C extends Shared>(
  intl: Pick<CatalogIntl<C>, "getLocale" | "has" | "t">,
): SharedIntl => intl;
const narrowT = <C extends Shared>(fn: TranslationFn<C, "icu">): TranslationFn<Shared, "icu"> => fn;
const narrowFull = <C extends Shared>(intl: CatalogIntl<C>): CatalogIntl<Shared> => intl;
const narrowReact = <C extends Shared>(
  fn: ReactTranslationFn<C, "icu">,
): ReactTranslationFn<Shared, "icu"> => fn;
const widen = <C extends Shared>(fn: TranslationFn<Shared, "icu">): TranslationFn<C, "icu"> =>
  // @ts-expect-error -- C may hold keys the shared catalog lacks
  fn;

describe("a wider catalog's instance as a narrower catalog's", () => {
  it("assigns the instance, its translator and a scope of it", () => {
    expectTypeOf(app).toExtend<CatalogIntl<Shared>>();
    expectTypeOf(app).toExtend<SharedIntl>();
    expectTypeOf(app.t).toExtend<TranslationFn<Shared, "icu">>();
    expectTypeOf(app.t.scope("components.ui")).toExtend<
      TranslationFn<Shared["components"]["ui"], "icu">
    >();
  });

  it("assigns through a receiver generic in the wider catalog", () => {
    expectTypeOf(narrow(app)).toEqualTypeOf<SharedIntl>();
    expectTypeOf(narrowT(app.t)).toEqualTypeOf<TranslationFn<Shared, "icu">>();
    expectTypeOf(narrowFull(app)).toEqualTypeOf<CatalogIntl<Shared>>();
    expectTypeOf(narrowReact).toBeFunction();
  });

  it("takes a defineI18n instance, per request or the browser's", () => {
    const i18n = defineI18n({
      config: { locales: ["en", "th"] },
      messages: appCatalog,
      syntax: icuSyntax,
    });
    expectTypeOf(narrow(i18n.forLocale("th"))).toEqualTypeOf<SharedIntl>();
    expectTypeOf(narrow(i18n.intl)).toEqualTypeOf<SharedIntl>();
  });

  it("types the narrowed translator by the shared catalog only", () => {
    const { t } = narrow(app);
    expectTypeOf(t("components.ui.errors.late", { days: 2 })).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error -- days is a number
    t("components.ui.errors.late", { days: "2" });
    // @ts-expect-error -- the app's own keys are not the shared catalog's
    t("app.title");
  });
});

describe("a narrower or different catalog's instance", () => {
  it("is not assignable as a wider catalog's", () => {
    const sharedOnly = createIntl({
      defaultLocale: "en",
      locales: { en: shared, th: undefined },
      syntax: icuSyntax,
    });
    expectTypeOf(sharedOnly).not.toExtend<CatalogIntl<typeof appCatalog>>();
    expectTypeOf(sharedOnly.t).not.toExtend<TranslationFn<{ readonly extra: "Extra" }, "icu">>();
    // @ts-expect-error -- the shared catalog lacks the app's keys
    const wide: Pick<CatalogIntl<typeof appCatalog>, "t"> = sharedOnly;
    expectTypeOf(wide).toBeObject();
  });

  it("is not assignable where the wider catalog is a type parameter", () => {
    expectTypeOf(widen).toBeFunction();
  });

  it("is not assignable when a shared key takes other params", () => {
    expectTypeOf(clashing).not.toExtend<SharedIntl>();
    expectTypeOf(clashing.t).not.toExtend<TranslationFn<Shared, "icu">>();
    // @ts-expect-error -- `late` takes `who` here, `days` in the shared catalog
    narrow(clashing);
  });
});
