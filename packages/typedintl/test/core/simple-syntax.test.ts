import { describe, expect, it } from "vitest";
import { createIntl, simpleSyntax } from "../../src/core/index.js";

const b = (children: unknown): string => `[${String(children)}]`;

describe("simpleSyntax placeholders and tags match their types", () => {
  it("trims spaces around a placeholder name, as the types do", () => {
    const intl = createIntl({ defaultLocale: "en", locales: { en: { hi: "Hi { name }!" } } });
    expect(intl.t("hi", { name: "Ada" })).toBe("Hi Ada!");
    expect(simpleSyntax.format("{  a}{b  }{ }", { a: 1, b: 2 }, "en")).toBe("12{ }");
  });

  it("renders tags named with ASCII letters, digits, `_` and `-` only", () => {
    expect(simpleSyntax.format("<my-tag_1>x</my-tag_1>", { "my-tag_1": b }, "en")).toBe("[x]");
    // `.` and non-ASCII names are not tags at runtime (and not typed as tags).
    expect(simpleSyntax.format("<a.b>x</a.b>", { "a.b": b }, "en")).toBe("<a.b>x</a.b>");
    expect(simpleSyntax.format("<é>x</é>", { é: b }, "en")).toBe("<é>x</é>");
    expect(simpleSyntax.format("a<br />b", { br: () => "|" }, "en")).toBe("a|b");
  });
});
