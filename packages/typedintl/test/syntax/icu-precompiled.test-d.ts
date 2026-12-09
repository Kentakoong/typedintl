import { createIntl } from "@typedintl/core";
import * as full from "@typedintl/core/syntax/icu";
import * as precompiled from "@typedintl/core/syntax/icu/precompiled";
import { describe, expectTypeOf, it } from "vitest";

const en = {
  greet: "Hello {name}",
  items: "{count, plural, offset:1 =0 {None} one {# item for {user}} other {# items for {user}}}",
  rank: "{place, selectordinal, one {#st} other {#th}}",
  when: "At {ts, date, ::yyyyMMMd}",
  role: "{role, select, admin {Admin} other {Guest}}",
  rich: "Click <link>{label}</link>",
} as const;

describe("typedintl/syntax/icu/precompiled types", () => {
  it("exposes the same adapter and helper types as typedintl/syntax/icu", () => {
    expectTypeOf(precompiled.icuSyntax).toEqualTypeOf(full.icuSyntax);
    expectTypeOf(precompiled.createICUSyntax).toEqualTypeOf(full.createICUSyntax);
    expectTypeOf(precompiled.parseICU).toEqualTypeOf(full.parseICU);
    expectTypeOf(precompiled.ICU_COMPILED_VERSION).toEqualTypeOf(full.ICU_COMPILED_VERSION);
    expectTypeOf<precompiled.ICUSyntaxError>().toEqualTypeOf<full.ICUSyntaxError>();
    expectTypeOf<precompiled.ICUCompiledMessages>().toEqualTypeOf<full.ICUCompiledMessages>();
    expectTypeOf<precompiled.ICUSyntaxOptions>().toEqualTypeOf<full.ICUSyntaxOptions>();
    expectTypeOf<precompiled.ICUNamedStyles>().toEqualTypeOf<full.ICUNamedStyles>();
    expectTypeOf<precompiled.IRMessage>().toEqualTypeOf<full.IRMessage>();
    expectTypeOf<precompiled.IRMatch>().toEqualTypeOf<full.IRMatch>();
    expectTypeOf<precompiled.IRMeta>().toEqualTypeOf<full.IRMeta>();
    expectTypeOf<precompiled.IRPart>().toEqualTypeOf<full.IRPart>();
    expectTypeOf<precompiled.ParseICUResult>().toEqualTypeOf<full.ParseICUResult>();
    expectTypeOf<precompiled.ParseICUParams<typeof en.items>>().toEqualTypeOf<
      full.ParseICUParams<typeof en.items>
    >();
  });

  it("infers identical t() params with either module", () => {
    const withParser = createIntl({ defaultLocale: "en", locales: { en }, syntax: full.icuSyntax });
    const withPlugin = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: precompiled.icuSyntax,
    });
    expectTypeOf(withPlugin.t).toEqualTypeOf(withParser.t);
    expectTypeOf<precompiled.ParseICUParams<typeof en.items>>().toEqualTypeOf<{
      readonly count: number;
      readonly user: string | number;
    }>();

    withPlugin.t("items", { count: 1, user: "Ada" });
    withPlugin.t("rank", { place: 2 });
    withPlugin.t("when", { ts: Date.now() });
    withPlugin.t("role", { role: "admin" });
    // @ts-expect-error -- `count` is required, exactly as with the parser build
    withPlugin.t("items", { user: "Ada" });
    // @ts-expect-error -- `place` must be a number
    withPlugin.t("rank", { place: "2" });
  });
});
