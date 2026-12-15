import { describe, expect, it } from "vitest";
import { msg } from "../../src/core/index.js";
import { createTranslationMock, resolveTranslationMockPath } from "../../src/testing/index.js";

describe("resolveTranslationMockPath", () => {
  it("resolves keys, msg() descriptors and selectors, minus the namespace", () => {
    expect(resolveTranslationMockPath("auth.title", "auth")).toBe("title");
    expect(resolveTranslationMockPath(msg("auth.form.label"), "auth")).toBe("form.label");
    expect(resolveTranslationMockPath(($: { a: { b: string } }) => $.a.b)).toBe("a.b");
    // Only a whole leading segment is stripped.
    expect(resolveTranslationMockPath("authors.list", "auth")).toBe("authors.list");
    expect(resolveTranslationMockPath("title")).toBe("title");
  });

  it("rejects what t() cannot take", () => {
    expect(() => resolveTranslationMockPath(undefined)).toThrow(TypeError);
    expect(() => resolveTranslationMockPath({})).toThrow(TypeError);
  });
});

describe("createTranslationMock", () => {
  it("echoes keys relative to the namespace, or returns fixtures with placeholders filled", () => {
    const echo = createTranslationMock({ namespace: "pages.home" });
    expect(echo("title")).toBe("title");
    expect(echo("pages.home.hero.cta", { name: "Ada" })).toBe("hero.cta");
    const fixtures = createTranslationMock({
      messages: { hello: "Hello {name}, {count} new", plain: "Plain" },
    });
    expect(fixtures("hello", { name: "Ada", count: 3 })).toBe("Hello Ada, 3 new");
    expect(fixtures("hello", { name: "Ada" })).toBe("Hello Ada, {count} new");
    expect(fixtures(msg("hello", { name: "Lin", count: 1 }))).toBe("Hello Lin, 1 new");
    expect(fixtures("missing")).toBe("missing");
  });

  it("renders tags with the renderers given to the call, as t does", () => {
    const t = createTranslationMock({ messages: { terms: "Read <link>the terms</link><br/>now" } });
    expect(t("terms")).toBe("Read <link>the terms</link><br/>now");
    expect(t("terms", { name: "Ada" })).toBe("Read <link>the terms</link><br/>now");
    expect(t("terms", { link: (chunks: string) => `[${chunks}]`, br: () => "|" })).toEqual([
      "Read ",
      "[the terms]",
      "|",
      "now",
    ]);
  });

  it("builds scoped mocks", () => {
    const t = createTranslationMock({ namespace: "auth", messages: { "form.label": "Email" } });
    const form = t.scope("form");
    expect(form("label")).toBe("Email");
    expect(form("hint")).toBe("form.hint");
    expect(form.scope("inner")("x")).toBe("form.inner.x");
  });

  it("answers has as t.has does: fixture keys only, or every key without fixtures", () => {
    const fixtures = createTranslationMock({ messages: { title: "Edit", "form.ok": "OK" } });
    expect(fixtures.has("title")).toBe(true);
    expect(fixtures.scope("form").has("ok")).toBe(true);
    expect(fixtures.has("missing")).toBe(false);
    expect(createTranslationMock({ namespace: "auth" }).has("auth.anything")).toBe(true);
  });
});
