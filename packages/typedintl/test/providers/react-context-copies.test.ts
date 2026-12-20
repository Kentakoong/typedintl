import { isObj } from "@typedintl/shared";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import type * as ReactProvider from "../../src/providers/react/index.js";

const SLOT = Symbol.for("typedintl.intlContext");

/** A fresh copy of the React provider module, as a second copy of the package loads it. */
function loadCopy(): Promise<typeof ReactProvider> {
  vi.resetModules();
  return import("../../src/providers/react/index.js");
}

/** Changes the realm's context slot, as another copy of the package would have left it. */
function patchSlot(patch: object): unknown {
  const slot: unknown = Reflect.get(globalThis, SLOT);
  Reflect.set(globalThis, SLOT, isObj(slot) ? { ...slot, ...patch } : patch);
  return slot;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("two copies of the React provider", () => {
  it("share one context: hooks of one find the provider of the other", async () => {
    const first = await loadCopy();
    const second = await loadCopy();
    expect(second).not.toBe(first);
    expect(second.IntlContext).toBe(first.IntlContext);

    const intl = createIntl({ defaultLocale: "en", locales: { en: { hello: "Hello" } } });
    const Greeting = () => createElement("p", null, second.useTranslations()("hello"));
    expect(
      renderToString(createElement(first.IntlProvider, { intl }, createElement(Greeting))),
    ).toBe("<p>Hello</p>");
  });

  it("warns in development when the copies are different versions", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const first = await loadCopy();
    const slot = patchSlot({ version: "0.0.1" });
    try {
      const second = await loadCopy();
      expect(second.IntlContext).toBe(first.IntlContext);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain("Two versions of @typedintl/core");
    } finally {
      Reflect.set(globalThis, SLOT, slot);
    }
  });

  it("does not warn in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const first = await loadCopy();
    const slot = patchSlot({ version: "0.0.1" });
    try {
      const second = await loadCopy();
      expect(second.IntlContext).toBe(first.IntlContext);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      Reflect.set(globalThis, SLOT, slot);
    }
  });

  it("keeps its own context when the realm's was made by another copy of React", async () => {
    const first = await loadCopy();
    const slot = patchSlot({ react: () => undefined });
    try {
      const second = await loadCopy();
      expect(second.IntlContext).not.toBe(first.IntlContext);
    } finally {
      Reflect.set(globalThis, SLOT, slot);
    }
  });
});
