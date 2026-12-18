import { expect, it } from "vitest";
import { createI18n, words } from "../src/entry-server";

// The default locale loads first, in a run that loaded nothing before: the definition's loader of
// the default locale imports the namespace's own module, which must stay its words under Vitest's
// module runner (it fetches the URL again, without the importer the plugin resolved it from).

it("loads the default locale's words when it is the first locale to load", async () => {
  await expect(words(createI18n(), "en")).resolves.toBe(
    "Hello Ada | Your cart | Total 12 | Your account",
  );
  await expect(words(createI18n(), "de")).resolves.toBe(
    "Hallo Ada | Dein Warenkorb | Summe 12 | Dein Konto",
  );
});
