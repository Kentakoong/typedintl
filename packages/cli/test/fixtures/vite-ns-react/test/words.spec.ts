import { describe, expect, it } from "vitest";
import { createI18n, namespaces, renderPage, words } from "../src/entry-server";

// Under Vitest the plugin runs on Vite's dev server: each import of a namespace module is a
// handle with a loader per locale, in the node environment and in jsdom alike.

describe("namespaces under Vitest", () => {
  it("imports each namespace as a handle with a real id and a loader per locale", () => {
    const found = namespaces();
    for (const [name, info] of Object.entries(found)) {
      expect(info?.id).toMatch(new RegExp(`^[^#].*:${name}$`, "u"));
    }
    expect(found["shell"]?.locales).toEqual(["de", "en", "th"]);
    expect(found["cart"]?.locales).toEqual(["de", "en", "th"]);
    // Thai has no account namespace: no loader for it.
    expect(found["account"]?.locales).toEqual(["de", "en"]);
  });

  it("switches locales in one instance, Thai falling back to English where it has no file", async () => {
    const i18n = createI18n();
    await expect(words(i18n, "de")).resolves.toBe(
      "Hallo Ada | Dein Warenkorb | Summe 12 | Dein Konto",
    );
    await expect(words(i18n, "th")).resolves.toBe("สวัสดี Ada | ตะกร้าของคุณ | รวม 12 | Your account");
    await expect(words(i18n, "en")).resolves.toBe(
      "Hello Ada | Your cart | Total 12 | Your account",
    );
  });

  it("server-renders a lazy page in its locale and records its namespaces", async () => {
    const { html, state } = await renderPage("de", "cart");
    expect(html).toContain("Hallo Ada");
    expect(html).toContain("Dein Warenkorb");
    expect(html).toContain("Summe 12");
    expect(Object.keys(state)).toEqual(["de"]);
    const names = state["de"]?.filter((id) => typeof id === "string");
    expect(names?.map((id) => id.replace(/^.*:/u, "")).toSorted()).toEqual(["cart", "shell"]);
  });
});
