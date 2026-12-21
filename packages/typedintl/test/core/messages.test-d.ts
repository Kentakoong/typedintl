import { describe, expectTypeOf, it } from "vitest";
import { createIntl, messagesOf, type LocalizedString } from "../../src/core/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const en = {
  plain: "Welcome",
  greeting: "Hello {name}!",
  rich: "Read <b>terms</b>",
  status: { ok: "OK", "404": "Not found {path}" },
  nested: { deep: { title: "Deep {x}" } },
  list: ["One", "Two"],
  123: "Numeric",
} as const;

describe("messagesOf", () => {
  const { t } = createIntl({ defaultLocale: "en", locales: { en } });
  const m = messagesOf(t);

  it("types each message like t()", () => {
    expectTypeOf(m.plain()).toEqualTypeOf<LocalizedString>();
    expectTypeOf(m.greeting({ name: "Ada" })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(m.nested.deep.title({ x: "1" })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(m[123]()).toEqualTypeOf<LocalizedString>();
    expectTypeOf(m.rich({ b: (children) => `*${children}*` })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(m.rich({ b: () => 1 })).toEqualTypeOf<readonly (string | number)[]>();
  });

  it("rejects bad keys and params", () => {
    /* oxlint-disable typescript/no-unsafe-call -- Calls on missing members are the errors under test */
    // @ts-expect-error -- unknown key
    m.nope();
    // @ts-expect-error -- missing params
    m.greeting();
    // @ts-expect-error -- misspelled param
    m.greeting({ nmae: "Ada" });
    // @ts-expect-error -- extra param
    m.greeting({ name: "Ada", extra: 1 });
    // @ts-expect-error -- params on a plain message
    m.plain({ x: 1 });
    // @ts-expect-error -- arrays are not part of the view
    m.list();
    /* oxlint-enable typescript/no-unsafe-call */
  });

  it("makes flat string maps callable like t.match", () => {
    expectTypeOf(m.status("ok")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(m.status("404", { path: "/x" })).toEqualTypeOf<LocalizedString>();
    expectTypeOf(m.status.ok()).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error -- unknown case
    m.status("teapot");
    // @ts-expect-error -- missing params of the selected case
    m.status("404");
  });

  it("follows scopes and syntaxes", () => {
    const scoped = messagesOf(t.scope("nested"));
    expectTypeOf(scoped.deep.title({ x: "1" })).toEqualTypeOf<LocalizedString>();
    const icuEn = { count: "{n, plural, one {# item} other {# items}}" } as const;
    const icu = createIntl({ defaultLocale: "en", locales: { en: icuEn }, syntax: icuSyntax });
    const mi = messagesOf(icu.t);
    expectTypeOf(mi.count({ n: 2 })).toEqualTypeOf<LocalizedString>();
    // @ts-expect-error -- plural needs `n`
    mi.count({});
  });
});
