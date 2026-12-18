import { describe, expect, it } from "vitest";
// oxlint-disable-next-line import/no-unassigned-import -- The app runs for its namespaces on globalThis.
import "../src/main";

// Under Vitest the plugin runs on Vite's dev server: the app's own namespace (`#locales/home`),
// the kit's exported one (`@fixture/kit/locales/forms`) and the one the kit's code imports through
// its own `#locales` are handles with a loader per locale.

const HANDLE = Symbol.for("typedintl.namespace");

function info(value: unknown): { id: unknown; locales: Set<string> } {
  const state: unknown =
    typeof value === "object" && value !== null ? Reflect.get(value, HANDLE) : 0;
  if (typeof state !== "object" || state === null) return { id: undefined, locales: new Set() };
  const loaders: unknown = Reflect.get(state, "loaders");
  return {
    id: Reflect.get(state, "id"),
    locales: new Set(typeof loaders === "object" && loaders !== null ? Object.keys(loaders) : []),
  };
}

describe("workspace namespaces under Vitest", () => {
  it("imports the app's and the kit's namespaces as handles with a loader per locale", () => {
    const found = globalThis.signupNamespaces ?? {};
    expect(info(found["home"])).toEqual({ id: "apps/web:home", locales: new Set(["de", "en"]) });
    expect(info(found["forms"])).toEqual({
      id: "packages/kit:forms",
      locales: new Set(["de", "en"]),
    });
    // The kit's own import of `#locales/forms` is the same namespace.
    expect(found["emailField"]).toBe(found["forms"]);
  });

  it("renders the app's and the kit's words in each locale", async () => {
    const render = globalThis.renderSignup;
    if (render === undefined) throw new TypeError("no renderer");
    await expect(render("de")).resolves.toBe(
      "Registrieren | E-Mail-Adresse | Gib deine E-Mail-Adresse ein",
    );
    await expect(render("en")).resolves.toBe("Sign up | Email address | Enter your email");
  });
});
