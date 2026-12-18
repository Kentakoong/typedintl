import { createElement, type ReactNode } from "react";
import type * as ReactModule from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { namespaces } from "../../src/namespace/index.js";
import { defineI18n, IntlProvider, useTranslations } from "../../src/providers/react/index.js";
import { namespaceModules } from "../helpers/namespaces.js";

// React 18: no `use` export.
vi.mock("react", async () => {
  const { use: _use, ...react18 } = await vi.importActual<typeof ReactModule>("react");
  return { ...react18, default: react18 };
});

describe("useTranslations(promise) on React 18", () => {
  const intl = createIntl({ defaultLocale: "en", locales: { en: { home: { title: "Home" } } } });
  const render = (component: () => ReactNode) =>
    renderToString(
      createElement(
        IntlProvider,
        { intl },
        createElement(() => createElement("p", null, component())),
      ),
    );

  it("throws a clear error instead of rendering before the promise settles", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(() => useTranslations(Promise.resolve("home"))("title"))).toThrow(
      "needs React 19",
    );
    expect(() => render(() => useTranslations("home", Promise.resolve())("title"))).toThrow(
      "needs React 19",
    );
    vi.restoreAllMocks();
  });

  it("names the namespace, not a promise, when it has not loaded", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const home = namespaceModules().namespace("home", { en: { title: "Home" } });
    const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
    function Title(): ReactNode {
      return createElement("p", null, i18n.useTranslations(home)("title"));
    }
    const html = () => renderToString(createElement(i18n.IntlProvider, null, createElement(Title)));
    expect(html).toThrow("an unloaded namespace (on React 18, preload it)");
    vi.restoreAllMocks();
  });

  it("renders a namespace that loaded ahead", async () => {
    const home = namespaceModules().namespace("loaded", { en: { title: "Home" } });
    const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
    await i18n.preload("en", { namespaces: [home] });
    function Title(): ReactNode {
      return createElement("p", null, i18n.useTranslations(home)("title"));
    }
    expect(renderToString(createElement(i18n.IntlProvider, null, createElement(Title)))).toBe(
      "<p>Home</p>",
    );
  });

  it("still works without a promise", () => {
    expect(render(() => useTranslations("home")("title"))).toBe("<p>Home</p>");
  });
});
