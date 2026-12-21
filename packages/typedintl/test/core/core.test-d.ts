import { describe, expectTypeOf, it } from "vitest";
import {
  TYPEDINTL_VERSION,
  composeCatalogs,
  createIntl,
  msg,
  variableList,
  type InferSyntaxParams,
  type LeafPaths,
  type LocaleShape,
  type LocalizedString,
  type ExactParamsArgs,
  type TagChildren,
  type UnknownParam,
  type IntlInstance,
  type TranslationFn,
  type CatalogObject,
} from "../../src/core/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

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
    expectTypeOf(TYPEDINTL_VERSION).toEqualTypeOf<string>();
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

    intl.t(($) => $.common.something[123].aaaa, { id: "1" });
    intl.t("common.something.123.aaaa", { id: "1" });
    intl.t.scope("common")("something.123.aaaa", { id: "1" });
    intl.t.scope("common")(($) => $.something[123].aaaa, { id: "1" });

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
    // @ts-expect-error a placeholder takes a string, not a number
    intl.t("greeting", { name: 42 });
    // @ts-expect-error so does one inside a tag
    intl.t("rich", { label: 1, link: (c) => `[${c}]` });
    // @ts-expect-error and one read through a scope
    intl.t.scope("common")("something.123.aaaa", { id: 1 });
    // @ts-expect-error or a selector
    intl.t(($) => $.greeting, { name: 42 });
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

    // Other locales may hold a different number of entries, so lists are arrays, not tuples.
    const steps = intl.t.list(($) => $.common.steps);
    expectTypeOf(steps).toEqualTypeOf<readonly LocalizedString[]>();
    expectTypeOf(intl.t.list("common.steps")).toEqualTypeOf<readonly LocalizedString[]>();

    const tips = intl.t.list(($) => $.common.tips);
    expectTypeOf(tips).toEqualTypeOf<readonly LocalizedString[]>();

    // The active locale's object may lack keys of the default locale's, so entries are optional.
    const statusMap = intl.t.map(($) => $.common.status, { reason: "done" });
    expectTypeOf(statusMap).toEqualTypeOf<{
      readonly open?: LocalizedString;
      readonly closed?: LocalizedString;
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

const holes = {
  hello: "Hi {name}",
  plain: "Plain",
  rich: "Click <b>{label}</b>",
  nested: "A <b><i>x</i></b>",
  steps: ["Step {n}", "Done <b>now</b>"],
  status: { open: "Open {who}", closed: "Closed" },
  richStatus: { on: "<b>On</b>", off: "Off" },
  faq: [{ q: "Q {plan}", a: "See <b>docs</b>" }],
  a: { b: "B", hello: "Hello {name}" },
} as const;

describe("type-safety holes", () => {
  const intl = createIntl({ defaultLocale: "en", locales: { en: holes } });

  it("rejects extra and misspelled params on every params-accepting overload", () => {
    intl.t("hello", { name: "Ada" });

    // @ts-expect-error extra param on string key
    intl.t("hello", { name: "Ada", extra: 1 });

    // @ts-expect-error misspelled param plus correct one
    intl.t("hello", { name: "Ada", nmae: "x" });

    // @ts-expect-error extra param on selector
    intl.t(($) => $.hello, { name: "Ada", extra: 1 });

    // @ts-expect-error extra param on scoped t
    intl.t.scope("a")("hello", { name: "Ada", extra: 1 });

    // @ts-expect-error extra param on list
    intl.t.list("steps", { n: "1", b: (c) => c, extra: 1 });

    // @ts-expect-error extra param on map
    intl.t.map("status", { who: "Ada", extra: 1 });

    // @ts-expect-error extra param on match
    intl.t.match("status", "open", { who: "Ada", extra: 1 });

    intl.t.map("faq", (item) => {
      // @ts-expect-error extra param on mapped array item
      item.q({ plan: "Pro", extra: 1 });
      return item.q({ plan: "Pro" });
    });
  });

  it("types unknown params as a self-explaining literal instead of never", () => {
    expectTypeOf<
      ExactParamsArgs<{ name: string }, { name: string; extra: number }>
    >().toEqualTypeOf<[params: { name: string; extra: UnknownParam }]>();
    expectTypeOf<UnknownParam>().toEqualTypeOf<"[typedintl] unknown param — not used by this message">();
    const params = { name: "Ada", count: 2 };
    // @ts-expect-error count: Type 'number' is not assignable to type '"[typedintl] unknown param — not used by this message"'
    intl.t("hello", params);
  });

  it("checks msg() params for selector and string forms", () => {
    intl.t(msg<typeof holes>(($) => $.hello, { name: "Ada" }));
    intl.t(msg<typeof holes>(($) => $.plain));

    // @ts-expect-error unknown param on selector-form msg
    msg<typeof holes>(($) => $.hello, { bogus: 1 });

    // @ts-expect-error missing required params on selector-form msg
    msg<typeof holes>(($) => $.hello);

    // @ts-expect-error params on a zero-param message
    msg<typeof holes>(($) => $.plain, { bogus: 1 });

    // @ts-expect-error extra param on string-form msg is rejected at t()
    intl.t(msg("hello", { name: "Ada", extra: 1 }));

    // @ts-expect-error misspelled param on string-form msg is rejected at t()
    intl.t(msg("hello", { nmae: "Ada" }));
  });

  it("derives rich-text results from the message and renderer return types", () => {
    type El = { readonly el: string };

    expectTypeOf(intl.t("plain")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(
      intl.t("rich", { label: "x", b: (c) => `[${c}]` }),
    ).toEqualTypeOf<LocalizedString>();

    const objOnly = intl.t("rich", { label: "x", b: (c): El => ({ el: c }) });
    expectTypeOf(objOnly).toEqualTypeOf<readonly (string | El)[]>();
    // @ts-expect-error part list is not a string
    objOnly.toUpperCase(); // oxlint-disable-line typescript/no-unsafe-call -- Intentional invalid string method in negative type test

    const mixed = intl.t("rich", { label: "x", b: (c): string | El => ({ el: c }) });
    expectTypeOf(mixed).toEqualTypeOf<LocalizedString | readonly (string | El)[]>();
    // @ts-expect-error renderer may return a non-string, so the result may be a part list
    mixed.toUpperCase(); // oxlint-disable-line typescript/no-unsafe-call -- Intentional invalid string method in negative type test

    expectTypeOf(intl.t(($) => $.rich, { label: "x", b: (c): El => ({ el: c }) })).toEqualTypeOf<
      readonly (string | El)[]
    >();

    expectTypeOf(
      intl.t(msg("rich", { label: "x", b: (c: string): El => ({ el: c }) })),
    ).toEqualTypeOf<readonly (string | El)[]>();

    expectTypeOf(intl.t.match("richStatus", "on", { b: (c): El => ({ el: c }) })).toEqualTypeOf<
      readonly (string | El)[]
    >();
    expectTypeOf(intl.t.match("richStatus", "off")).toEqualTypeOf<LocalizedString>();

    expectTypeOf(intl.t.list("steps", { n: "1", b: (c): El => ({ el: c }) })).toEqualTypeOf<
      readonly (LocalizedString | readonly (string | El)[])[]
    >();

    expectTypeOf(intl.t.map("richStatus", { b: (c): El => ({ el: c }) })).toEqualTypeOf<{
      readonly on?: readonly (string | El)[];
      readonly off?: LocalizedString;
    }>();

    intl.t.map("faq", (item) => {
      expectTypeOf(item.a({ b: (c): El => ({ el: c }) })).toEqualTypeOf<readonly (string | El)[]>();
      return null;
    });
  });

  it("types nested tag children as the runtime part list", () => {
    intl.t("nested", {
      b: (c) => {
        expectTypeOf(c).toEqualTypeOf<TagChildren>();
        return c;
      },
      i: (c) => {
        expectTypeOf(c).toEqualTypeOf<string>();
        return { el: c };
      },
    });
  });

  it("reports wrong string keys against the key union", () => {
    // @ts-expect-error unknown key; error names the key union
    intl.t("a.helo");
    // @ts-expect-error unknown list key
    intl.t.list("nope");
    // @ts-expect-error unknown map key
    intl.t.map("nope");
    // @ts-expect-error unknown match key
    intl.t.match("nope", "x");
  });
});

describe("path depth limit", () => {
  it("keeps 8-segment keys and brands deeper nesting instead of dropping it", () => {
    const deep = {
      a: { b: { c: { d: { e: { f: { g: { h: "eight" } } } } } } },
      x: { b: { c: { d: { e: { f: { g: { h: { i: "nine" } } } } } } } },
    } as const;
    const intl = createIntl({ defaultLocale: "en", locales: { en: deep } });
    expectTypeOf(intl.t("a.b.c.d.e.f.g.h")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(intl.t(($) => $.a.b.c.d.e.f.g.h)).toEqualTypeOf<LocalizedString>();
    expectTypeOf<
      Extract<LeafPaths<typeof deep>, `x.${string}`>
    >().toEqualTypeOf<"x.b.c.d.e.f.g.h.[typedintl] nesting deeper than 8 levels is not typed">();
    // @ts-expect-error selecting below the depth limit is a type error, not a silent string
    // oxlint-disable-next-line typescript/no-unsafe-return -- the selected path is intentionally an error type
    intl.t(($) => $.x.b.c.d.e.f.g.h.i);
  });

  it("types a scope deep in the catalog, as folder-path namespaces produce", () => {
    const catalog = {
      pages: {
        courses: {
          "[courseId]": {
            learn: {
              components: {
                content: { quiz: { title: "Quiz", score: "{score} of {total}" } },
              },
            },
          },
        },
      },
    } as const;
    const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });
    const t = intl.t.scope("pages.courses.[courseId].learn.components.content.quiz");
    expectTypeOf(t("title")).toEqualTypeOf<LocalizedString>();
    t("score", { score: "1", total: "2" });
    // @ts-expect-error a placeholder takes a string, not a number
    t("score", { score: 1, total: "2" });
    // @ts-expect-error unknown key in the scope
    t("nope");
  });
});

describe("IntlInstance members", () => {
  it("exposes getLocale as a readonly bound function property", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en, th: undefined } });
    const { getLocale } = intl;
    expectTypeOf(getLocale).toEqualTypeOf<() => "en" | "th">();
    // @ts-expect-error -- getLocale is readonly
    intl.getLocale = getLocale;
  });
});

