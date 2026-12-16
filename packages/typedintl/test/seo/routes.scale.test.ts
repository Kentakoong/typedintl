import { describe, expect, it } from "vitest";
import { createProxy } from "../../src/next/index.js";
import { defineLocalizedRoutes, getSeoMetadata, type PathnameEntry } from "../../src/seo/index.js";

/**
 * Absolute time budgets for route resolution on a large table: 300 routes (every other one
 * dynamic) in 12 locales, each with its own pathname. Before the route index a dynamic or unknown
 * path scanned locales x routes: ~93 µs per `withLocale` of a dynamic key, 138 µs per proxied
 * dynamic path, 333-582 µs per unknown one and 2.1 ms per `getSeoMetadata`. With it they take
 * about 0.7, 4, 4 and 14 µs. The budgets leave roughly 10x of that for a loaded machine, and stay
 * far below the scanning times.
 */

const LOCALES = ["en", "th", "de", "fr", "es", "it", "ja", "ko", "zh-Hans", "zh-Hant", "pt", "id"];
const ROUTES = 300;

const pathnames: Record<string, PathnameEntry> = {};
for (let route = 0; route < ROUTES; route++) {
  const dynamic = route % 2 === 0;
  const entry: Record<string, string> = {};
  for (const locale of LOCALES) {
    entry[locale] = dynamic ? `/${locale}x${route}/[id]` : `/${locale}x${route}`;
  }
  pathnames[dynamic ? `/r${route}/[id]` : `/r${route}`] = entry;
}
const routes = defineLocalizedRoutes({
  locales: LOCALES,
  defaultLocale: "en",
  prefixMode: "as-needed",
  pathnames,
});
const proxy = createProxy({ locales: LOCALES, defaultLocale: "en" }, { routes });

/** Median microseconds per call of `run`, over 5 rounds of `calls` calls after a warm-up. */
function microsPerCall(run: () => unknown, calls: number): number {
  for (let index = 0; index < calls; index++) run();
  const rounds: number[] = [];
  for (let round = 0; round < 5; round++) {
    const start = performance.now();
    for (let index = 0; index < calls; index++) run();
    rounds.push(((performance.now() - start) / calls) * 1000);
  }
  return rounds.toSorted((a, b) => a - b)[2] ?? Number.POSITIVE_INFINITY;
}

const proxied = (path: string) => {
  const request = new Request(`https://site.test${path}`, {
    headers: { "accept-language": "th,en;q=0.5", cookie: "a=b" },
  });
  return () => proxy(request);
};

describe("route resolution at 300 routes x 12 locales", () => {
  it("resolves typed and request paths within absolute budgets", () => {
    const budgets = [
      {
        label: "withLocale, dynamic key",
        micros: microsPerCall(
          () => routes.withLocale.unsafe("/r298/[id]", "ja", { id: "1" }),
          2000,
        ),
        budget: 10,
      },
      {
        label: "proxy, static path",
        micros: microsPerCall(proxied("/th/thx299"), 2000),
        budget: 30,
      },
      {
        label: "proxy, dynamic path",
        micros: microsPerCall(proxied("/th/thx298/42"), 2000),
        budget: 30,
      },
      {
        label: "proxy, unknown path",
        micros: microsPerCall(proxied("/th/nothing/here"), 2000),
        budget: 30,
      },
      {
        label: "proxy, unprefixed unknown path",
        micros: microsPerCall(proxied("/nothing"), 2000),
        budget: 30,
      },
      {
        label: "getSeoMetadata, dynamic route",
        micros: microsPerCall(
          () =>
            getSeoMetadata({
              origin: "https://site.test",
              locale: "de",
              pathname: "/r298/[id]",
              params: { id: "42" },
              routes,
            }),
          500,
        ),
        budget: 150,
      },
    ];
    // The proxy really resolved the dynamic path (a rewrite to the internal route).
    expect(proxied("/th/thx298/42")().headers.get("x-middleware-rewrite")).toBe(
      "https://site.test/th/r298/42",
    );
    for (const { label, micros, budget } of budgets) {
      expect({ label, withinBudget: micros < budget, micros }).toMatchObject({
        label,
        withinBudget: true,
      });
    }
  });
});
