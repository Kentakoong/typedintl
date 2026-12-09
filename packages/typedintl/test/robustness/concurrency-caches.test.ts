import { describe, expect, it } from "vitest";
import { getDateTimeFormat, getNumberFormat } from "../../src/intl/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { packCompiled } from "../../src/syntax/icu/build/index.js";
import * as full from "../../src/syntax/icu/index.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import { ICU_COMPILED_VERSION, registerCompiled } from "../../src/syntax/icu/runtime/index.js";
import { pick, randomYield, seeded } from "../helpers/complexity.js";
import { validTemplate } from "../helpers/icu-templates.js";

describe("shared caches used from many async contexts", () => {
  it("route memos return the serial answers under interleaved, memo-evicting traffic", async () => {
    const routes = defineLocalizedRoutes({
      locales: ["en", "de", "fr"],
      defaultLocale: "en",
      prefixMode: "as-needed",
      pathnames: {
        "/": "/",
        "/about": { en: "/about", de: "/ueber-uns", fr: "/a-propos" },
        "/users/[id]": { en: "/users/[id]", de: "/benutzer/[id]", fr: "/utilisateurs/[id]" },
        "/docs/[...slug]": { en: "/docs/[...slug]", de: "/doku/[...slug]", fr: "/docs/[...slug]" },
      },
    });
    const random = seeded(8);
    // More unique paths than the memo keeps (256), so it is cleared mid-traffic.
    const inputs = Array.from({ length: 1500 }, (_, index) => {
      const shape = index % 4;
      if (shape === 0) return `/de/benutzer/${index}`;
      if (shape === 1) return `/fr/docs/${index}/page`;
      if (shape === 2) return `/users/${index}?tab=${index}`;
      return "/de/ueber-uns";
    });
    const locales = ["en", "de", "fr"] as const;
    const expected = inputs.map((path, index) => ({
      match: routes.match(path),
      localized: routes.withLocale.unsafe(path, locales[index % 3] ?? "en"),
      canonical: routes.withoutLocale(path),
    }));
    const actual = await Promise.all(
      inputs.map(async (path, index) => {
        await randomYield(random);
        const match = routes.match(path);
        await randomYield(random);
        return {
          match,
          localized: routes.withLocale.unsafe(path, locales[index % 3] ?? "en"),
          canonical: routes.withoutLocale(path),
        };
      }),
    );
    expect(actual).toEqual(expected);
  });

  it("Intl formatter caches hand out correct formatters across interleaved locales and options", async () => {
    const random = seeded(9);
    const locales = ["en", "de", "fr", "th", "ja", "ar", "hi", "ru"];
    const jobs = Array.from({ length: 1200 }, (_, index) => ({
      locale: pick(random, locales),
      // More distinct option sets than fit, so the bounded cache evicts while in use.
      options: { minimumFractionDigits: index % 7, maximumFractionDigits: 7 + (index % 5) },
      value: index * 1.234_567,
    }));
    const results = await Promise.all(
      jobs.map(async ({ locale, options, value }) => {
        await randomYield(random);
        const number = getNumberFormat(locale, options).format(value);
        await randomYield(random);
        const date = getDateTimeFormat(locale, { timeZone: "UTC", dateStyle: "medium" }).format(0);
        return { number, date };
      }),
    );
    // Fresh (uncached) formatters, one per distinct locale and options, as the reference.
    const reference = new Map<string, { number: Intl.NumberFormat; date: string }>();
    results.forEach((result, index) => {
      const job = jobs[index];
      if (job === undefined) return;
      const key = `${job.locale}|${job.options.minimumFractionDigits}|${job.options.maximumFractionDigits}`;
      let fresh = reference.get(key);
      if (fresh === undefined) {
        fresh = {
          number: new Intl.NumberFormat(job.locale, job.options),
          date: new Intl.DateTimeFormat(job.locale, {
            timeZone: "UTC",
            dateStyle: "medium",
          }).format(0),
        };
        reference.set(key, fresh);
      }
      expect(result.number).toBe(fresh.number.format(job.value));
      expect(result.date).toBe(fresh.date);
    });
  });
});

/** The packed registration array for `templates` (without `ref`s the source is plain JSON). */
const packedOf = (templates: readonly string[]): unknown[] => {
  const value: unknown = JSON.parse(packCompiled(templates).source);
  return Array.isArray(value) ? value : [];
};

/** The verbose IR registration object for `templates`. */
const irOf = (templates: readonly string[]) =>
  Object.fromEntries(templates.map((template) => [template, full.parseICU(template).ir]));

describe("ICU registry under concurrent registration", () => {
  it("overlapping registerCompiled calls (IR and packed) never change what formatting returns", async () => {
    const random = seeded(808);
    const templates = [
      ...new Set(Array.from({ length: 120 }, (_, index) => `reg${index} ${validTemplate(random)}`)),
    ];
    const params = {
      name: "Bo",
      count: 2,
      gender: "male",
      b: (chunks: unknown) => `*${String(chunks)}*`,
    };
    const expected = new Map(
      templates.map((template) => [template, full.icuSyntax.format(template, params, "en")]),
    );
    const half = Math.floor(templates.length / 2);
    registerCompiled(irOf(templates.slice(0, half)), ICU_COMPILED_VERSION);
    const late = templates.slice(half);

    const tasks = Array.from({ length: 300 }, async (_, index) => {
      await randomYield(random);
      const subset = templates.filter(() => random() < 0.1);
      if (index % 7 === 0) registerCompiled(packedOf(subset), 2);
      else if (index % 7 === 1) registerCompiled(irOf(subset), ICU_COMPILED_VERSION);
      else if (index % 7 === 2) registerCompiled(packedOf(late), 2);
      await randomYield(random);
      const template = pick(random, templates.slice(0, half));
      return { template, out: precompiled.icuSyntax.format(template, params, "en") };
    });
    for (const { template, out } of await Promise.all(tasks)) {
      expect(out, `template: ${template}`).toEqual(expected.get(template));
    }
    for (const template of templates) {
      expect(precompiled.icuSyntax.format(template, params, "en")).toEqual(expected.get(template));
    }
  }, 30_000);
});
