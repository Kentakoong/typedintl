import { describe, expect, it } from "vitest";
import { createIntl, defineI18n } from "../../src/core/index.js";
import { getNumberFormat } from "../../src/intl/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { detectLocale } from "../../src/server/index.js";
import { packCompiled } from "../../src/syntax/icu/build/index.js";
import { createICUSyntax, parseICU } from "../../src/syntax/icu/index.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import {
  createICURuntimeSyntax,
  ICU_COMPILED_VERSION,
  registerCompiled,
} from "../../src/syntax/icu/runtime/index.js";
import { heapAfterGc } from "../helpers/complexity.js";

const TIMEOUT = 120_000;
const MB = 1024 * 1024;
const ITERATIONS = 100_000;

/**
 * Heap growth (bytes) across the last 80% of `iterations` calls of `step(i)`, after the first 20%
 * warmed every bounded cache up to its limit. A bounded structure stays flat; one that keeps an
 * entry per unique input grows by roughly `0.8 * iterations * entrySize`.
 */
function steadyGrowth(step: (index: number) => void, iterations = ITERATIONS): number {
  const warm = Math.floor(iterations / 5);
  for (let index = 0; index < warm; index++) step(index);
  const before = heapAfterGc();
  for (let index = warm; index < iterations; index++) step(index);
  return heapAfterGc() - before;
}

/** {@link steadyGrowth}, re-measured when over `limit` (heap readings are noisy, real leaks are not). */
function growthUnder(label: string, limit: number, make: () => (index: number) => void): number {
  let best = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 3 && best >= limit; attempt++) {
    best = Math.min(best, steadyGrowth(make()));
  }
  if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) {
    process.stdout.write(
      `[scale] heap ${label}: ${(best / MB).toFixed(2)} MB (limit ${limit / MB} MB)\n`,
    );
  }
  return best;
}

