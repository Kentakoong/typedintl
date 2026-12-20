import { expect, it, vi } from "vitest";
import { Route } from "../src/routes/checkout";
import { meta } from "../src/routes/orders";

// A test reads a route's head and meta directly, with no router and no preload: under Vitest the
// plugin loads, as each route module is imported, what its code outside components reads.

it("reads a route's head and a route module's meta with no preload, in every locale", () => {
  const warn = vi.spyOn(console, "warn");
  const { head } = Route.options;
  expect(head({ match: { context: { locale: "de" } } })).toBe("Kasse");
  expect(head({ match: { context: { locale: "en" } } })).toBe("Checkout");
  expect(meta({ params: { lang: "de" } })).toEqual([{ title: "Deine Bestellungen" }]);
  expect(warn).not.toHaveBeenCalled();
});
