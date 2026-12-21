import {
  createIntl,
  type InferSyntaxParams,
  type LocalizedString,
  type TagChildren,
} from "@typedintl/core";
import { icuSyntax, type ParseICUParams } from "@typedintl/core/syntax/icu";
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
      readonly name: string;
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
      // `other` exists, so any string is accepted (literals kept for autocomplete).
      readonly role: "admin" | "member" | "other" | (string & Record<never, never>);
    }>();

    expectTypeOf<ParseICUParams<"It's '{notAParam}' and '<notATag>' for {name}">>().toEqualTypeOf<{
      readonly name: string;
    }>();

    // `'>` starts quoted text too, as in formatjs: `{x}` is literal.
    expectTypeOf<ParseICUParams<"a '>{x}' c {y}">>().toEqualTypeOf<{
      readonly y: string;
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

  it("types messages with only plain arguments as the full scan does", () => {
    type Plain = { readonly first: string; readonly last: string };
    // Plain `{name}` arguments only: read without the full scan.
    expectTypeOf<ParseICUParams<"Hi {first} {last}">>().toEqualTypeOf<Plain>();
    expectTypeOf<ParseICUParams<"{first}{last}, then {first} again">>().toEqualTypeOf<Plain>();
    expectTypeOf<ParseICUParams<"{first}\n{last}">>().toEqualTypeOf<Plain>();
    // Padding, a format, a tag, a quote or a nested argument: the full scan, same result.
    expectTypeOf<ParseICUParams<"Hi { first } {last}">>().toEqualTypeOf<Plain>();
    expectTypeOf<ParseICUParams<"It's {first} '{x}' {last}">>().toEqualTypeOf<Plain>();
    expectTypeOf<ParseICUParams<"Hi <b>{first}</b> {last}">>().toEqualTypeOf<{
      readonly first: string;
      readonly last: string;
      readonly b: (children: string) => unknown;
    }>();
    expectTypeOf<ParseICUParams<"{first} {last} {n, number}">>().toEqualTypeOf<{
      readonly first: string;
      readonly last: string;
      readonly n: number;
    }>();
    expectTypeOf<ParseICUParams<"{n, plural, one {{first}} other {{last}}}">>().toEqualTypeOf<{
      readonly n: number;
      readonly first: string;
      readonly last: string;
    }>();
  });

  it("types an argument printed plain and formatted by its format", () => {
    // A plain use adds nothing to a typed one: `#` and `{count}` print the same plural number.
    expectTypeOf<
      ParseICUParams<"{count, plural, one {{count} item} other {{count} items}}">
    >().toEqualTypeOf<{ readonly count: number }>();
    expectTypeOf<ParseICUParams<"{n} is {n, number}">>().toEqualTypeOf<{ readonly n: number }>();
    expectTypeOf<ParseICUParams<"{d} is {d, date, short}">>().toEqualTypeOf<{
      readonly d: Date | number;
    }>();
    expectTypeOf<ParseICUParams<"{role} is {role, select, admin {A} other {B}}">>().toEqualTypeOf<{
      readonly role: "admin" | "other" | (string & Record<never, never>);
    }>();
    // Two typed uses still intersect.
    expectTypeOf<
      ParseICUParams<"{n, plural, other {#}} {n, select, a {A} other {B}}">
    >().toEqualTypeOf<{ readonly n: never }>();
  });

  it("types each kind of ICU argument, and refuses a value of another type", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: {
          plain: "Completed {title}",
          num: "{n, number}",
          plural: "{n, plural, one {# item} other {# items}}",
          ordinal: "{n, selectordinal, one {#st} other {#th}}",
          date: "{d, date}",
          time: "{d, time}",
          select: "{kind, select, a {A} b {B} other {C}}",
          both: "{n, plural, one {{n} item} other {{n} items}}",
        },
      } as const,
      syntax: icuSyntax,
    });
    const { t } = intl;
    t("plain", { title: "Chapter 1" });
    // @ts-expect-error plain: a string, not a number
    t("plain", { title: 1 });
    t("num", { n: 1 });
    // @ts-expect-error number: a number, not a string
    t("num", { n: "1" });
    t("plural", { n: 1 });
    // @ts-expect-error plural: a number, not a string
    t("plural", { n: "1" });
    t("ordinal", { n: 1 });
    // @ts-expect-error selectordinal: a number, not a string
    t("ordinal", { n: "1" });
    t("date", { d: new Date() });
    t("date", { d: 0 });
    // @ts-expect-error date: a Date or a number, not a string
    t("date", { d: "2026-01-01" });
    t("time", { d: new Date() });
    // @ts-expect-error time: a Date or a number, not a string
    t("time", { d: "12:00" });
    t("select", { kind: "a" });
    t("select", { kind: "anything" });
    // @ts-expect-error select: a string, not a number
    t("select", { kind: 1 });
    t("both", { n: 2 });
    // @ts-expect-error an argument both plain and plural: a number, not a string
    t("both", { n: "2" });

    // @ts-expect-error a selector call checks the same types
    t(($) => $.plain, { title: 1 });
    t(($) => $.plain, { title: "Chapter 1" });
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
    // @ts-expect-error a plain argument takes a string: a number goes through {n, number}
    intl.t("simple", { name: 42 });
    // @ts-expect-error a plain argument beside a formatted one takes a string too
    intl.t("items", { count: 3, user: 7 });
    // @ts-expect-error so does one inside a tag
    intl.t("rich", { label: 1, link: (c) => `[${c}]`, br: () => "\n" });
    // @ts-expect-error and one in a select branch
    intl.t("gender", { who: "female", friend: 2 });
    // @ts-expect-error a plain argument takes no Date
    intl.t("simple", { name: new Date() });
    // @ts-expect-error nor a boolean
    intl.t("simple", { name: true });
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

    intl.t("mathAndTag", { val: "10", b: (c) => `*${c}*` });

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

    // Behaviour change: a select with an `other` branch accepts any string.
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

  it("types nested ICU tag children as the runtime part list", () => {
    const nestedEn = { nested: "A <b><i>{x}</i></b> <u>leaf</u>" } as const;
    const intl = createIntl({ defaultLocale: "en", locales: { en: nestedEn }, syntax: icuSyntax });
    type El = { readonly el: unknown };
    const out = intl.t("nested", {
      x: "y",
      b: (c) => {
        expectTypeOf(c).toEqualTypeOf<TagChildren>();
        return { el: c };
      },
      i: (c) => {
        expectTypeOf(c).toEqualTypeOf<string>();
        return c;
      },
      u: (c): El => ({ el: c }),
    });
    // `i` returns a string, so the union with a plain string result is kept (conservative).
    expectTypeOf(out).toEqualTypeOf<
      LocalizedString | readonly (string | { el: TagChildren } | El)[]
    >();
  });
});

