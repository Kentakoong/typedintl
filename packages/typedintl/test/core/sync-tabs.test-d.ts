import { describe, expectTypeOf, it } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { syncTabs } from "../../src/tabs/index.js";

describe("syncTabs types", () => {
  it("takes a defineI18n() result and returns close()", () => {
    const i18n = defineI18n({ messages: { hi: "Hi" }, load: { th: { hi: "สวัสดี" } } });
    expectTypeOf(syncTabs(i18n)).toEqualTypeOf<() => void>();
    syncTabs(i18n, {
      name: "admin",
      onLoadError: (_error, { locale }) => {
        expectTypeOf(locale).toEqualTypeOf<string>();
      },
    });
  });
});
