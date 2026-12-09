import { describe, expect, it } from "vitest";
import { createIntl, simpleSyntax } from "../../src/core/index.js";
import { defineLocalizedRoutes, getLocaleInfo } from "../../src/seo/index.js";

/**
 * The regex-based interpolation `simpleSyntax` used before the `indexOf` scan, with names trimmed
 * of spaces (`{ name }`) as the types do.
 */
const PLACEHOLDER_RE = /\{ *([^{}]*?) *\}/gu;
const primitive = (value: unknown): string | undefined =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  typeof value === "bigint"
    ? String(value)
    : undefined;
const referenceInterpolate = (text: string, params: Record<string, unknown>): string =>
  text.replaceAll(PLACEHOLDER_RE, (placeholder, name: string) =>
    name !== "" && name !== "__proto__" && Object.hasOwn(params, name)
      ? (primitive(params[name]) ?? placeholder)
      : placeholder,
  );

/** Deterministic PRNG (a 32-bit LCG) so failures reproduce. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

const format = (template: string, params?: Record<string, unknown>): unknown =>
  simpleSyntax.format(template, params, "en");

describe("simple syntax interpolation scan", () => {
  const params: Record<string, unknown> = {
    a: "A",
    b: 2,
    ab: "AB",
    " ": "space",
    "a b": "A-B",
    constructor: "ctor",
    obj: { nested: true },
    yes: true,
    big: 10n,
    "😀": "emoji",
  };
  Object.defineProperty(params, "__proto__", { value: "proto", enumerable: true });

  it("matches the regex reference on fuzzed templates", () => {
    const alphabet = ["{", "}", "a", "b", " ", "obj", "__proto__", "constructor", "😀", "x"];
    const next = random(42);
    for (let run = 0; run < 20_000; run++) {
      let template = "";
      const length = Math.floor(next() * 14);
      for (let index = 0; index < length; index++) {
        template += alphabet[Math.floor(next() * alphabet.length)] ?? "";
      }
      expect(format(template, params)).toBe(referenceInterpolate(template, params));
    }
  });

  it("keeps unknown, inherited, non-primitive and empty placeholders verbatim", () => {
    expect(format("{missing} {toString} {obj} {} {{a}} {a{b}", params)).toBe(
      "{missing} {toString} {obj} {} {A} {a2",
    );
    expect(format("{__proto__} {constructor}", params)).toBe("{__proto__} ctor");
    expect(format("{yes}/{big}/{😀}", params)).toBe("true/10/emoji");
  });

  it("returns the template itself when nothing is replaced", () => {
    const template = "No {placeholders} here";
    expect(format(template, {})).toBe(template);
    expect(format(template)).toBe(template);
  });

  it("stays linear on brace-heavy input", () => {
    const hostile = "}".repeat(50_000) + "{".repeat(50_000) + "{a".repeat(20_000);
    const start = process.cpuUsage();
    format(hostile, params);
    const used = process.cpuUsage(start);
    expect((used.user + used.system) / 1000).toBeLessThan(500);
  });
});

const bold = (children: unknown): string => `[${String(children)}]`;

describe("simple syntax tag scan", () => {
  it("recognizes self-closing, open and close tags exactly as before", () => {
    expect(format("a<b>x</b>c", { b: bold })).toBe("a[x]c");
    expect(format("a<br/>c<br />", { br: () => "|" })).toBe("a|c|");
    expect(format("<b>x</b >", { b: bold })).toBe("[x]");
    // Not tags: a space before `>` in an opening tag, a stray `<`, a mismatched close.
    expect(format("<b >x</b>", { b: bold })).toBe("<b >x</b>");
    expect(format("1 < 2 <3", {})).toBe("1 < 2 <3");
    expect(format("<b>x</i>", { b: bold })).toBe("<b>x</i>");
    expect(
      format("<b><i>x</i></b>", { b: bold, i: (child: unknown) => `_${String(child)}_` }),
    ).toBe("[_x_]");
  });

  it("survives a renderer that re-enters the scanner", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { outer: "<b>outer</b> after", inner: "<i>in</i>" } },
    });
    const result = intl.t("outer", {
      b: () => intl.t("inner", { i: (child: unknown) => `(${String(child)})` }),
    });
    expect(result).toBe("(in) after");
  });
});

describe("catalog path lookup", () => {
  const intl = createIntl({
    defaultLocale: "en",
    locales: {
      en: {
        "flat.key": "Flat {v}",
        flat: { key: "Nested" },
        list: ["zero", "one"],
        deep: { a: { b: { c: "Deep {v}" } } },
        holder: { constructor: "Own constructor" },
        nil: null,
      },
      fr: undefined,
    },
    load: () => Promise.resolve({ deep: { a: { b: { c: "Profond {v}" } } } }),
  });
  const translate = (key: string, params?: Record<string, unknown>): unknown =>
    Reflect.apply(intl.t, undefined, [key, params]);

  it("prefers flat keys, walks nested objects and canonical array indexes", () => {
    expect(translate("flat.key", { v: 1 })).toBe("Flat 1");
    expect(translate("deep.a.b.c", { v: 2 })).toBe("Deep 2");
    expect(translate("list.1")).toBe("one");
    expect(translate("list.01")).toBe("list.01");
    expect(translate("list.length")).toBe("list.length");
    expect(translate("nil.x")).toBe("nil.x");
    expect(translate("deep.a.missing.c")).toBe("deep.a.missing.c");
  });

  it("never reaches the prototype chain", () => {
    expect(translate("holder.constructor")).toBe("Own constructor");
    expect(translate("deep.constructor")).toBe("deep.constructor");
    expect(translate("deep.__proto__")).toBe("deep.__proto__");
    expect(translate("__proto__.toString")).toBe("__proto__.toString");
    expect(translate("list.constructor")).toBe("list.constructor");
  });

  it("reads the active locale's catalog after a lazy load and a switch back", async () => {
    await intl.setLocale("fr");
    expect(translate("deep.a.b.c", { v: 3 })).toBe("Profond 3");
    expect(translate("list.0")).toBe("zero");
    await intl.setLocale("en");
    expect(translate("deep.a.b.c", { v: 4 })).toBe("Deep 4");
  });
});

describe("route helper memoization", () => {
  it("keeps results independent per route table", () => {
    const first = defineLocalizedRoutes({
      locales: ["en", "de"],
      defaultLocale: "en",
      prefixMode: "as-needed",
      pathnames: { "/about": { en: "/about", de: "/ueber-uns" } },
    });
    const second = defineLocalizedRoutes({
      locales: ["en", "de"],
      defaultLocale: "en",
      prefixMode: "always",
      pathnames: { "/about": { en: "/about", de: "/info" } },
    });
    for (let round = 0; round < 3; round++) {
      expect(first.withLocale("/about", "de")).toBe("/de/ueber-uns");
      expect(second.withLocale("/about", "de")).toBe("/de/info");
      expect(first.withoutLocale("/de/ueber-uns")).toBe("/about");
      expect(second.withoutLocale("/de/info")).toBe("/about");
    }
  });

  it("stays correct once the memo has been cleared by many distinct paths", () => {
    const routes = defineLocalizedRoutes({
      locales: ["en", "fr"],
      defaultLocale: "en",
      prefixMode: "as-needed",
      pathnames: { "/blog/[slug]": { en: "/blog/[slug]", fr: "/articles/[slug]" } },
    });
    for (let index = 0; index < 1000; index++) {
      expect(routes.withoutLocale(`/fr/articles/post-${index}`)).toBe(`/blog/post-${index}`);
    }
    expect(routes.withLocale("/blog/[slug]", "fr", { slug: "a b" })).toBe("/fr/articles/a%20b");
    expect(routes.withLocale.unsafe("/\t/evil.com", "fr")).toBe("/fr/evil.com");
  });
});

describe("lazy RTL tables", () => {
  it("resolves direction from the fallback tables", () => {
    expect(getLocaleInfo("ar-EG").dir).toBe("rtl");
    expect(getLocaleInfo("en-US").dir).toBe("ltr");
    expect(getLocaleInfo("xx_Arab").dir).toBe("rtl");
    expect(getLocaleInfo("xx_Latn").dir).toBe("ltr");
  });
});