describe("ICU type-level limits and conflicts", () => {
  it("rejects unsupported ICU argument types at compile time", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: { sp: "{n, spellout}", dur: "{n, duration}", ord: "{n, ordinal}" } as const,
      },
      syntax: icuSyntax,
    });
    // @ts-expect-error spellout is not supported by the runtime
    intl.t("sp");
    // @ts-expect-error duration is not supported by the runtime
    intl.t("dur", { n: 1 });
    // @ts-expect-error ordinal as an argument type is not supported (use selectordinal)
    intl.t("ord", { n: 1 });
  });

  it("rejects select/plural/selectordinal without an other case at compile time", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: {
          sel: "{who, select, male {He} female {She}}",
          pl: "{n, plural, one {# item}}",
          ord: "{n, selectordinal, one {#st}}",
          ok: "{n, plural, one {# item} other {# items}}",
        } as const,
      },
      syntax: icuSyntax,
    });
    // @ts-expect-error ICU requires an `other` case (MISSING_OTHER_CLAUSE at runtime)
    intl.t("sel", { who: "male" });
    // @ts-expect-error ICU requires an `other` case
    intl.t("pl", { n: 1 });
    // @ts-expect-error ICU requires an `other` case
    intl.t("ord", { n: 1 });
    intl.t("ok", { n: 1 });
    expectTypeOf<ParseICUParams<"{who, select, a {A}}">>().toHaveProperty(
      "[typedintl] select/plural needs an `other` case",
    );
  });

  it("intersects conflicting uses of the same argument", () => {
    expectTypeOf<
      ParseICUParams<"{n, plural, one {#} other {#}} {n, select, a {A} other {B}}">
    >().toEqualTypeOf<{ readonly n: never }>();
    expectTypeOf<ParseICUParams<"{x, number} {x}">>().toEqualTypeOf<{ readonly x: number }>();
  });

  it("accepts any string for a select with an other branch", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { g: "{who, select, male {He} other {They}}" } as const },
      syntax: icuSyntax,
    });
    intl.t("g", { who: "male" });
    intl.t("g", { who: "anything" });
    // @ts-expect-error select values are strings
    intl.t("g", { who: 1 });
  });

  it("brands messages that exceed the type-level parser limits", () => {
    type Many =
      ParseICUParams<"{a0} {a1} {a2} {a3} {a4} {a5} {a6} {a7} {a8} {a9} {a10} {a11} {a12} {a13} {a14} {a15} {a16} {a17} {a18} {a19} {a20} {a21} {a22} {a23} {a24} {a25} {a26} {a27} {a28} {a29} {a30} {a31} {a32} {a33} {a34} {a35} {a36} {a37} {a38} {a39} {a40} {a41} {a42} {a43} {a44} {a45} {a46} {a47} {a48} {a49} {a50} {a51} {a52} {a53} {a54} {a55} {a56} {a57} {a58} {a59} {a60} {a61} {a62} {a63} {a64} {a65} {a66} {a67} {a68} {a69} {a70} {a71} {a72} {a73} {a74} {a75} {a76} {a77} {a78} {a79} {a80} {a81} {a82} {a83} {a84} {a85} {a86} {a87} {a88} {a89}">;
    expectTypeOf<Extract<keyof Many, "[typedintl] message too complex">>().not.toBeNever();
    type ManyCases =
      ParseICUParams<"{k, select, c0 {C} c1 {C} c2 {C} c3 {C} c4 {C} c5 {C} c6 {C} c7 {C} c8 {C} c9 {C} c10 {C} c11 {C} c12 {C} c13 {C} c14 {C} c15 {C} c16 {C} c17 {C} c18 {C} c19 {C} c20 {C} c21 {C} c22 {C} c23 {C} c24 {C} c25 {C} c26 {C} c27 {C} c28 {C} c29 {C} c30 {C} c31 {C} c32 {C} c33 {C} c34 {C} c35 {C} c36 {C} c37 {C} c38 {C} c39 {C} c40 {C} c41 {C} c42 {C} c43 {C} c44 {C} other {O}}">;
    expectTypeOf<Extract<keyof ManyCases, "[typedintl] message too complex">>().not.toBeNever();
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: {
          many: "{a0} {a1} {a2} {a3} {a4} {a5} {a6} {a7} {a8} {a9} {a10} {a11} {a12} {a13} {a14} {a15} {a16} {a17} {a18} {a19} {a20} {a21} {a22} {a23} {a24} {a25} {a26} {a27} {a28} {a29} {a30} {a31} {a32} {a33} {a34} {a35} {a36} {a37} {a38} {a39} {a40} {a41} {a42} {a43} {a44} {a45} {a46} {a47} {a48} {a49} {a50} {a51} {a52} {a53} {a54} {a55} {a56} {a57} {a58} {a59} {a60} {a61} {a62} {a63} {a64} {a65} {a66} {a67} {a68} {a69} {a70} {a71} {a72} {a73} {a74} {a75} {a76} {a77} {a78} {a79} {a80} {a81} {a82} {a83} {a84} {a85} {a86} {a87} {a88} {a89}",
        } as const,
      },
      syntax: icuSyntax,
    });
    // @ts-expect-error too-complex messages cannot be called without acknowledging the brand
    intl.t("many", {});
  });
});
