import { createIntl, type InferSyntaxParams, type LocalizedString } from "typedintl";
import { icuSyntax, type ParseICUParams } from "typedintl/syntax/icu";
import { describe, expectTypeOf, it } from "vitest";

const en = {
  plain: "Welcome",
  math: "1 < 2 and a < b and < 5",
  escapedOnly: "It's '{notAParam}' and '<notATag>'",
  escaped: "It's '{notAParam}' and '<notATag>' for {name}",
  simple: "Hello {name}",
  num: "Cost {price, number, ::currency/USD}",
  when: "At {ts, date, ::yyyyMMMd} {ts2, time, ::jm}",
  items: "{count, plural, offset:1 =0 {None} one {# item for {user}} other {# items for {user}}}",
  rank: "{place, selectordinal, one {#st} other {#th}}",
  gender:
    "{who, select, male {He met {friend}} female {She met {friend}} other {They met {friend}}}",
  rich: "Click <link>{label}</link><br/>",
  mathAndTag: "1 < 2 and <b>{val}</b>",
} as const;

describe("typedintl/syntax/icu types", () => {
  it("infers ICU parameter types via ParseICUParams and SyntaxParamMap", () => {
    // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Verifies empty param map has keyof = never
    expectTypeOf<ParseICUParams<"Plain">>().toEqualTypeOf<Record<never, never>>();
    expectTypeOf<ParseICUParams<string>>().toEqualTypeOf<{
      readonly [key: string]: unknown;
    }>();

    expectTypeOf<ParseICUParams<"Hi {name}">>().toEqualTypeOf<{
      readonly name: string | number;
    }>();

    expectTypeOf<
      ParseICUParams<"{n, plural, one {#} other {#}} and {p, number, ::currency/USD}">
    >().toEqualTypeOf<{
      readonly n: number;
      readonly p: number;
    }>();

    expectTypeOf<ParseICUParams<"{d, date, short} {t, time, ::jm}">>().toEqualTypeOf<{
      readonly d: Date | number;
      readonly t: Date | number;
    }>();

    expectTypeOf<
      ParseICUParams<"{role, select, admin {Admin} member {Member} other {Guest}}">
    >().toEqualTypeOf<{
      readonly role: "admin" | "member" | "other";
    }>();

    expectTypeOf<ParseICUParams<"It's '{notAParam}' and '<notATag>' for {name}">>().toEqualTypeOf<{
      readonly name: string | number;
    }>();

    expectTypeOf<
      InferSyntaxParams<
        "icu",
        "It''s '{ignored}' <link>{n, selectordinal, one {#st} other {#th}}</link>"
      >
    >().toEqualTypeOf<{
      readonly n: number;
      readonly link: (children: string) => unknown;
    }>();
  });

  it("enforces strict ICU parameter contracts in createIntl", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: icuSyntax,
    });

    expectTypeOf(intl.t("plain")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("math")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("escaped", { name: "Ada" })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("simple", { name: "Ada" })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("simple", { name: 42 })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("num", { price: 19.99 })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(
      intl.t("when", { ts: new Date(), ts2: Date.now() }),
    ).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("items", { count: 3, user: "Ada" })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("rank", { place: 1 })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(
      intl.t("gender", { who: "female", friend: "Grace" }),
    ).toEqualTypeOf<LocalizedString>();

    const richStr = intl.t("rich", {
      label: "here",
      link: (c) => `[${c}]`,
      br: () => "\n",
    });
    expectTypeOf(richStr).toEqualTypeOf<LocalizedString>();

    const richParts = intl.t("rich", {
      label: "here",
      link: (c) => ({ tag: "a", c }),
      br: () => ({ tag: "br" }),
    });
    expectTypeOf(richParts).toEqualTypeOf<
      readonly (string | { tag: string; c: string } | { tag: string })[]
    >();

    intl.t("mathAndTag", { val: 10, b: (c) => `*${c}*` });

    // @ts-expect-error plural requires number, not string
    intl.t("items", { count: "3", user: "Ada" });

    // @ts-expect-error nested variable inside plural branch is required
    intl.t("items", { count: 3 });

    // @ts-expect-error number format requires number, not string
    intl.t("num", { price: "19.99" });

    // @ts-expect-error date/time requires Date | number, not string
    intl.t("when", { ts: "2025-01-01", ts2: 0 });

    // @ts-expect-error selectordinal requires number
    intl.t("rank", { place: "1st" });

    // @ts-expect-error select enforces union of branch keys
    intl.t("gender", { who: "nonexistent", friend: "Ada" });

    // @ts-expect-error nested variable inside select branch is required
    intl.t("gender", { who: "male" });

    // @ts-expect-error missing required tag renderer
    intl.t("rich", { label: "here", link: (c) => c });

    // @ts-expect-error escaped placeholder must not become a parameter
    intl.t("escapedOnly", { notAParam: "x" });

    // @ts-expect-error math expression must not require parameters
    intl.t("math", { bad: 1 });
  });
});
