import { describe, expect, it } from "vitest";
import { defineLocalizedRoutes, type PathnameEntry, type PrefixMode } from "../../src/seo/index.js";
import { pick, seeded } from "../helpers/complexity.js";
import { defineLocalizedRoutes as defineBaselineRoutes } from "../helpers/routes-baseline.js";

/**
 * Differential test: the indexed route helpers against a linear-scan reference of the same rules
 * (`helpers/routes-baseline.ts`), over generated route tables and request paths. Every result,
 * and every thrown message, must be identical.
 */

const LOCALE_SETS: readonly (readonly string[])[] = [
  ["en", "de"],
  ["en", "de", "fr"],
  ["en-US", "de-DE"],
  ["en"],
];
const MODES: readonly PrefixMode[] = ["as-needed", "always", "never"];

/** Template segments: static words, every param form and normalization edge cases. */
const TEMPLATE_SEGMENTS = [
  "a",
  "b",
  "blog",
  "users",
  "de",
  "EN",
  "seite",
  "[id]",
  "[slug]",
  ":id",
  "[...rest]",
  "[[...opt]]",
  "[]",
  "[...]",
  ":",
  "[id] ",
  "constructor",
  "__proto__",
  "[__proto__]",
  "[constructor]",
  "",
  " ",
  "%2F",
  "ü",
  "%C3%BC",
  "%c3%bc",
  "%E0%A4",
  "a%2Fb",
];
/** Values for dynamic segments in generated request paths. */
const VALUES = [
  "x",
  "42",
  "hello world",
  "%2e%2e",
  "..",
  ".",
  "evil.com",
  "\t",
  "\\",
  "a b ",
  "",
  "ü",
  "%C3%BC",
  "[id]",
  ":id",
];
/** Request paths not built from a template: open redirects, controls, blanks, suffix-only. */
const RAW_PATHS = [
  "",
  "/",
  "//",
  "//evil.com",
  "///evil.com",
  "/\\evil.com",
  "  //evil.com/path ",
  "/\t/evil.com",
  "\n//evil.com",
  "\t\\\\evil.com",
  "?q=1",
  "#top",
  " #top",
  "/de",
  "/DE/",
  "/en//",
  "/a /",
  "/a//",
  "/a///",
  "/a  //",
  "\u0000/a",
  "/\u007Fa",
  "/:x",
  "/en/[x]",
  "/de/[[...x]]",
  "/foo/:id/bar",
  "/de//evil.com",
  "/%E0%A4/%ZZ",
  "/\uD800",
  '/a?q="><img src=x onerror=alert(1)>',
  '#"><svg onload=alert(1)>',
  "/a?x=\u0000y '`{}#ü",
  "/a?\uD800",
  "https://x.test/de/a?q=1#h",
  "HTTPS://x.test/DE/",
  "http://x.test",
  "http://x.test:8080/en//a/",
  "https://x.test/%64e/a",
  "https://[",
  "ht\ttps://evil.com/de/a",
  " https://evil.com/a",
  "\nhttp://evil.com/a",
  "https:/\tevil.com",
  "mailto:a@x.test",
  "TEL:+1",
  "javascript:alert(1)",
  "java\tscript:alert(1)",
  "data:text/html,x",
  "itms-apps://x",
];
const PREFIXES = ["/", "/", "/", "", "//", "\\", " /"];
const SUFFIXES = ["", "", "", "/", " /", "//", " "];

type Random = () => number;

/** A random route template of 0-4 segments with an occasionally odd prefix or suffix. */
function template(random: Random): string {
  const count = Math.floor(random() * 5);
  const segments = Array.from({ length: count }, () => pick(random, TEMPLATE_SEGMENTS));
  return `${pick(random, PREFIXES)}${segments.join("/")}${pick(random, SUFFIXES)}`;
}

/** A random route table; some routes share templates so first-match precedence is exercised. */
function table(random: Random, locales: readonly string[], size: number) {
  const pathnames: Record<string, PathnameEntry> = {};
  const used: string[] = ["/"];
  for (let route = 0; route < size; route++) {
    const key = template(random);
    used.push(key);
    if (random() < 0.3) {
      pathnames[key] = random() < 0.5 ? key : pick(random, used);
      continue;
    }
    const entry: Record<string, string> = {};
    for (const locale of locales) {
      if (random() < 0.25) continue;
      const localized = pick(random, [key, template(random), pick(random, used)]);
      entry[locale] = localized;
      used.push(localized);
    }
    pathnames[key] = entry;
  }
  return { pathnames, templates: used };
}

