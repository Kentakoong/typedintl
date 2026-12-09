import { createElement, type ReactNode } from "react";
import type * as ReactModule from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { IntlProvider, useTranslations } from "../../src/providers/react/index.js";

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

  it("still works without a promise", () => {
    expect(render(() => useTranslations("home")("title"))).toBe("<p>Home</p>");
  });
});
