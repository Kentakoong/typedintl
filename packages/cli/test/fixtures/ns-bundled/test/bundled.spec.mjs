import { expect, it } from "vitest";
import { show } from "../src/app.mjs";

it("reads every language's words of a bundled namespace", async () => {
  await expect(show("de")).resolves.toEqual({
    copy: "Etwas ist kaputt",
    translated: "Versuche es noch einmal, Ada",
    missing: "(kein Text)",
    route: "Trautes Heim | Versuche es noch einmal, {name}",
  });
  await expect(show("th")).resolves.toEqual({
    copy: "Something broke",
    translated: "Try again, Ada",
    missing: "(no words)",
    route: "บ้านแสนสุข | Try again, {name}",
  });
});
