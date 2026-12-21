import { createIntl, type InferSyntaxParams, type LocalizedString } from "@typedintl/core";
import { i18nextSyntax, type ParseI18nextParams } from "@typedintl/core/syntax/i18next";
import { describe, expectTypeOf, it } from "vitest";

const en = {
  plain: "Welcome",
  singleBrace: "Literal {notAParam}",
  emptyBrace: "Empty {{   }}",
  greeting: "Hello {{name}}!",
  spaced: "Hi {{ name }}, you have {{ count }} items ({{ name }})",
  nested: {
    item_one: "{{count}} item for {{user}}",
    item_other: "{{count}} items for {{user}}",
  },
  steps: ["Step {{n}}"],
  status: {
    open: "Open for {{who}}",
    closed: "Closed",
  },
} as const;

describe("typedintl/syntax/i18next types", () => {
  it("parses {{var}} placeholders via ParseI18nextParams and SyntaxParamMap", () => {
    expectTypeOf<ParseI18nextParams<"Hello {{name}}!">>().toEqualTypeOf<{
      readonly name: string;
    }>();

    // `count` picks a plural form, and a message cannot tell whether it is one: a string or number.
    expectTypeOf<ParseI18nextParams<"Hi {{ name }} & {{count}} & {{ count }}">>().toEqualTypeOf<{
      readonly name: string;
      readonly count: string | number;
    }>();

    // A formatted placeholder takes what its format takes; a plain use beside it adds nothing.
    expectTypeOf<
      ParseI18nextParams<"{{price, currency(EUR)}} {{at, datetime}} {{n}} {{n, number}}">
    >().toEqualTypeOf<{
      readonly price: string | number;
      readonly at: Date | number | string;
      readonly n: string | number;
    }>();

    // Typed uses of one name intersect, as in ICU: here both take the same.
    expectTypeOf<ParseI18nextParams<"{{count, number}} {{count}} {{x}}">>().toEqualTypeOf<{
      readonly count: string | number;
      readonly x: string;
    }>();
    // A date format and a number format share strings and numbers, not a `Date`.
    const shared: ParseI18nextParams<"{{at, datetime}} {{at, number}}"> = { at: 0 };
    void shared;
    // @ts-expect-error -- a Date is not what the number format takes
    const dated: ParseI18nextParams<"{{at, datetime}} {{at, number}}"> = { at: new Date() };
    void dated;

    /* oxlint-disable typescript/no-generated-empty-object-type -- Verifies empty param map has keyof = never */
    expectTypeOf<ParseI18nextParams<"No params {single} {{}} {{  }}">>().toEqualTypeOf<
      Record<never, never>
    >();
    /* oxlint-enable typescript/no-generated-empty-object-type */

    expectTypeOf<ParseI18nextParams<string>>().toEqualTypeOf<{
      readonly [key: string]: unknown;
    }>();

    expectTypeOf<InferSyntaxParams<"i18next", "Hello {{who}}!">>().toEqualTypeOf<{
      readonly who: string;
    }>();
  });

  it("enforces {{var}} parameters in createIntl with i18nextSyntax", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: i18nextSyntax,
    });

    expectTypeOf(intl.t("plain")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("singleBrace")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("emptyBrace")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("greeting", { name: "Ada" })).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error a plain placeholder takes a string, not a number
    intl.t("greeting", { name: 42 });
    // @ts-expect-error `count` takes no boolean
    intl.t("spaced", { name: "Ada", count: true });
    expectTypeOf(intl.t("spaced", { name: "Ada", count: 3 })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(
      intl.t(($) => $.nested.item_one, { count: 1, user: "Ada" }),
    ).toEqualTypeOf<LocalizedString>();
    expectTypeOf(
      intl.t.scope("nested")("item_other", { count: 2, user: "Ada" }),
    ).toEqualTypeOf<LocalizedString>();
    const steps = intl.t.list("steps", { n: "1" });
    expectTypeOf(steps).toEqualTypeOf<readonly LocalizedString[]>();
    expectTypeOf(intl.t.match("status", "open", { who: "Ada" })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t.match("status", "closed")).toEqualTypeOf<LocalizedString>();

    // @ts-expect-error missing required {{n}} in list item
    intl.t.list("steps");

    // @ts-expect-error missing required {{name}}
    intl.t("greeting");

    // @ts-expect-error wrong param name
    intl.t("greeting", { wrong: "Ada" });

    // @ts-expect-error missing one of two params
    intl.t("spaced", { name: "Ada" });

    // @ts-expect-error extra param on zero-param message
    intl.t("plain", { extra: 1 });

    // @ts-expect-error single-brace text does not create a parameter
    intl.t("singleBrace", { notAParam: "x" });

    // @ts-expect-error empty {{   }} does not create a parameter
    intl.t("emptyBrace", { "": "x" });
  });

  it("accepts plural base keys with count: number and the variants' params", () => {
    const plurals = {
      item_one: "{{count}} item",
      item_other: "{{count}} items",
      cart: {
        line_one: "{{count}} line for {{user}}",
        line_other: "{{count}} lines for {{user}}",
      },
    } as const;
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: plurals },
      syntax: i18nextSyntax,
    });

    expectTypeOf(intl.t("item", { count: 5 })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("cart.line", { count: 2, user: "Ada" })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(
      intl.t.scope("cart")("line", { count: 1, user: "Ada" }),
    ).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("item_one", { count: 1 })).toEqualTypeOf<LocalizedString>();

    // @ts-expect-error plural base key requires count
    intl.t("item");
    // @ts-expect-error a plural key's count is a number
    intl.t("item", { count: "5" });

    // @ts-expect-error plural count must be a number
    intl.t("item", { count: "5" });

    // @ts-expect-error variant params are required on the base key
    intl.t("cart.line", { count: 2 });

    // @ts-expect-error unknown params are rejected on the base key
    intl.t("item", { count: 1, extra: 1 });

    // @ts-expect-error base key without plural variants is not a key
    intl.t("cart");
  });

  it("names formatted placeholders by the text before the comma", () => {
    expectTypeOf<
      ParseI18nextParams<"{{price, currency(EUR)}} / {{ count , number }}">
    >().toEqualTypeOf<{
      readonly price: string | number;
      readonly count: string | number;
    }>();
    expectTypeOf<ParseI18nextParams<"On {{when, datetime}}">>().toEqualTypeOf<{
      readonly when: Date | number | string;
    }>();
  });

  it("types ordinal base keys with count and ordinal", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: {
          place_ordinal_one: "{{count}}st",
          place_ordinal_other: "{{count}}th",
          rank_one: "{{count}} rank",
          rank_other: "{{count}} ranks",
          rank_ordinal_one: "{{count}}st rank",
          rank_ordinal_other: "{{count}}th rank",
        },
      },
      syntax: i18nextSyntax,
    });
    expectTypeOf(intl.t("place", { count: 1, ordinal: true })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("rank", { count: 1 })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("rank", { count: 1, ordinal: true })).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error an ordinal-only group needs ordinal: true
    intl.t("place", { count: 1 });
  });

  it("t.has knows plural base keys", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax: i18nextSyntax });
    const base = "nested.item" as const;
    if (intl.t.has(base)) expectTypeOf(base).toEqualTypeOf<"nested.item">();
    const key: string = String(Date.now());
    const nested = intl.t.scope("nested");
    if (nested.has(key)) {
      expectTypeOf(key).toEqualTypeOf<"item" | "item_one" | "item_other">();
    }
    const counted = `nested.${key}` as const;
    if (intl.t.has(counted)) {
      expectTypeOf(counted).toEqualTypeOf<
        "nested.item" | "nested.item_one" | "nested.item_other"
      >();
      expectTypeOf(intl.t(counted, { count: 2, user: "Ada" })).toEqualTypeOf<LocalizedString>();
      // @ts-expect-error every form takes count and user
      intl.t(counted, { count: 2 });
    }
  });
});
