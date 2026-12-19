import { expect, it } from "vitest";
// oxlint-disable-next-line import/no-unassigned-import -- The app runs for its renderer on globalThis.
import "../src/main";

// The default locale first, in a run that loaded nothing before (see vite-ns-react's spec of the
// same name): the app's namespace and the kit's.

it("renders the default locale's words when it is the first locale to load", async () => {
  const render = globalThis.renderSignup;
  if (render === undefined) throw new TypeError("no renderer");
  await expect(render("en")).resolves.toBe("Sign up | Email address | Enter your email");
  await expect(render("de")).resolves.toBe(
    "Registrieren | E-Mail-Adresse | Gib deine E-Mail-Adresse ein",
  );
});
