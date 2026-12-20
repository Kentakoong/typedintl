import { createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createIntl, type MissingTranslationEvent } from "../../src/core/index.js";
import * as ClientNext from "../../src/providers/next/client.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { defineI18n, IntlProvider, useTranslations } from "../../src/providers/react/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

// What a component renders when an API hands it values the types never saw, and when a
// translation is missing, through the React provider and the Next.js providers.

const en = { count: "{n, plural, one {# item} other {# items}}", hi: "Hi {name}" } as const;
const fr = { count: "{n, plural, one {# article} other {# articles}}", hi: "Salut {name}" };

/** Calls an untyped translator, as code that hands it API data does. */
function call(t: unknown, key: string, params?: unknown): unknown {
  if (typeof t !== "function") return undefined;
  const out: unknown = Reflect.apply(t, undefined, [key, params]);
  return out;
}

/** Renders `key` with `params` through `useTranslations`. */
function View(props: { readonly k: string; readonly params?: unknown }): ReactElement {
  const text = call(useTranslations(), props.k, props.params);
  return createElement("p", null, typeof text === "string" ? text : "");
}

const view = (k: string, params?: unknown): ReactElement => createElement(View, { k, params });

/** An instance in "fr" that has only one message, over the main language "en". */
const partialFr = () =>
  createIntl({
    defaultLocale: "en",
    locales: { en, fr: { hi: fr.hi } },
    locale: "fr",
    syntax: icuSyntax,
  });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("the React provider", () => {
  it("reports and warns for a bad param in development, and renders", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const events: MissingTranslationEvent[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: icuSyntax,
      onMissing: (event) => {
        events.push(event);
      },
    });
    const html = renderToString(createElement(IntlProvider, { intl }, view("count", { n: "two" })));
    expect(html).toBe("<p># items</p>");
    expect(events).toMatchObject([{ reason: "invalid-param", param: "n", expected: "number" }]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('fails the render under strictParams: "throw"', () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: icuSyntax,
      strictParams: "throw",
    });
    const bad = createElement(IntlProvider, { intl }, view("hi", { name: { first: "Ada" } }));
    expect(() => renderToString(bad)).toThrow(TypeError);
    const good = createElement(IntlProvider, { intl }, view("hi", { name: "Ada" }));
    expect(renderToString(good)).toBe("<p>Hi Ada</p>");
  });

  it("renders the key for a miss in development, the main language or nothing in production", () => {
    const dev = partialFr();
    expect(renderToString(createElement(IntlProvider, { intl: dev }, view("gone")))).toBe(
      "<p>gone</p>",
    );
    vi.stubEnv("NODE_ENV", "production");
    const intl = partialFr();
    const page = createElement(
      IntlProvider,
      { intl },
      view("gone"),
      view("count", { n: 1 }),
      view("hi", { name: "Ada" }),
    );
    expect(renderToString(page)).toBe("<p></p><p>1 item</p><p>Salut Ada</p>");
  });

  it("defineI18n hands strictParams and the default missing to its instance", () => {
    const strict = defineI18n({ messages: en, syntax: icuSyntax, strictParams: "throw" });
    const bad = createElement(IntlProvider, { intl: strict.intl }, view("count", { n: "x" }));
    expect(() => renderToString(bad)).toThrow(TypeError);
    vi.stubEnv("NODE_ENV", "production");
    const { intl } = defineI18n({ messages: en, syntax: icuSyntax });
    expect(renderToString(createElement(IntlProvider, { intl }, view("gone")))).toBe("<p></p>");
  });
});

describe("the Next.js providers", () => {
  const config = { locales: ["en", "fr"], defaultLocale: "en" } as const;

  it("check params on the server and the client, from defineI18n options", async () => {
    const i18n = defineI18n({
      config,
      messages: en,
      load: { fr },
      syntax: icuSyntax,
      strictParams: "throw",
    });
    const server = await ServerNext.createNextIntl(i18n).getTranslations({ locale: "en" });
    expect(() => call(server, "count", { n: "two" })).toThrow(TypeError);
    const client = await ClientNext.createNextIntl(i18n).getTranslations({ locale: "en" });
    expect(() => call(client, "count", { n: "two" })).toThrow(TypeError);
  });

  it("render no raw key in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const i18n = defineI18n({ config, messages: en, load: { fr }, syntax: icuSyntax });
    const server = await ServerNext.createNextIntl(i18n).getTranslations({ locale: "fr" });
    expect(call(server, "gone")).toBe("");
    expect(call(server, "count", { n: 2 })).toBe("2 articles");
    const legacy = ClientNext.createNextIntl({ defaultLocale: "en", locales: { en, fr } });
    expect(call(await legacy.getTranslations({ locale: "fr" }), "gone")).toBe("");
  });
});
