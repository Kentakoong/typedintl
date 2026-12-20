import { describe, expectTypeOf, it } from "vitest";
import { defineI18n, defineMessages, type ParamFreeKeyOf } from "../../src/core/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const checkout = defineMessages({
  title: "Checkout",
  total: "Total: {amount}",
  items_one: "{count} item",
  items_other: "{count} items",
  note: "Pay <b>now</b>",
  payment: {
    card: { label: "Card number", expired: "Expired {days} days ago" },
    cash: "Pay in cash",
  },
});

const words = {
  hello: "Hello",
  bye: "Bye {name}",
  nested: { ok: "OK", greet: "Hi {who}" },
} as const;

describe("ParamFreeKeyOf", () => {
  it("is the dotted keys of a namespace whose message needs no params", () => {
    expectTypeOf<ParamFreeKeyOf<typeof checkout>>().toEqualTypeOf<
      "title" | "payment.card.label" | "payment.cash"
    >();
  });

  it("leaves out a message with a placeholder or a tag, since both are params", () => {
    expectTypeOf<"total">().not.toExtend<ParamFreeKeyOf<typeof checkout>>();
    expectTypeOf<"items_one">().not.toExtend<ParamFreeKeyOf<typeof checkout>>();
    expectTypeOf<"note">().not.toExtend<ParamFreeKeyOf<typeof checkout>>();
    expectTypeOf<"payment.card.expired">().not.toExtend<ParamFreeKeyOf<typeof checkout>>();
  });

  it("takes the words of a catalog as well as a namespace", () => {
    expectTypeOf<ParamFreeKeyOf<typeof words>>().toEqualTypeOf<"hello" | "nested.ok">();
    expectTypeOf<ParamFreeKeyOf<typeof checkout>>().toEqualTypeOf<
      ParamFreeKeyOf<{
        readonly title: "Checkout";
        readonly total: "Total: {amount}";
        readonly items_one: "{count} item";
        readonly items_other: "{count} items";
        readonly note: "Pay <b>now</b>";
        readonly payment: {
          readonly card: {
            readonly label: "Card number";
            readonly expired: "Expired {days} days ago";
          };
          readonly cash: "Pay in cash";
        };
      }>
    >();
  });

  it("reads the params by the syntax, the registered one unless a second argument names it", () => {
    const icu = defineMessages({
      hello: "Hello",
      bye: "Bye {name}",
      inbox: "{count, plural, one {# message} other {# messages}}",
      quoted: "'{literal}'",
    });
    expectTypeOf<ParamFreeKeyOf<typeof icu, "icu">>().toEqualTypeOf<"hello" | "quoted">();
    // The keys of an ICU instance's translator that take no params, by the same reading.
    const { intl } = defineI18n({ messages: words, syntax: icuSyntax });
    expectTypeOf(intl.t("hello")).toBeString();
    // The simple syntax reads the quoted braces as a placeholder.
    expectTypeOf<ParamFreeKeyOf<typeof icu>>().toEqualTypeOf<"hello">();
  });

  it("types a prop, and `t(key)` of the same words takes it with no params", () => {
    const { intl } = defineI18n({ messages: words });
    const label = (key: ParamFreeKeyOf<typeof words>): string => intl.t(key);
    expectTypeOf(label).parameter(0).toEqualTypeOf<"hello" | "nested.ok">();
    // @ts-expect-error -- `bye` needs params
    label("bye");
    // @ts-expect-error -- `nested.greet` needs params
    label("nested.greet");
  });

  it("is never when no message is param-free, and leaves lists out", () => {
    expectTypeOf<ParamFreeKeyOf<{ readonly a: "{x}" }>>().toEqualTypeOf<never>();
    expectTypeOf<
      ParamFreeKeyOf<{ readonly list: readonly ["a", "b"]; readonly a: "A" }>
    >().toEqualTypeOf<"a">();
  });

  it("is the keys inside a section, relative to it, when the second argument is its path", () => {
    expectTypeOf<ParamFreeKeyOf<typeof checkout, "payment">>().toEqualTypeOf<
      "card.label" | "cash"
    >();
    expectTypeOf<ParamFreeKeyOf<typeof checkout, "payment.card">>().toEqualTypeOf<"label">();
    expectTypeOf<ParamFreeKeyOf<typeof words, "nested">>().toEqualTypeOf<"ok">();
    // A scoped translator takes them with no params.
    const { intl } = defineI18n({ messages: words });
    const scoped = intl.t.scope("nested");
    const label = (key: ParamFreeKeyOf<typeof words, "nested">): string => scoped(key);
    expectTypeOf(label).parameter(0).toEqualTypeOf<"ok">();
  });

  it("reads a section with another syntax as the third argument", () => {
    const icu = defineMessages({
      form: { hello: "Hello", quoted: "'{literal}'", bye: "Bye {name}" },
      icu: { ok: "OK", greet: "Hi {who}" },
    });
    expectTypeOf<ParamFreeKeyOf<typeof icu, "form", "icu">>().toEqualTypeOf<"hello" | "quoted">();
    expectTypeOf<ParamFreeKeyOf<typeof icu, "form">>().toEqualTypeOf<"hello">();
    // A syntax ID as the second argument names the syntax, even beside a section of that name.
    expectTypeOf<ParamFreeKeyOf<typeof icu, "icu">>().toEqualTypeOf<
      "form.hello" | "form.quoted" | "icu.ok"
    >();
    expectTypeOf<ParamFreeKeyOf<typeof icu, "icu", "icu">>().toEqualTypeOf<"ok">();
  });
});
