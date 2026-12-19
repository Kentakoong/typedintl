import { createUseTranslationsMock } from "@typedintl/core/testing";
import { expect, it, vi } from "vitest";
import { usePayment } from "./payment";

vi.mock(import("./i18n"), () => ({
  useTranslations: createUseTranslationsMock({
    messages: { card: "Card", expired: "{days} days ago", "bank.name": "Bank", title: "Pay" },
  }),
}));

it("shows the payment's messages", () => {
  expect(usePayment(3)).toEqual(["Card", "3 days ago", "Bank", "Pay", "payment.card"]);
});
