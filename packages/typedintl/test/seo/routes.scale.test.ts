import { describe, expect, it } from "vitest";
import { createProxy } from "../../src/providers/next/proxy.js";
import { defineLocalizedRoutes, getSeoMetadata, type PathnameEntry } from "../../src/seo/index.js";
import { growthBelow, midpoint } from "../helpers/complexity.js";

/**
 * Route resolution must not scan the route table: 30 and 300 routes (every other one dynamic) in
 * 12 locales, each with its own pathname. Before the route index a dynamic or unknown path scanned
 * locales x routes, so 10x the routes took ~10x as long per call (~93 µs per `withLocale` of a
 * dynamic key, 138 µs per proxied dynamic path, 333-582 µs per unknown one and 2.1 ms per
 * `getSeoMetadata` at 300 routes); with it the time per call stays about the same. Ratios of CPU
 * time, not absolute budgets: a loaded or slower machine slows both sizes alike.
 */

const LOCALES = ["en", "th", "de", "fr", "es", "it", "ja", "ko", "zh-Hans", "zh-Hant", "pt", "id"];
const SIZES = [30, 300] as const;
/** Constant time per call vs a linear scan, at 10x the routes. */
const LIMIT = midpoint(1, 10);

function fixture(count: number) {
  const pathnames: Record<string, PathnameEntry> = {};
  for (let route = 0; route < count; route++) {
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
  const proxied = (path: string) => {
    const request = new Request(`https://site.test${path}`, {
      headers: { "accept-language": "th,en;q=0.5", cookie: "a=b" },
    });
    return () => proxy(request);
  };
  // The last routes of the table: the worst case for a scan.
  const lastDynamic = count - 2;
  return {
    routes,
    proxied,
    lastDynamic,
    operations: {
      "withLocale, dynamic key": () =>
        routes.withLocale.unsafe(`/r${lastDynamic}/[id]`, "ja", { id: "1" }),
      "proxy, static path": proxied(`/th/thx${count - 1}`),
      "proxy, dynamic path": proxied(`/th/thx${lastDynamic}/42`),
      "proxy, unknown path": proxied("/th/nothing/here"),
      "proxy, unprefixed unknown path": proxied("/nothing"),
      "getSeoMetadata, dynamic route": () =>
        getSeoMetadata({
          origin: "https://site.test",
          locale: "de",
          pathname: `/r${lastDynamic}/[id]`,
          params: { id: "42" },
          routes,
        }),
    },
  };
}

const tables = new Map(SIZES.map((size) => [size, fixture(size)]));
const tableOf = (size: number): ReturnType<typeof fixture> => {
  const table = tables.get(size === SIZES[0] ? SIZES[0] : SIZES[1]);
  if (table === undefined) throw new Error(`no table of ${size} routes`);
  return table;
};

describe("route resolution does not scan the route table", () => {
  it("rewrites a dynamic path to the internal route", () => {
    const { proxied, lastDynamic } = tableOf(SIZES[1]);
    expect(proxied(`/th/thx${lastDynamic}/42`)().headers.get("x-middleware-rewrite")).toBe(
      `https://site.test/th/r${lastDynamic}/42`,
    );
  });

  for (const name of Object.keys(tableOf(SIZES[0]).operations)) {
    it(`${name}: about the same time per call at 10x the routes`, { timeout: 120_000 }, () => {
      const calls = name.startsWith("getSeoMetadata") ? 500 : 2000;
      const growth = growthBelow(
        (size) => {
          const operation: unknown = Reflect.get(tableOf(size).operations, name);
          if (typeof operation !== "function") throw new TypeError(name);
          for (let index = 0; index < calls; index++) Reflect.apply(operation, undefined, []);
        },
        SIZES,
        LIMIT,
        { label: `routes ${name}` },
      );
      expect(growth.ratio).toBeLessThan(LIMIT);
    });
  }
});
