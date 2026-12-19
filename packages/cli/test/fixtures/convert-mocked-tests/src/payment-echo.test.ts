import { createUseTranslationsMock } from "@typedintl/core/testing";
import { expect, it, vi } from "vitest";
import { usePayment } from "./payment";

vi.mock(import("./i18n"), () => ({
  useTranslations: createUseTranslationsMock({ values: "echo" }),
}));

it("asks for the payment's messages", () => {
  expect(usePayment(3)).toEqual(["card", "expired(days=3)", "bank.name", "title", "payment.card"]);
});
