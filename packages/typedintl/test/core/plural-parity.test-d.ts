import { describe, expectTypeOf, it } from "vitest";
import {
  defineI18n,
  type AssertLocales,
  type LocaleParity,
  type LocaleShape,
} from "../../src/core/index.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";

const en = {
  item_one: "{{count}} item",
  item_other: "{{count}} items",
  cart: { line_one: "{{count}} line", line_other: "{{count}} lines", title: "Cart" },
  a_b_one: "one",
  a_b_other: "other",
  // Not a plural group: no `lone_other`.
  lone_one: "Lone",
} as const;

const th = {
  item_other: "{{count}} ชิ้น",
  cart: { line_other: "{{count}} บรรทัด", title: "ตะกร้า" },
  a_b_other: "อื่น",
  lone_one: "เดี่ยว",
} as const;

const ru = {
  item_one: "{{count}} товар",
  item_few: "{{count}} товара",
  item_many: "{{count}} товаров",
  item_other: "{{count}} товара",
  cart: {
    line_one: "{{count}} строка",
    line_few: "{{count}} строки",
    line_many: "{{count}} строк",
    line_other: "{{count}} строки",
    title: "Корзина",
  },
  a_b_one: "один",
  a_b_other: "другое",
  lone_one: "Один",
} as const;

describe("i18next plural groups in LocaleShape", () => {
  it("requires only `_other` of a plural group", () => {
    expectTypeOf(th).toExtend<LocaleShape<typeof en>>();
    expectTypeOf(ru).toExtend<LocaleShape<typeof en>>();
    void (th satisfies LocaleShape<typeof en>);
    void (ru satisfies LocaleShape<typeof en>);
  });

  it("still requires `_other` and keys outside plural groups", () => {
    const { item_other: _item, ...noOther } = th;
    expectTypeOf(noOther).not.toExtend<LocaleShape<typeof en>>();
    const { lone_one: _lone, ...noLone } = th;
    expectTypeOf(noLone).not.toExtend<LocaleShape<typeof en>>();
  });

  it("accepts plural-only-other locales in an eager load map", () => {
    const i18n = defineI18n({
      config: { locales: ["en", "th", "ru"], syntax: "i18next" },
      messages: en,
      load: { th, ru },
      syntax: i18nextSyntax(),
    });
    expectTypeOf(i18n.locales).toEqualTypeOf<readonly ("en" | "th" | "ru")[]>();
  });

  it("passes AssertLocales and reports only real gaps", () => {
    expectTypeOf<
      AssertLocales<typeof en, { th: typeof th; ru: typeof ru }>
    >().toEqualTypeOf<true>();
    type Drift = Omit<typeof th, "lone_one">;
    type Report = Exclude<LocaleParity<typeof en, { th: Drift }>, true>;
    expectTypeOf<Report["missingKeys"]>().toEqualTypeOf<"lone_one">();
  });
});
