import { describe, expect, it } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { getNumberFormat } from "../../src/intl/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { createLocaleMiddleware, getRequestLocale } from "../../src/server/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { heapAfterGc, pick, randomYield, seeded } from "../helpers/complexity.js";

const SOAK_MS = Number(process.env["TYPEDINTL_SOAK_MS"] ?? 5000);
const LOCALES = ["en", "de", "fr", "th"] as const;
type Locale = (typeof LOCALES)[number];

const catalogFor = (locale: string) => ({
  greet: `[${locale}] {count, plural, one {# item} other {# items}} for {name}`,
  nav: { home: `[${locale}] Home` },
});

/** One mixed-workload operation: returns what it produced and what it should have produced. */
type Operation = (random: () => number) => Promise<{ actual: unknown; expected: unknown }>;

/** What `greet` must render. */
const expectGreeting = (locale: Locale, count: number, name: string): string => {
  const number = new Intl.NumberFormat(locale).format(count);
  const one = new Intl.PluralRules(locale).select(count) === "one";
  return `[${locale}] ${number} ${one ? "item" : "items"} for ${name}`;
};

function workload(): Operation[] {
  const i18n = defineI18n({
    config: { locales: [...LOCALES], defaultLocale: "en" },
    messages: catalogFor("en"),
    syntax: icuSyntax,
    load: async (locale) => {
      await Promise.resolve();
      return catalogFor(locale);
    },
  });
  const routes = defineLocalizedRoutes({
    locales: [...LOCALES],
    defaultLocale: "en",
    prefixMode: "as-needed",
    pathnames: {
      "/users/[id]": {
        en: "/users/[id]",
        de: "/benutzer/[id]",
        fr: "/utilisateurs/[id]",
        th: "/users/[id]",
      },
    },
  });
  const withLocale = createLocaleMiddleware({ locales: LOCALES, defaultLocale: "en" });
  return [
    async (random) => {
      const locale = pick(random, LOCALES);
      const count = Math.floor(random() * 3);
      const view = await i18n.preload(locale);
      await randomYield(random);
      return {
        actual: view.t("greet", { count, name: "Ada" }),
        expected: expectGreeting(locale, count, "Ada"),
      };
    },
    async (random) => {
      const locale = pick(random, LOCALES);
      const id = Math.floor(random() * 1e6);
      await randomYield(random);
      const localized = routes.withLocale("/users/[id]", locale, { id: String(id) });
      return { actual: routes.match(localized)?.params, expected: { id: String(id) } };
    },
    async (random) => {
      const locale = pick(random, LOCALES);
      const request = new Request("http://x/", { headers: { "accept-language": locale } });
      const response = await withLocale(request, async () => {
        await randomYield(random);
        return new Response(getRequestLocale() ?? "none");
      });
      return { actual: await response.text(), expected: locale };
    },
    async (random) => {
      const digits = Math.floor(random() * 5);
      const value = random() * 1000;
      await randomYield(random);
      return {
        actual: getNumberFormat("de", { maximumFractionDigits: digits }).format(value),
        expected: new Intl.NumberFormat("de", { maximumFractionDigits: digits }).format(value),
      };
    },
    async (random) => {
      const locale = pick(random, LOCALES);
      await i18n.intl.setLocale(locale).catch(() => undefined);
      await randomYield(random);
      // The shared instance may have moved on; it must always be on a configured locale.
      const active = i18n.intl.getLocale();
      return { actual: LOCALES.includes(active), expected: true };
    },
  ];
}

describe("soak", () => {
  it(
    `mixed workload for ${SOAK_MS} ms stays correct and bounded`,
    { timeout: SOAK_MS + 60_000 },
    async () => {
      const random = seeded(2024);
      const operations = workload();
      // Warm every cache before the baseline.
      await Promise.all(Array.from({ length: 500 }, () => pick(random, operations)(random)));
      const heapStart = heapAfterGc();
      const deadline = Date.now() + SOAK_MS;
      let done = 0;
      let mismatches = 0;
      let firstMismatch = "";
      while (Date.now() < deadline) {
        // oxlint-disable-next-line no-await-in-loop -- batches run back to back until the deadline
        const results = await Promise.all(
          Array.from({ length: 200 }, () => pick(random, operations)(random)),
        );
        for (const { actual, expected } of results) {
          try {
            expect(actual).toEqual(expected);
          } catch {
            mismatches++;
            firstMismatch ||= `${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`;
          }
        }
        done += results.length;
      }
      const heapGrowth = heapAfterGc() - heapStart;
      if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) {
        process.stdout.write(
          `[scale] soak: ${done} ops in ${SOAK_MS} ms, heap ${(heapGrowth / 1024 / 1024).toFixed(2)} MB\n`,
        );
      }
      expect({ mismatches, firstMismatch }).toEqual({ mismatches: 0, firstMismatch: "" });
      expect(done).toBeGreaterThan(1000);
      expect(heapGrowth).toBeLessThan(8 * 1024 * 1024);
    },
  );
});
