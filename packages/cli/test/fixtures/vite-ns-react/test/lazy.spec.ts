import { IntlProvider } from "@typedintl/core/providers/react";
import { act, createElement, lazy, startTransition, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import shell from "#locales/shell";
import { createI18n } from "../src/i18n";

// jsdom only: under Vitest, as in a build and in the browser, each `import()` starts loading the
// namespaces of the module graph it imports, so a screen reached through `lazy()` finds its words
// loading already. Two layers: this file's lazy page imports another page lazily. Under fake
// timers and a transition, a load started during render would leave the screen on its fallback.

const Orders = lazy(() => import("../src/pages/orders"));

const RENDER_LOAD = "started loading during render";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.skipIf(typeof document === "undefined")("a lazy screen under Vitest (jsdom)", () => {
  it("loads its words with its import(), two layers deep, under fake timers", async () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const warnings: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    });
    const i18n = createI18n();
    // The shell is imported statically, not through `import()`: the app's route would preload it.
    await i18n.preload("de", { namespaces: [shell] });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    act(() => {
      startTransition(() => {
        root.render(
          createElement(
            IntlProvider,
            { intl: i18n.intl, locale: "de" },
            createElement(Suspense, { fallback: "…" }, createElement(Orders)),
          ),
        );
      });
    });
    await vi.waitFor(
      async () => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(50);
        });
        expect(container.textContent).toBe("Dein KontoDein WarenkorbSumme 12");
      },
      { timeout: 5000, interval: 20 },
    );
    expect(warnings.filter((warning) => warning.includes(RENDER_LOAD))).toEqual([]);
    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
