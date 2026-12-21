import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  createIntl,
  defineI18n,
  defineMessages,
  msg,
  type MissingTranslationEvent,
} from "../../src/core/index.js";
import { namespaces } from "../../src/namespace/index.js";
import { createReactI18n, defineI18n as defineReactI18n } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import {
  createTranslationMock,
  createTypedTranslationMock,
  createUseLocaleMock,
  createEchoI18n,
  createUseTranslationsMock,
  echoNamespaces,
  resolveTranslationMockPath,
  translateByKey,
} from "../../src/testing/index.js";
import { namespaceModules } from "../helpers/namespaces.js";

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
    // Not stripped: the real `pages.home` translator reads `pages.home.pages.home.hero.cta`.
    expect(echo("pages.home.hero.cta", { name: "Ada" })).toBe("pages.home.hero.cta");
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
    // Tags without a renderer keep their text, as `t` renders them.
    expect(t("terms")).toBe("Read the termsnow");
    expect(t("terms", { name: "Ada" })).toBe("Read the termsnow");
    // All-string parts join into one string; a renderer returning another value keeps the parts.
    expect(t("terms", { link: (chunks: string) => `[${chunks}]`, br: () => "|" })).toBe(
      "Read [the terms]|now",
    );
    expect(t("terms", { link: (chunks: string) => [chunks], br: () => "|" })).toEqual([
      "Read ",
      ["the terms"],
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

/** Calls a translator with arguments outside its typed overloads. */
const call = (t: unknown, ...args: unknown[]): unknown =>
  typeof t === "function" ? Reflect.apply(t, undefined, args) : undefined;

describe("createTranslationMock matches the real translator", () => {
  const en = {
    hi: "Hi {first} {last}",
    spaced: "Hi { name }",
    items: "{count, plural, one {# item} other {# items}}",
    auth: { auth: { x: "deep" }, title: "T" },
    rich: "a <b>x <i>y</i></b>",
  };
  const real = createIntl({ defaultLocale: "en", locales: { en } }).t;
  const flat = { hi: en.hi, spaced: en.spaced, items: en.items, rich: en.rich };
  const mock = createTranslationMock({ messages: { ...flat, "auth.auth.x": "deep" } });
  const renderers = {
    b: (chunks: unknown) => ({ b: chunks }),
    i: (chunks: unknown) => ({ i: chunks }),
  };

  it.each<[string, unknown[], unknown]>([
    [
      "values replace a descriptor's params",
      [msg("hi", { first: "A", last: "B" }), { first: "Z" }],
      "Hi Z {last}",
    ],
    ["a descriptor's own params", [msg("hi", { first: "A", last: "B" })], "Hi A B"],
    ["spaced placeholders", ["spaced", { name: "N" }], "Hi N"],
    ["an empty key", [""], ""],
    [
      "nested tags render their children first",
      ["rich", renderers],
      ["a ", { b: ["x ", { i: "y" }] }],
    ],
  ])("%s", (_case, args, expected) => {
    expect(call(real, ...args)).toEqual(expected);
    expect(call(mock, ...args)).toEqual(expected);
  });

  it('answers has("") as t.has does, with or without fixtures', () => {
    expect(real.has("")).toBe(false);
    expect(mock.has("")).toBe(false);
    expect(createTranslationMock().has("")).toBe(false);
  });

  it("reads a key that repeats the namespace under it, as a scoped t does", () => {
    const scopedReal = real.scope("auth");
    const scopedMock = createTranslationMock({ namespace: "auth", messages: { "auth.x": "deep" } });
    expect(call(scopedReal, "auth.x")).toBe("deep");
    expect(scopedMock("auth.x")).toBe("deep");
    expect(scopedMock.has("auth.x")).toBe(true);
    expect(scopedMock.has("x")).toBe(false);
  });

  it("returns one scope per namespace, as t.scope does", () => {
    expect(real.scope("auth")).toBe(real.scope("auth"));
    expect(mock.scope("auth")).toBe(mock.scope("auth"));
    expect(mock.scope("auth").scope("auth")).toBe(mock.scope("auth").scope("auth"));
    expect(mock.scope("auth")("auth.x")).toBe("deep");
  });

  it("formats fixtures with the given syntax and locale", () => {
    const icuReal = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax }).t;
    const icuMock = createTranslationMock({ messages: flat, syntax: icuSyntax });
    expect(call(icuReal, "items", { count: 2 })).toBe("2 items");
    expect(icuMock("items", { count: 2 })).toBe("2 items");
    expect(
      createTranslationMock({ messages: flat, syntax: icuSyntax, locale: "ar" })("items", {
        count: 0,
      }),
    ).toBe(
      call(createIntl({ defaultLocale: "ar", locales: { ar: en }, syntax: icuSyntax }).t, "items", {
        count: 0,
      }),
    );
    // A template the syntax rejects falls back to the key, as `t` does.
    const broken = createTranslationMock({
      messages: { bad: "{count, plural," },
      syntax: icuSyntax,
    });
    expect(broken("bad", { count: 1 })).toBe("bad");
  });

  it("stays linear on many unclosed tags", () => {
    // The old tag regex took ~2 s here (quadratic: each unclosed tag scanned to the end).
    const template = "<a>".repeat(60_000);
    const start = performance.now();
    expect(createTranslationMock({ messages: { many: template } })("many", { a: () => "x" })).toBe(
      template,
    );
    expect(performance.now() - start).toBeLessThan(1000);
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
    expect(t("greeting", { name: "Ada", count: 2 })).toBe("greeting(name=Ada, count=2)");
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

describe("mocks over namespaces (imports of catalog modules)", () => {
  const checkout = defineMessages({
    title: "Checkout",
    payment: { card: { label: "Card number", expired: "Expired {days} days ago" } },
  });

  it("createUseTranslationsMock echoes keys relative to what the call names: a namespace, or its subtree", () => {
    const useTranslations = createUseTranslationsMock({ values: "echo" });
    const t = useTranslations(checkout);
    expect(t("title")).toBe("title");
    expect(useTranslations(checkout)).toBe(t);
    const card = useTranslations(checkout, "payment.card");
    expect(card("expired", { days: "2" })).toBe("expired(days=2)");
    expect(useTranslations(checkout, "payment.card")).toBe(card);
    expect(useTranslations(checkout, "payment")).not.toBe(card);
    expect(t.scope(checkout, "payment")("card.label")).toBe("card.label");
    expect(t.scope(checkout)("title")).toBe("title");
    expect(createTranslationMock().scope(checkout, "payment.card")("label")).toBe("label");
    // A string scope of a translator still reads from that translator's root.
    expect(t.scope("payment")("card.label")).toBe("payment.card.label");
    expect(useTranslations(checkout, "payment").scope("card")("label")).toBe("card.label");
  });

  it("fixture messages are keyed by path relative to what the call names, in that form alone", () => {
    const useTranslations = createUseTranslationsMock({
      messages: { expired: "Expired {days} days ago", "payment.card.label": "Card number" },
    });
    const card = useTranslations(checkout, "payment.card");
    expect(card("expired", { days: "3" })).toBe("Expired 3 days ago");
    expect(card.has("expired")).toBe(true);
    expect(card("label")).toBe("label");
    expect(card.has("label")).toBe(false);
    expect(useTranslations(checkout)("payment.card.label")).toBe("Card number");
    expect(createTranslationMock({ namespace: checkout })("title")).toBe("title");
  });

  it("createUseTranslationsMock with intl answers a namespace with its real messages", () => {
    const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
    const useTranslations = createUseTranslationsMock({ intl: i18n.forLocale("en") });
    expect(useTranslations(checkout)("title")).toBe("Checkout");
    expect(useTranslations(checkout, "payment.card")("expired", { days: "1" })).toBe(
      "Expired 1 days ago",
    );
  });

  it("createTypedTranslationMock is typed by a namespace", () => {
    const t = createTypedTranslationMock<typeof checkout>({ values: "echo" });
    expect(t("payment.card.label")).toBe("payment.card.label");
    expect(t.scope(checkout, "payment.card")("label")).toBe("label");
  });
});

describe("echoNamespaces", () => {
  it("is a real namespaces instance whose every message reads as its key in the namespace", async () => {
    const modules = namespaceModules();
    const checkout = modules.namespace("checkout", {
      en: { title: "Checkout", payment: { card: { expired: "Expired {days} days ago" } } },
      th: { title: "ชำระเงิน", payment: { card: { expired: "หมดอายุ {days} วัน" } } },
    });
    const i18n = defineI18n({ load: echoNamespaces(), locales: ["en", "th"] });
    const en = await i18n.intl.loadNamespace(checkout);
    expect(en("title")).toBe("title");
    expect(en("payment.card.expired", { days: "2" })).toBe("payment.card.expired");
    expect(i18n.intl.t.scope(checkout, "payment.card")("expired", { days: "2" })).toBe(
      "payment.card.expired",
    );
    const th = await i18n.intl.loadNamespace(checkout, "th");
    expect(th("title")).toBe("title");
    // A key the namespace lacks reads as the runtime writes a missing one, not as a key of it.
    const loose: (key: string) => unknown = en;
    expect(loose("nope")).toBe(`${modules.id("checkout")}.nope`);
  });

  it("echoes a namespace that carries its words (no plugin)", async () => {
    const errors = defineMessages({ fatal: { title: "Something broke" } });
    const i18n = defineI18n({ load: echoNamespaces(), locales: ["en"] });
    expect((await i18n.intl.loadNamespace(errors))("fatal.title")).toBe("fatal.title");
  });
});

describe("createEchoI18n", () => {
  it("is the app's i18n again, reading keys, with the given namespaces loaded in every locale", async () => {
    const modules = namespaceModules();
    const checkout = modules.namespace("checkout", {
      en: { title: "Checkout", pay: "Pay {amount, number}" },
      th: { title: "ชำระเงิน", pay: "จ่าย {amount, number}" },
    });
    const other = modules.namespace("other", { en: { title: "Other" }, th: { title: "อื่น" } });
    const onMissing = vi.fn<(event: MissingTranslationEvent) => void>();
    const app = defineReactI18n({
      load: namespaces(),
      locales: ["en", "th"],
      defaultLocale: "en",
      fallbackLocale: "en",
      syntax: icuSyntax,
      onMissing,
    });
    const heard: MissingTranslationEvent[] = [];
    const echo = await createEchoI18n(app, {
      namespaces: [checkout],
      onMissing: (event) => {
        heard.push(event);
      },
    });
    expectTypeOf(echo.locales).toEqualTypeOf(app.locales);
    expect(echo.locales).toEqual(["en", "th"]);
    expect(echo.defaultLocale).toBe("en");
    // Read outside React in each locale, with nothing awaited: the namespaces were loaded.
    expect(echo.forLocale("en").t.scope(checkout)("title")).toBe("title");
    expect(echo.forLocale("th").t.scope(checkout)("pay", { amount: 2 })).toBe("pay");
    // Its own instance: the app's is untouched and hears none of its misses.
    expect(echo.intl).not.toBe(app.intl);
    expect(modules.calls.toSorted()).toEqual(["checkout/en", "checkout/th"]);
    echo.forLocale("th").t.scope(other)("title");
    expect(onMissing).not.toHaveBeenCalled();
    expect(heard.map((event) => event.reason)).toEqual(["not-loaded"]);
    // The React hooks bind to it as to any defineI18n result.
    const bound = createReactI18n(echo);
    expect(bound.forLocale("th").t.scope(checkout)("title")).toBe("title");
    expect(bound.useTranslations).toBeTypeOf("function");
  });

  it("refuses what defineI18n did not make", async () => {
    // @ts-expect-error -- not an i18n object
    await expect(createEchoI18n({})).rejects.toThrow(/defineI18n/u);
  });
});