describe("heap stays bounded over 100k iterations", () => {
  it("locale switching with lookups", { timeout: TIMEOUT }, () => {
    const growth = growthUnder("locale switching", 2 * MB, () => {
      const intl = createIntl({
        defaultLocale: "en",
        locales: {
          en: { hi: "Hi {name}" },
          de: { hi: "Hallo {name}" },
          fr: { hi: "Salut {name}" },
        },
      });
      const unsubscribe = intl.subscribe(() => undefined);
      const locales = ["en", "de", "fr"] as const;
      return (index) => {
        void intl.setLocale(locales[index % 3] ?? "en");
        intl.t("hi", { name: `n${index}` });
        // Unknown locales probe the bounded fallback-chain memo.
        intl.has("hi", `zz-${index}`);
        if (index === ITERATIONS - 1) unsubscribe();
      };
    });
    expect(growth).toBeLessThan(2 * MB);
  });

  it("route lookups with unique paths (bounded memos)", { timeout: TIMEOUT }, () => {
    const growth = growthUnder("unique route lookups", 2 * MB, () => {
      const routes = defineLocalizedRoutes({
        locales: ["en", "de"],
        defaultLocale: "en",
        prefixMode: "as-needed",
        pathnames: {
          "/users/[id]": { en: "/users/[id]", de: "/benutzer/[id]" },
          "/about": "/about",
        },
      });
      return (index) => {
        routes.match(`/de/benutzer/${index}`);
        routes.withLocale.unsafe(`/users/${index}?q=${index}`, "de");
        routes.withoutLocale(`/de/x/${index}`);
      };
    });
    expect(growth).toBeLessThan(2 * MB);
  });

  it(
    "detectLocale with unique Accept-Language headers (bounded caches)",
    { timeout: TIMEOUT },
    () => {
      const locales = ["en", "de", "fr"];
      const growth = growthUnder("unique Accept-Language", 2 * MB, () => (index) => {
        const request = new Request("http://x/", {
          headers: { "accept-language": `de-x-${index.toString(36)};q=0.8,fr;q=0.${index % 9}` },
        });
        detectLocale(request, { locales, defaultLocale: "en" });
      });
      expect(growth).toBeLessThan(2 * MB);
    },
  );

  it("Intl formatters with unique option objects (bounded pool)", { timeout: TIMEOUT }, () => {
    const growth = growthUnder("unique formatter options", 3 * MB, () => (index) => {
      getNumberFormat("en", {
        maximumFractionDigits: index % 21,
        minimumIntegerDigits: 1 + (index % 21),
      });
    });
    expect(growth).toBeLessThan(3 * MB);
  });

  it(
    "unique templates through the runtime ICU parsers (bounded template caches)",
    { timeout: TIMEOUT },
    () => {
      const growth = growthUnder("unique ICU templates (parser caches)", 12 * MB, () => {
        const parsing = createICUSyntax();
        const runtime = createICURuntimeSyntax({
          compiled: { version: ICU_COMPILED_VERSION, messages: {} },
          parse: parseICU,
        });
        return (index) => {
          parsing.format(`u${index} {n, plural, one {# a} other {# b}}`, { n: index }, "en");
          runtime.format(`r${index} {name}`, { name: "x" }, "en");
        };
      });
      expect(growth).toBeLessThan(12 * MB);
    },
  );

  it(
    "unregistered templates through the precompiled adapter retain nothing",
    { timeout: TIMEOUT },
    () => {
      const growth = growthUnder("unregistered precompiled lookups", 2 * MB, () => {
        const intl = createIntl({
          defaultLocale: "en",
          locales: { en: { m: "placeholder" } },
          syntax: precompiled.icuSyntax,
          onMissing: () => undefined,
        });
        return (index) => {
          try {
            precompiled.icuSyntax.format(`never registered ${index} {x}`, { x: 1 }, "en");
          } catch {
            // ICUNotCompiledError: expected.
          }
          intl.t("m");
        };
      });
      expect(growth).toBeLessThan(2 * MB);
    },
  );

  it(
    "the precompiled registry keeps every registered template (unbounded by design)",
    { timeout: TIMEOUT },
    () => {
      // Registered templates are module code (one entry per catalog string), so the registry has no
      // eviction: a lookup miss would throw ICUNotCompiledError. This pins the per-entry cost so an
      // accidental blow-up (for example, retaining packed and decoded copies) is caught.
      const ir = parseICU("Hello {name}").ir;
      const before = heapAfterGc();
      for (let index = 0; index < ITERATIONS; index++) {
        const template = `registry-growth ${index} {name}`;
        registerCompiled({ [template]: ir }, ICU_COMPILED_VERSION);
        if (index % 10 === 0) {
          // Re-registered packed: decoded on the lookup below, the packed copy must be dropped.
          const packed: unknown = JSON.parse(packCompiled([template]).source);
          if (Array.isArray(packed)) registerCompiled(packed, 2);
        }
        precompiled.icuSyntax.format(template, { name: "x" }, "en");
      }
      const perEntry = (heapAfterGc() - before) / ITERATIONS;
      if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) {
        process.stdout.write(
          `[scale] registry bytes per registered template: ${perEntry.toFixed(0)}\n`,
        );
      }
      expect(perEntry).toBeLessThan(1024);
    },
  );

  it("repeated createIntl / defineI18n / subscribe / dispose cycles", { timeout: TIMEOUT }, () => {
    const catalog = { hi: "Hi {name}", nav: { home: "Home" } };
    const growth = growthUnder("createIntl/defineI18n cycles", 2 * MB, () => (index) => {
      const intl = createIntl({ defaultLocale: "en", locales: { en: catalog, de: catalog } });
      const unsubscribe = intl.subscribe(() => undefined);
      intl.t("hi", { name: "x" });
      unsubscribe();
      if (index % 10 === 0) {
        const i18n = defineI18n({
          config: { locales: ["en", "de"] },
          messages: catalog,
          load: { de: catalog },
        });
        i18n.forLocale("de").t("nav.home");
      }
    });
    expect(growth).toBeLessThan(2 * MB);
  });
});
