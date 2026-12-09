import { describe, expectTypeOf, it } from "vitest";
import {
  createIntl,
  type LocalizedString,
  type ParseSimpleParams,
  type TagChildren,
} from "../../src/core/index.js";

describe("simpleSyntax params", () => {
  it("names a spaced placeholder by its trimmed name", () => {
    expectTypeOf<ParseSimpleParams<"Hi { name }!">>().toEqualTypeOf<{
      readonly name: string | number;
    }>();
  });

  it("types only the tag names the runtime parses", () => {
    expectTypeOf<keyof ParseSimpleParams<"<my-tag_1>x</my-tag_1>">>().toEqualTypeOf<"my-tag_1">();
    // Not tags: no renderer param is required.
    const { t } = createIntl({
      defaultLocale: "en",
      locales: { en: { dotted: "<a.b>x</a.b>", accented: "<é>x</é>" } },
    });
    expectTypeOf(t("dotted")).toEqualTypeOf<LocalizedString>();
    expectTypeOf(t("accented")).toEqualTypeOf<LocalizedString>();
    expectTypeOf<ParseSimpleParams<"a<br />b">>().toEqualTypeOf<{
      readonly br: (children: string) => unknown;
    }>();
    expectTypeOf<ParseSimpleParams<"<b>{n}</b>">>().toEqualTypeOf<{
      readonly n: string | number;
      readonly b: (children: string) => unknown;
    }>();
    expectTypeOf<TagChildren>().toEqualTypeOf<string | readonly unknown[]>();
  });
});
