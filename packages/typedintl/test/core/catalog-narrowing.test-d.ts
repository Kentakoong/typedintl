import { describe, expectTypeOf, it } from "vitest";
import {
  createIntl,
  type IntlInstance,
  type IntlOf,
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

describe("the syntax and rich-result type of a translator", () => {
  const simple = createIntl({ defaultLocale: "en", locales: { en: shared } });
  const icu = createIntl({ defaultLocale: "en", locales: { en: shared }, syntax: icuSyntax });
  type ReactT = ReactTranslationFn<Shared, "icu">;
  type Secret = { readonly secret: 1 };

  it("refuses a translator of another syntax", () => {
    // `TranslationFn<Shared>` is the simple syntax's (the default).
    expectTypeOf(icu.t).not.toExtend<TranslationFn<Shared>>();
    expectTypeOf(simple.t).not.toExtend<TranslationFn<Shared, "icu">>();
    expectTypeOf(icu.t).not.toExtend<TranslationFn<Shared, "bogus">>();
    // @ts-expect-error -- an ICU translator is not a simple one
    const s1: TranslationFn<Shared> = icu.t;
    // @ts-expect-error -- nor one of a syntax no adapter has
    const s2: TranslationFn<Shared, "bogus"> = icu.t;
    expectTypeOf([s1, s2]).toBeArray();
  });

  it("refuses a translator of another rich-result type, both ways", () => {
    expectTypeOf<ReactT>().not.toExtend<TranslationFn<Shared, "icu">>();
    expectTypeOf(icu.t).not.toExtend<ReactT>();
    expectTypeOf(icu.t).not.toExtend<TranslationFn<Shared, "icu", Secret>>();
    const plain = (reactT: ReactT): TranslationFn<Shared, "icu"> =>
      // @ts-expect-error -- a React translator returns ReactNode, not a plain result
      reactT;
    // @ts-expect-error -- a plain translator does not render { secret: 1 }
    const r2: TranslationFn<Shared, "icu", Secret> = icu.t;
    expectTypeOf([plain, r2]).toBeArray();
  });

  it("still assigns a translator of the same syntax and rich type, and any syntax to `string`", () => {
    expectTypeOf(icu.t).toExtend<TranslationFn<Shared, "icu">>();
    expectTypeOf(simple.t).toExtend<TranslationFn<Shared>>();
    expectTypeOf(app.t).toExtend<TranslationFn<Shared, "icu">>();
    expectTypeOf<ReactTranslationFn<typeof appCatalog, "icu">>().toExtend<ReactT>();
    expectTypeOf(icu.t).toExtend<TranslationFn<Shared, string>>();
  });
});

describe("IntlOf", () => {
  it("is an instance over the catalog, with the registered locale and syntax by default", () => {
    expectTypeOf<IntlOf<Shared>>().toEqualTypeOf<IntlInstance<Shared, string>>();
    expectTypeOf<IntlOf<Shared, Locale, "icu">>().toEqualTypeOf<CatalogIntl<Shared>>();
    expectTypeOf(app).toExtend<IntlOf<Shared, Locale, "icu">>();
    expectTypeOf(app).toExtend<IntlOf<Shared, string, "icu">>();
    expectTypeOf(app).not.toExtend<IntlOf<Shared>>();
    expectTypeOf(clashing).not.toExtend<IntlOf<Shared, Locale, "icu">>();
  });
});

/*
 * Known gaps of the `out` annotation on `TranslationFn`'s catalog, which TypeScript cannot check
 * (TS2636): pinned so a change to them is seen. A catalog typed with a wider message type than the
 * real one (`string` for "x {p}") takes a translator whose message needs params, and its `t("a")`
 * then needs none; so does a catalog with an optional key.
 */
describe("known gaps of catalog covariance", () => {
  const real = createIntl({
    defaultLocale: "en",
    locales: { en: { a: "x {p}", b: "y {q}" } as const },
  });

  it("accepts a catalog with a wider message type, whose key then needs no params", () => {
    const loose: TranslationFn<{ readonly a: string }> = real.t;
    expectTypeOf(loose("a")).toBeString();
  });

  it("accepts a catalog with an optional key", () => {
    const optional: TranslationFn<{ readonly a: "x {p}"; readonly b?: "y {q}" }> = real.t;
    expectTypeOf(optional).toBeFunction();
  });
});
