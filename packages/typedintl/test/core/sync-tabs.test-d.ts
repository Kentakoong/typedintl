import { describe, expectTypeOf, it } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { syncTabs, type TabSync } from "../../src/tabs/index.js";

describe("syncTabs types", () => {
  it("takes a defineI18n() result and returns announce() and close()", () => {
    const i18n = defineI18n({ messages: { hi: "Hi" }, load: { th: { hi: "สวัสดี" } } });
    const tabs = syncTabs(i18n);
    expectTypeOf(tabs).toEqualTypeOf<TabSync<"en" | "th">>();
    expectTypeOf(tabs.close).toEqualTypeOf<() => void>();
    expectTypeOf(tabs.announce).parameter(0).toEqualTypeOf<"en" | "th">();
    syncTabs(i18n, {
      name: "admin",
      announce: "manual",
      follow: (locale) => {
        expectTypeOf(locale).toEqualTypeOf<"en" | "th">();
      },
      onLoadError: (_error, { locale }) => {
        expectTypeOf(locale).toEqualTypeOf<string>();
      },
    });
  });
});
