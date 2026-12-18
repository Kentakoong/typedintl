import { expect, it } from "vitest";
import { createI18n, words } from "../src/entry-server";

// The other order of default-first.spec.ts: another locale loads first, then the default locale.

it("loads the default locale's words after another locale's", async () => {
  await expect(words(createI18n(), "de")).resolves.toBe(
    "Hallo Ada | Dein Warenkorb | Summe 12 | Dein Konto",
  );
  await expect(words(createI18n(), "en")).resolves.toBe(
    "Hello Ada | Your cart | Total 12 | Your account",
  );
});