/** One of two values, typed as their union. */
const pick = <T>(a: T, b: T): T => (Date.now() % 2 === 0 ? a : b);

describe("t.has", () => {
  const catalog = {
    reasons: {
      quota: "Out of quota",
      expired: "Expired {days, number} days ago",
      late: "Late by {days, number} days",
      banned: "Banned by {name}",
      unknown: "Unknown",
    },
    page: { title: "Title" },
  } as const;
  const intl = createIntl({ defaultLocale: "en", locales: { en: catalog }, syntax: icuSyntax });

  it("narrows a runtime key to the namespace's keys", () => {
    const t = intl.t.scope("reasons");
    const key: string = String(Date.now());
    if (t.has(key)) {
      expectTypeOf(key).toEqualTypeOf<"quota" | "expired" | "late" | "banned" | "unknown">();
    }
    const plain = intl.t.scope("reasons");
    if (plain.has(key) && key !== "expired" && key !== "late" && key !== "banned") {
      expectTypeOf(plain(key)).toBeString();
      // @ts-expect-error no message of the narrowed key takes params
      plain(key, { days: 1 });
    }
    // @ts-expect-error an unchecked string is not a key
    t(key);
  });

  it("requires the params of every message a narrowed key may name", () => {
    const code = String(Date.now());
    const key = `reasons.${code}` as const;
    if (intl.t.has(key)) {
      expectTypeOf(key).toEqualTypeOf<
        "reasons.quota" | "reasons.expired" | "reasons.late" | "reasons.banned" | "reasons.unknown"
      >();
      // @ts-expect-error expired, late and banned take params
      intl.t(key);
      // @ts-expect-error banned also takes name
      intl.t(key, { days: 1 });
      expectTypeOf(intl.t(key, { days: 1, name: "Ada" })).toEqualTypeOf<LocalizedString>();
      // @ts-expect-error no message takes `extra`
      intl.t(key, { days: 1, name: "Ada", extra: 1 });
    }
  });

  it("leaves the key unchanged when the answer is false", () => {
    const key = pick("reasons.quota" as const, "reasons.expired" as const);
    if (intl.t.has(key)) {
      expectTypeOf(key).toEqualTypeOf<"reasons.quota" | "reasons.expired">();
    } else {
      // A key of the catalog can still be missing from the active locale.
      expectTypeOf(key).toEqualTypeOf<"reasons.quota" | "reasons.expired">();
    }
  });

  it("does not check params for a plain string narrowed over a whole translator", () => {
    // Narrowed to every key of the translator: checking would parse every message.
    const t = intl.t.scope("reasons");
    const key: string = String(Date.now());
    if (t.has(key)) {
      expectTypeOf(t(key)).toEqualTypeOf<LocalizedString>();
      expectTypeOf(t(key, { days: 1 })).toEqualTypeOf<LocalizedString>();
    }
  });

  it("keeps a wider catalog's translator assignable to a narrower catalog's", () => {
    const shared = { reasons: { quota: "Out of quota" } } as const;
    const wide = createIntl({
      defaultLocale: "en",
      locales: { en: { ...shared, app: { title: "App" } } },
      syntax: icuSyntax,
    });
    expectTypeOf(wide.t).toExtend<TranslationFn<typeof shared, "icu">>();
    expectTypeOf(wide).toExtend<Pick<IntlInstance<typeof shared, "en", "icu">, "t" | "has">>();
  });
});

