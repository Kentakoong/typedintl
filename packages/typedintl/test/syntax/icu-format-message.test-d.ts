// oxlint-disable unicorn/no-thenable -- A catalog field named `then` is the case under test
import { createIntl, type MappedObjectItem } from "@typedintl/core";
import { formatMessage } from "@typedintl/core/syntax/icu";
import { describe, expectTypeOf, it } from "vitest";

describe("formatMessage types", () => {
  it("types values from the message, and requires them when it has arguments", () => {
    expectTypeOf(
      formatMessage("{count, plural, one {# item} other {# items}}", { count: 2 }, "en"),
    ).toEqualTypeOf<string>();
    formatMessage("Hello {name}", { name: "Ada" }, "th", { timeZone: "UTC" });
    formatMessage("Plain", undefined, "th", { escape: true });
    // @ts-expect-error -- the locale is required
    formatMessage("Plain", undefined);
    // @ts-expect-error -- `count` is required
    formatMessage("{count, plural, one {# item} other {# items}}", undefined, "en");
    // @ts-expect-error -- a plural count is a number
    formatMessage("{count, plural, one {# item} other {# items}}", { count: "2" }, "en");
    // @ts-expect-error -- `nmae` is not an argument of the message
    formatMessage("Hello {name}", { nmae: "Ada" }, "en");
  });

  it("accepts any values for a message typed as string", () => {
    const message: string = "Hello {name}";
    formatMessage(message, { name: "Ada" }, "en");
    formatMessage(message, undefined, "en");
  });
});

describe("t.map items", () => {
  it("leave out a field named then", () => {
    type Item = MappedObjectItem<readonly [{ readonly title: "T"; readonly then: "N" }], "simple">;
    expectTypeOf<keyof Item>().toEqualTypeOf<"title">();
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { steps: [{ title: "First", then: "Next" }] } },
    });
    intl.t.map("steps", (item) => {
      expectTypeOf(item).not.toHaveProperty("then");
      return item.title();
    });
  });
});
