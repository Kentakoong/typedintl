import { describe, expectTypeOf, it } from "vitest";
import {
  TYPEDINTL_VERSION,
  composeCatalogs,
  createIntl,
  msg,
  variableList,
  type InferSyntaxParams,
  type LocaleShape,
  type LocalizedString,
} from "../src/core/index.js";

const en = {
  plain: "Welcome",
  greeting: "Hello {name}!",
  math: "1 < 2 and 3 > 1",
  rich: "Click <link>{label}</link>",
  selfClosing: "Line 1<br/>Line 2",
  common: {
    something: {
      123: {
        aaaa: "Item {id}",
      },
    },
    steps: ["One", "Two", "Three"],
    tips: variableList(["Tip A", "Tip B"]),
    status: {
      open: "Open",
      closed: "Closed {reason}",
    },
    faq: [
      { q: "Cost for {plan}?", a: "Free" },
      { q: "Docs?", a: "See <link>here</link>" },
    ],
  },
} as const;

describe("typedintl core types", () => {
  it("preserves version and LocalizedString brand", () => {
    expectTypeOf(TYPEDINTL_VERSION).toEqualTypeOf<"0.0.0">();
    const intl = createIntl({ defaultLocale: "en", locales: { en } });

    const s = intl.t("plain");
    expectTypeOf(s).toEqualTypeOf<LocalizedString>();
    const asStr: string = s;
    expectTypeOf(asStr).toEqualTypeOf<string>();

    // @ts-expect-error raw string is not assignable to LocalizedString
    const invalidBrand: LocalizedString = "raw";
    void invalidBrand;
  });

  it("validates static keys, numeric keys, and scopes", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en } });

    intl.t(($) => $.common.something[123].aaaa, { id: 1 });
    intl.t("common.something.123.aaaa", { id: 1 });
    intl.t.scope("common")("something.123.aaaa", { id: 1 });
    intl.t.scope("common")(($) => $.something[123].aaaa, { id: 1 });

    // @ts-expect-error invalid string key
    intl.t("common.nonexistent");

    // @ts-expect-error invalid selector key
    intl.t(($) => $.common.nonexistent); // oxlint-disable-line typescript/no-unsafe-return -- Intentional invalid property access in negative type test

    // @ts-expect-error incomplete branch key cannot be translated directly
    intl.t(($) => $.common);

    // @ts-expect-error invalid scope
    intl.t.scope("nonexistent");
  });

  it("infers simpleSyntax params and rich-text tag renderers", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en } });

    intl.t("greeting", { name: "Ada" });
    intl.t("greeting", { name: 42 });
    intl.t("math");
    intl.t("selfClosing", { br: () => "\n" });

    const richStr = intl.t("rich", { label: "here", link: (c) => `[${c}]` });
    expectTypeOf(richStr).toEqualTypeOf<LocalizedString>();

    const richObj = intl.t("rich", { label: "here", link: (c) => ({ tag: "a", c }) });
    expectTypeOf(richObj).toEqualTypeOf<readonly (string | { tag: string; c: string })[]>();

    // @ts-expect-error missing required param
    intl.t("greeting");

    // @ts-expect-error wrong param name
    intl.t("greeting", { wrong: "Ada" });

    // @ts-expect-error extra param on zero-param message
    intl.t("plain", { extra: 1 });

    // @ts-expect-error math expression must not require tag params
    intl.t("math", { bad: 1 });

    // @ts-expect-error missing tag renderer
    intl.t("rich", { label: "here" });

    // Widened string allows optional params
    expectTypeOf<InferSyntaxParams<"simple", string>>().toEqualTypeOf<{
      readonly [key: string]: unknown;
    }>();
  });

  it("validates msg() descriptors against catalog", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en } });
    const ok = msg("greeting", { name: "Ada" });
    intl.t(ok);

    const badKey = msg("nope");
    // @ts-expect-error descriptor with unknown key fails at t()
    intl.t(badKey);

    const missingParam = msg("greeting");
    // @ts-expect-error descriptor missing required params fails at t()
    intl.t(missingParam);
  });

  it("enforces fixed-length tuple parity in LocaleShape and allows variableList variance", () => {
    const validTh: LocaleShape<typeof en> = {
      plain: "ยินดี",
      greeting: "สวัสดี {name}",
      math: "1 < 2",
      rich: "คลิก <link>{label}</link>",
      selfClosing: "บรรทัด 1<br/>บรรทัด 2",
      common: {
        something: { 123: { aaaa: "รายการ {id}" } },
        steps: ["1", "2", "3"],
        tips: ["หนึ่ง"],
        status: { open: "เปิด", closed: "ปิด {reason}" },
        faq: [
          { q: "ราคา {plan}?", a: "ฟรี" },
          { q: "เอกสาร?", a: "ดู <link>ที่นี่</link>" },
        ],
      },
    };
    void validTh;

    const badFaqLength: LocaleShape<{ readonly faq: readonly [{ readonly q: "Q" }] }> = {
      // @ts-expect-error object-tuple length mismatch
      faq: [{ q: "1" }, { q: "2" }],
    };
    void badFaqLength;

    const badShortTuple: LocaleShape<{ readonly steps: readonly ["a", "b", "c"] }> = {
      // @ts-expect-error tuple length 2 does not match fixed length 3
      steps: ["1", "2"],
    };
    void badShortTuple;

    const badLongTuple: LocaleShape<{ readonly steps: readonly ["a", "b"] }> = {
      // @ts-expect-error tuple length 3 does not match fixed length 2
      steps: ["1", "2", "3"],
    };
    void badLongTuple;

    const validVar: LocaleShape<{ readonly tips: ReturnType<typeof variableList> }> = {
      tips: ["only one", "two", "three", "four"],
    };
    void validVar;
  });

  it("enforces t.list, t.map, and t.match exhaustiveness", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en } });

    const steps = intl.t.list(($) => $.common.steps);
    expectTypeOf(steps).toEqualTypeOf<
      readonly [LocalizedString, LocalizedString, LocalizedString]
    >();

    const tips = intl.t.list(($) => $.common.tips);
    expectTypeOf(tips).toEqualTypeOf<readonly LocalizedString[]>();

    const statusMap = intl.t.map(($) => $.common.status, { reason: "done" });
    expectTypeOf(statusMap).toEqualTypeOf<{
      readonly open: LocalizedString;
      readonly closed: LocalizedString;
    }>();

    type ValidStatus = "open" | "closed";
    const s1 = "open" as ValidStatus;
    intl.t.match(($) => $.common.status, s1, { reason: "done" });
    intl.t.match(($) => $.common.status, "open");

    type NonExhaustiveStatus = "open" | "closed" | "pending";
    const s2 = "pending" as NonExhaustiveStatus;
    // @ts-expect-error "pending" is missing from catalog status map
    intl.t.match(($) => $.common.status, s2, { reason: "done" });

    // @ts-expect-error unknown literal status
    intl.t.match("common.status", "archived");

    const faqRows = intl.t.map(
      ($) => $.common.faq,
      (item, i) => {
        const q = item.q({ plan: "Pro" });
        const a = item.a({ link: (c) => `[${c}]` });
        return { i, q, a };
      },
    );
    expectTypeOf(faqRows).toEqualTypeOf<
      readonly { i: number; q: LocalizedString; a: LocalizedString }[]
    >();

    intl.t.map("common.faq", (item) => {
      // @ts-expect-error missing required {plan} in structured array item
      item.q();
      return item.a({ link: (c) => c });
    });
  });

  it("preserves literal structure in composeCatalogs", () => {
    const a = { common: { a: "A" } } as const;
    const b = { common: { b: "B" }, auth: { login: "Login" } } as const;
    const combined = composeCatalogs(a, b);
    const intl = createIntl({ defaultLocale: "en", locales: { en: combined } });
    expectTypeOf(intl.t("common.a")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t("auth.login")).toEqualTypeOf<LocalizedString>();
  });
});