describe("union keys", () => {
  const catalog = {
    reasons: {
      quota: "Out of quota",
      expired: "Expired {days, number} days ago",
      late: "Late by {days, number} days",
      banned: "Banned by {name}",
      unknown: "Unknown",
    },
  } as const;
  const { t } = createIntl({ defaultLocale: "en", locales: { en: catalog }, syntax: icuSyntax });

  it("requires the params every member takes", () => {
    const key = pick("reasons.expired" as const, "reasons.late" as const);
    // @ts-expect-error both messages take days
    t(key);
    expectTypeOf(t(key, { days: 2 })).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error days is a number
    t(key, { days: "2" });
  });

  it("intersects the params of members that take different ones", () => {
    const key = pick("reasons.expired" as const, "reasons.banned" as const);
    // @ts-expect-error banned takes name
    t(key, { days: 2 });
    expectTypeOf(t(key, { days: 2, name: "Ada" })).toEqualTypeOf<LocalizedString>();
  });

  it("requires params when one member of a mixed union takes them", () => {
    const key = pick("reasons.quota" as const, "reasons.expired" as const);
    // @ts-expect-error expired takes days
    t(key);
    expectTypeOf(t(key, { days: 2 })).toEqualTypeOf<LocalizedString>();
  });

  it("takes no params when no member takes them", () => {
    const key = pick("reasons.quota" as const, "reasons.unknown" as const);
    expectTypeOf(t(key)).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error neither message takes params
    t(key, { days: 2 });
  });

  it("checks union keys of a scoped translator the same way", () => {
    const scoped = t.scope("reasons");
    const key = pick("expired" as const, "unknown" as const);
    // @ts-expect-error expired takes days
    scoped(key);
    expectTypeOf(scoped(key, { days: 2 })).toEqualTypeOf<LocalizedString>();
  });

  it("does not check params for a union of every key of a translator", () => {
    // Every key: the bound that keeps a mistyped key from typing every message.
    const scoped = createIntl({
      defaultLocale: "en",
      locales: { en: { pair: { a: "A {x}", b: "B" } } as const },
      syntax: icuSyntax,
    }).t.scope("pair");
    const key = pick("a" as const, "b" as const);
    expectTypeOf(scoped(key)).toEqualTypeOf<LocalizedString>();
    expectTypeOf(scoped(key, { any: 1 })).toEqualTypeOf<LocalizedString>();
    // One key short of every key: checked.
    // @ts-expect-error a takes x
    scoped(pick("a" as const, "a" as const));
  });

  it("checks the params of a catalog's only message", () => {
    const one = createIntl({
      defaultLocale: "en",
      locales: { en: { only: "Hi {name}" } as const },
      syntax: icuSyntax,
    });
    // @ts-expect-error only takes name
    one.t("only");
    expectTypeOf(one.t("only", { name: "Ada" })).toEqualTypeOf<LocalizedString>();
    const scoped = createIntl({
      defaultLocale: "en",
      locales: { en: { page: { title: "Hi {name}" }, other: "Other" } as const },
      syntax: icuSyntax,
    }).t.scope("page");
    // @ts-expect-error title takes name
    scoped("title");
    expectTypeOf(scoped("title", { name: "Ada" })).toEqualTypeOf<LocalizedString>();
  });
});

/** A translator over an erased catalog, as `useTranslations()` returns without `Register`. */
declare const untyped: TranslationFn<CatalogObject, "icu">;

describe("untyped translators", () => {
  it("translate any map entry with t.match", () => {
    expectTypeOf(untyped.match("status", "active")).toExtend<string | readonly unknown[]>();
    expectTypeOf(untyped.match("errors.http", 404, { url: "/" })).toExtend<
      string | readonly unknown[]
    >();
    expectTypeOf(untyped("any.key", { any: 1 })).toExtend<string | readonly unknown[]>();
    const key: string = String(Date.now());
    if (untyped.has(key)) expectTypeOf(key).toEqualTypeOf<string>();
  });
});
