import { createIntl, type LocalizedString } from "@typedintl/core";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import { describe, expectTypeOf, it } from "vitest";

const en = {
  // One name, printed plain in one message and formatted in another.
  steps: ["{a}", "{a, number}"],
  sizes: { small: "{a} left", large: "{a, plural, one {# item} other {# items}} left" },
  rows: [
    { title: "{a}", note: "{b}" },
    { title: "{a, number}", note: "{b}" },
  ],
  plain: "{a}",
  counted: "{a, number}",
  dated: "{a, date}",
  chosen: "{a, select, x {X} other {O}}",
  text: ["{a}", "{a} again"],
  clash: ["{a, number}", "{a, select, x {X} other {O}}"],
  mixed: ["{a} <b>{c}</b>", "{a, number} {d, date}"],
} as const;

const { t } = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });

describe("params of several messages at once", () => {
  it("t.list: a name one item prints plain and another formats takes the format's type", () => {
    expectTypeOf(t.list("steps", { a: 1 })).toEqualTypeOf<readonly LocalizedString[]>();
    // @ts-expect-error -- the number format takes a number
    t.list("steps", { a: "1" });
    // @ts-expect-error -- the param is still required
    t.list("steps");
    // @ts-expect-error -- and a param no item uses is still refused
    t.list("steps", { a: 1, zz: 2 });
    t.list(($) => $.steps, { a: 1 });
    // @ts-expect-error -- the same through a selector
    t.list(($) => $.steps, { a: "1" });
  });

  it("t.list: a name every item prints plain still takes a string", () => {
    t.list("text", { a: "x" });
    // @ts-expect-error -- plain everywhere: a string
    t.list("text", { a: 1 });
  });

  it("t.list: two formats that share no value still take nothing", () => {
    // @ts-expect-error -- a number is no select value
    t.list("clash", { a: 1 });
    // @ts-expect-error -- and a string no number
    t.list("clash", { a: "x" });
  });

  it("t.list: the other params and tags of the items are kept", () => {
    t.list("mixed", { a: 1, c: "x", d: new Date(), b: (children) => children });
    // @ts-expect-error -- `c` is printed plain everywhere it is used
    t.list("mixed", { a: 1, c: 2, d: new Date(), b: (children) => children });
    // @ts-expect-error -- `d` is required
    t.list("mixed", { a: 1, c: "x", b: (children) => children });
  });

  it("t.map: an object's messages merge the same way", () => {
    t.map("sizes", { a: 1 });
    // @ts-expect-error -- the plural takes a number
    t.map("sizes", { a: "1" });
  });

  it("t.map with a callback: a field's messages merge the same way", () => {
    t.map("rows", (row) => [row.title({ a: 1 }), row.note({ b: "x" })]);
    // @ts-expect-error -- the number format takes a number
    t.map("rows", (row) => row.title({ a: "1" }));
    // @ts-expect-error -- `b` is plain in every row
    t.map("rows", (row) => row.note({ b: 1 }));
  });

  it("t.match: a union of values merges the same way", () => {
    const size = "small" as "small" | "large";
    t.match("sizes", size, { a: 1 });
    // @ts-expect-error -- the plural takes a number
    t.match("sizes", size, { a: "1" });
    t.match("sizes", "small", { a: "1" });
    // @ts-expect-error -- one value: its own message, plain
    t.match("sizes", "small", { a: 1 });
  });

  it("t(key): a union of keys merges the same way", () => {
    const key = "plain" as "plain" | "counted";
    expectTypeOf(t(key, { a: 1 })).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error -- the number format takes a number
    t(key, { a: "1" });
    // @ts-expect-error -- a param neither message uses is still refused
    t(key, { a: 1, zz: 2 });
    // @ts-expect-error -- the param is still required
    t(key);
    const when = "plain" as "plain" | "dated";
    t(when, { a: new Date() });
    t(when, { a: 0 });
    // @ts-expect-error -- the date format takes a Date or a number
    t(when, { a: "today" });
    const which = "plain" as "plain" | "chosen";
    t(which, { a: "x" });
    // @ts-expect-error -- the select takes a string
    t(which, { a: 1 });
    const never = "counted" as "counted" | "chosen";
    // @ts-expect-error -- a number format and a select share no value
    t(never, { a: 1 });
    // One key keeps its own type.
    t("plain", { a: "x" });
    // @ts-expect-error -- plain: a string
    t("plain", { a: 1 });
  });

  it("the simple syntax has only plain placeholders: a string everywhere", () => {
    const simple = createIntl({
      defaultLocale: "en",
      locales: { en: { steps: ["{a}", "{a} {b}"] } as const },
    }).t;
    simple.list("steps", { a: "x", b: "y" });
    // @ts-expect-error -- plain: a string
    simple.list("steps", { a: 1, b: "y" });
  });
});
