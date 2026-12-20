import { loadWithWords } from "@typedintl/core/namespace";
import { describe, expect, it } from "vitest";
import account from "#locales/account";
import { createI18n } from "../src/i18n";

// jsdom only: a test that renders no provider and never sets a locale, then waits for a lazy
// module's words (`loadWithWords`). No page locale will ever be known: the words load in the
// active one (the default) instead of waiting for it forever.

describe.skipIf(typeof document === "undefined")("a lazy module's words with no locale set", () => {
  it("loads them in the default locale, and settles", async () => {
    const i18n = createI18n();
    await loadWithWords(() => import("../src/pages/account"));
    expect(i18n.intl.t.scope(account)("title")).toBe("Your account");
  });
});
