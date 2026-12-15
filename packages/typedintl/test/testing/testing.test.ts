import { describe, expect, it } from "vitest";
import { createIntl, msg } from "../../src/core/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import {
  createTranslationMock,
  createTypedTranslationMock,
  createUseLocaleMock,
  createUseTranslationsMock,
  resolveTranslationMockPath,
  translateByKey,
} from "../../src/testing/index.js";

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

describe("translateByKey", () => {
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: { a: { title: "Edit", count: "{n, plural, one {# item} other {# items}}" } } },
    syntax: icuSyntax,
  });

  it("formats a runtime key with its values as t does", () => {
    for (const key of ["a.title", "a.count"]) {
      expect(translateByKey(intl.t, key, { n: 2 })).toBe(key === "a.title" ? "Edit" : "2 items");
    }
    expect(translateByKey(intl.t.scope("a"), "count", { n: 1 })).toBe("1 item");
    expect(translateByKey(intl.t, "a.title")).toBe("Edit");
  });
});

describe("createTranslationMock with values: echo", () => {
  it("writes the values a call gave after the key, without its tag renderers", () => {
    const t = createTranslationMock({ namespace: "pages.home", values: "echo" });

    expect(t("title")).toBe("title");
    expect(t("pages.home.greeting", { name: "Ada", count: 2 })).toBe("greeting(name=Ada, count=2)");
    expect(t("terms", { link: (chunks: string) => chunks, year: 2026 })).toBe("terms(year=2026)");
    expect(t.scope("hero")("title", { name: "Ada" })).toBe("hero.title(name=Ada)");
  });

  it("keeps filling a fixture message's placeholders", () => {
    const t = createTranslationMock({ messages: { hello: "Hello {name}" }, values: "echo" });

    expect(t("hello", { name: "Ada" })).toBe("Hello Ada");
    expect(t("bye", { name: "Ada" })).toBe("bye(name=Ada)");
  });
});

describe("createTypedTranslationMock", () => {
  const catalog = {
    home: {
      title: "Home",
      greeting: "Hello {name}",
      reasons: { network: "Offline", unknown: "Something failed" },
      steps: ["One", "Two"],
    },
  } as const;

  it("answers every member of the translator with echoes", () => {
    const t = createTypedTranslationMock<(typeof catalog)["home"]>({
      namespace: "home",
      values: "echo",
    });

    expect(t("title")).toBe("title");
    expect(t("greeting", { name: "Ada" })).toBe("greeting(name=Ada)");
    expect(t.has("title")).toBe(true);
    expect(t.match("reasons", "network")).toBe("reasons.network");
    expect(t.map("reasons").unknown).toBe("reasons.unknown");
    expect(t.list("steps")).toEqual(["steps"]);
  });

  it("scopes as the real translator does", () => {
    const t = createTypedTranslationMock<typeof catalog>({ values: "echo" });

    expect(t.scope("home")("title")).toBe("home.title");
  });
});

describe("createUseTranslationsMock", () => {
  const catalog = { pages: { home: { title: "Home", greeting: "Hello {name}" } } } as const;

  it("echoes keys relative to each call's namespace, one mock per namespace", () => {
    const useTranslations = createUseTranslationsMock<typeof catalog>({ values: "echo" });
    const t = useTranslations("pages.home");

    expect(t("title")).toBe("title");
    expect(t("greeting", { name: "Ada" })).toBe("greeting(name=Ada)");
    expect(useTranslations("pages.home")).toBe(t);
    expect(useTranslations()("pages.home.title")).toBe("pages.home.title");
    expect(useTranslations("pages.home", Promise.resolve())).toBe(t);
  });
});

describe("createUseLocaleMock", () => {
  it("answers its locale, and reports each locale a component asks for", async () => {
    const asked: string[] = [];
    const useLocale = createUseLocaleMock<"en" | "th">("en", (locale) => {
      asked.push(locale);
    });
    const [locale, setLocale] = useLocale();

    expect(locale).toBe("en");
    expect(useLocale()).toBe(useLocale());
    await setLocale("th");
    expect(asked).toEqual(["th"]);
  });
});

describe("createUseTranslationsMock with intl", () => {
  const catalog = {
    pages: { home: { title: "Home", greeting: "Hello {name}" } },
  } as const;
  const intl = createIntl({ defaultLocale: "en", locales: { en: catalog } });

  it("answers each namespace with the instance's real messages, one translator per namespace", () => {
    const useTranslations = createUseTranslationsMock<typeof catalog>({ intl });
    const t = useTranslations("pages.home");

    expect(t("title")).toBe("Home");
    expect(t("greeting", { name: "Ada" })).toBe("Hello Ada");
    expect(useTranslations("pages.home")).toBe(t);
    expect(useTranslations()("pages.home.title")).toBe("Home");
  });
});
