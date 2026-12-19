import { useLocale } from "@typedintl/core/providers/react";
import { createUseLocaleMock } from "@typedintl/core/testing";
import { expect, it, vi } from "vitest";

// The form the README gives for a test that changes the mocked locale while it runs.

type Locale = "en" | "th";
const state = vi.hoisted((): { locale: Locale } => ({ locale: "en" }));

vi.mock(import("@typedintl/core/providers/react"), async (importOriginal) => ({
  ...(await importOriginal()),
  get useLocale() {
    return createUseLocaleMock<Locale>(state.locale);
  },
}));

it("answers the locale of the moment", () => {
  expect(useLocale()[0]).toBe("en");
  state.locale = "th";
  expect(useLocale()[0]).toBe("th");
});