/** Fills a template's dynamic segments with random values (catch-alls get 0-2 segments). */
function fill(random: Random, pattern: string): string {
  return pattern
    .split("/")
    .flatMap((segment) => {
      if (segment.startsWith("[[...") || segment.startsWith("[...")) {
        return Array.from({ length: Math.floor(random() * 3) }, () => pick(random, VALUES));
      }
      if ((segment.startsWith("[") || segment.startsWith(":")) && random() < 0.8) {
        return [pick(random, VALUES)];
      }
      return [segment];
    })
    .join("/");
}

/** A random request path: a filled template, optionally locale-prefixed and suffixed, or a raw one. */
function requestPath(random: Random, locales: readonly string[], templates: string[]): string {
  if (random() < 0.15) return pick(random, RAW_PATHS);
  const base = random() < 0.3 ? pick(random, templates) : fill(random, pick(random, templates));
  const locale = pick(random, locales);
  const prefix = pick(random, [`/${locale}`, `/${locale}`, `/${locale.toUpperCase()}`, "", "", ""]);
  const suffix = pick(random, ["", "", "?q=1", "#h", "?a#b", '?q="<x>', "#'ü\t"]);
  const path = `${prefix}${base.startsWith("/") ? "" : "/"}${base}${suffix}`;
  return random() < 0.05
    ? `${pick(random, ["https://x.test", "http://x.test:3000"])}${path}`
    : path;
}

/** The value `run` returns, or the message it throws. */
function outcome(run: () => unknown): unknown {
  try {
    return { value: run() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

const PARAM_SETS: readonly (Record<string, string> | undefined)[] = [
  undefined,
  {},
  { id: "x", slug: "a/b", rest: "r/s", opt: "o" },
  { id: "..", rest: "a/./b" },
  { constructor: "c", ["__proto__"]: "p", opt: "" },
];

type Routes = ReturnType<typeof defineBaselineRoutes<string>>;

/** Every helper's outcome for `path`. */
function outcomes(routes: Routes, path: string, random: Random): unknown[] {
  const params = PARAM_SETS[Math.floor(random() * PARAM_SETS.length)];
  return [
    outcome(() => routes.match(path)),
    outcome(() => routes.withoutLocale(path)),
    outcome(() => routes.getAvailableLocales(path)),
    ...routes.locales.map((locale) => outcome(() => routes.withLocale.unsafe(path, locale))),
    ...routes.locales.map((locale) =>
      outcome(() => routes.withLocale.unsafe(path, locale, params)),
    ),
    ...routes.locales.map((locale) => outcome(() => routes.localizeHref(path, locale, params))),
  ];
}

/** Compares both implementations on `tables` generated tables of `size` routes. */
function compare(seed: number, tables: number, size: number, pathsPerTable: number): number {
  const random = seeded(seed);
  let compared = 0;
  for (let round = 0; round < tables; round++) {
    const locales = pick(random, LOCALE_SETS);
    const defaultLocale = pick(random, locales);
    const prefixMode = pick(random, MODES);
    const { pathnames, templates } = table(random, locales, size);
    const config = { locales, defaultLocale, prefixMode, pathnames };
    const current: Routes = defineLocalizedRoutes(config);
    const baseline = defineBaselineRoutes(config);
    for (let index = 0; index < pathsPerTable; index++) {
      const path = requestPath(random, locales, templates);
      const callSeed = random();
      const expected = outcomes(baseline, path, seeded(callSeed * 1e9));
      // The config and path are part of the compared value so a failure shows them.
      expect({
        config,
        path,
        outcomes: outcomes(current, path, seeded(callSeed * 1e9)),
      }).toStrictEqual({
        config,
        path,
        outcomes: expected,
      });
      compared += expected.length;
    }
  }
  return compared;
}

// ~1 s each alone; the default 5 s timeout was hit under parallel test:types runs on a loaded machine.
const TIMEOUT = 30_000;

describe("localized routes: indexed vs reference", () => {
  it("agree on small generated tables in every prefix mode", { timeout: TIMEOUT }, () => {
    expect(compare(1, 400, 8, 30)).toBeGreaterThan(50_000);
  });

  it("agree on tables larger than the old shared memo", { timeout: TIMEOUT }, () => {
    expect(compare(2, 3, 200, 60)).toBeGreaterThan(1000);
  });
});
