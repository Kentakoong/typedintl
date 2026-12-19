import { describe, expect, it } from "vitest";
import { renderPage } from "../src/entry-server";

// jsdom only: the server's HTML hydrates in the browser after the namespaces it recorded loaded,
// without a mismatch (Thai's account page renders the English fallback on both sides).

describe.skipIf(typeof document === "undefined")("hydration under Vitest (jsdom)", () => {
  it.each([
    ["de", "cart", "Hallo Ada", "Summe 12"],
    ["th", "account", "สวัสดี Ada", "Your account"],
  ] as const)("hydrates %s %s without a mismatch", async (locale, page, hello, words) => {
    const { html, state } = await renderPage(locale, page);
    // The client entry registers its API on globalThis.
    await import("../src/entry-client");
    const client = globalThis.typedintlClient;
    if (client === undefined) throw new TypeError("no client entry");
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    const hydrated = await client.hydratePage(container, locale, page, state);
    expect(hydrated.errors).toEqual([]);
    expect(hydrated.text).toContain(hello);
    expect(hydrated.text).toContain(words);
    container.remove();
  });
});
