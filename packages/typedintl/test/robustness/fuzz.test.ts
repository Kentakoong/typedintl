import { describe, expect, it, vi } from "vitest";
import { createIntl, simpleSyntax, type SyntaxAdapter } from "../../src/core/index.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";
import { packCompiled } from "../../src/syntax/icu/build/index.js";
import * as full from "../../src/syntax/icu/index.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import { hasCompiled, registerCompiled } from "../../src/syntax/icu/runtime/index.js";
import { growthBelow, midpoint, pick, seeded } from "../helpers/complexity.js";
import { validTemplate } from "../helpers/icu-templates.js";

/** Fragments that stress every parser: braces, tags, ICU keywords, quotes and prototype names. */
const FRAGMENTS = [
  "{",
  "}",
  "{{",
  "}}",
  "<",
  ">",
  "</",
  "/>",
  "<b>",
  "</b>",
  "<i>",
  "#",
  ",",
  "'",
  "''",
  "plural",
  "select",
  "selectordinal",
  "one",
  "other",
  "=0",
  "offset:1",
  "number",
  "date",
  "name",
  "count",
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  " ",
  "\\",
  "text",
  "😀",
  "\u0000",
  "$t(",
  ")",
  "_one",
  "{name}",
  "{count, plural, one {#} other {# x}}",
];

function garbageTemplate(random: () => number): string {
  const length = Math.floor(random() * 30);
  let out = "";
  for (let index = 0; index < length; index++) out += pick(random, FRAGMENTS);
  return out;
}

/** Params with prototype-named keys, parsed from JSON so `__proto__` is an own property. */
function hostileParams(): Record<string, unknown> {
  const parsed: unknown = JSON.parse(
    '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"prototype":"p","toString":"ts"}',
  );
  if (typeof parsed !== "object" || parsed === null) throw new TypeError("bad JSON");
  return {
    ...parsed,
    name: "Ada",
    count: 3,
    gender: "female",
    b: (chunks: unknown) => `[${String(chunks)}]`,
    i: (chunks: unknown) => `_${String(chunks)}_`,
  };
}

const prototypeNames = (): string[] => Object.getOwnPropertyNames(Object.prototype).toSorted();

function expectPrototypesUntouched(before: readonly string[]): void {
  expect(prototypeNames()).toEqual(before);
  expect(Reflect.get({}, "polluted")).toBeUndefined();
  expect(Reflect.get(Object.prototype, "polluted")).toBeUndefined();
}

/** Formats every garbage template through `t()` (so the adapter's throws are contained). */
/** Formats every garbage template through `t()`; returns how many calls returned a value. */
function fuzzThroughT(syntax: SyntaxAdapter, seed: number, count: number): number {
  const random = seeded(seed);
  const templates = Array.from({ length: count }, () => garbageTemplate(random));
  const catalog = Object.fromEntries(templates.map((template, index) => [`m${index}`, template]));
  const missing: unknown[] = [];
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: catalog, de: catalog },
    syntax,
    onMissing: (event) => {
      missing.push(event);
    },
  });
  const params = hostileParams();
  let returned = 0;
  // The development param check runs on every garbage template too (its scanners are fuzzed);
  // its warnings are expected and kept off the output.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  for (let index = 0; index < templates.length; index++) {
    const key = `m${index}`;
    const out: unknown = Reflect.apply(intl.t, undefined, [key, params]);
    expect(["string", "object"]).toContain(typeof out);
    expect(Reflect.apply(intl.t, undefined, [key])).toBeDefined();
    returned++;
  }
  warn.mockRestore();
  return returned;
}

describe("seeded parser fuzzing", () => {
  it("simpleSyntax: t() always returns and never touches prototypes", () => {
    const before = prototypeNames();
    expect(fuzzThroughT(simpleSyntax, 101, 1500)).toBe(1500);
    expectPrototypesUntouched(before);
  });

  it("i18nextSyntax: t() always returns and never touches prototypes", () => {
    const before = prototypeNames();
    expect(fuzzThroughT(i18nextSyntax, 202, 1500)).toBe(1500);
    expectPrototypesUntouched(before);
  });

  it("icuSyntax: t() always returns and never touches prototypes", () => {
    const before = prototypeNames();
    expect(fuzzThroughT(full.icuSyntax, 303, 1500)).toBe(1500);
    expectPrototypesUntouched(before);
  });

  it("parseICU either parses or throws ICUSyntaxError, never anything else", () => {
    const random = seeded(404);
    const unexpected: string[] = [];
    for (let index = 0; index < 2000; index++) {
      const template = garbageTemplate(random);
      try {
        full.parseICU(template);
      } catch (error) {
        if (!(error instanceof full.ICUSyntaxError))
          unexpected.push(`${JSON.stringify(template)}: ${String(error)}`);
      }
    }
    expect(unexpected).toEqual([]);
  });

  it("malformed packed registrations make t() report, never throw", () => {
    const random = seeded(505);
    const before = prototypeNames();
    const junk = [
      0,
      -1,
      1e9,
      "x",
      null,
      [],
      [[]],
      [0, [0]],
      [9, 9, 9],
      { a: 1 },
      [-5, "__proto__"],
    ];
    const templates = Array.from({ length: 300 }, (_, index) => `fuzz-packed-${index} {name}`);
    const packed: unknown[] = [];
    for (const template of templates) packed.push(template, pick(random, junk));
    registerCompiled(packed, 2);
    const catalog = Object.fromEntries(templates.map((template, index) => [`k${index}`, template]));
    const events: unknown[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: catalog },
      syntax: precompiled.icuSyntax,
      onMissing: (event) => {
        events.push(event);
      },
    });
    for (let index = 0; index < templates.length; index++) {
      expect(hasCompiled(templates[index] ?? "")).toBe(true);
      const out: unknown = Reflect.apply(intl.t, undefined, [`k${index}`, hostileParams()]);
      expect(["string", "object"]).toContain(typeof out);
    }
    expect(events.length).toBeGreaterThan(0);
    expectPrototypesUntouched(before);
  });
});

describe("packCompiled round-trip", () => {
  it("formats random templates exactly like the parser after pack -> register -> decode", () => {
    const random = seeded(606);
    const templates = [
      ...new Set(Array.from({ length: 400 }, (_, index) => `rt${index} ${validTemplate(random)}`)),
    ];
    const { source, version, count } = packCompiled(templates);
    expect(count).toBe(templates.length);
    // Without `ref`s the packed source is plain JSON.
    const packed: unknown = JSON.parse(source);
    if (!Array.isArray(packed)) throw new TypeError("packed source is not an array");
    registerCompiled(packed, version);
    const params = { name: "Ada", gender: "female", b: (chunks: unknown) => ["<", chunks, ">"] };
    for (const template of templates) {
      expect(hasCompiled(template)).toBe(true);
      for (const [locale, value] of [
        ["en", 0],
        ["de", 1],
        ["ar", 3],
        ["en", 22],
      ] as const) {
        const args = { ...params, count: value };
        expect(
          precompiled.icuSyntax.format(template, args, locale),
          `template: ${template}`,
        ).toEqual(full.icuSyntax.format(template, args, locale));
      }
    }
  });

  it("packs to the same source whatever the input order and duplicates", () => {
    const random = seeded(707);
    const templates = Array.from(
      { length: 50 },
      (_, index) => `ord${index} ${validTemplate(random)}`,
    );
    const once = packCompiled(templates).source;
    expect(packCompiled([...templates, ...templates]).source).toBe(once);
  });
});

describe("complexity regressions (fast)", () => {
  it("simpleSyntax stays linear on unclosed and mismatched tags", () => {
    // Unclosed tags used to be folded into their parent one level at a time: O(n^2) copies.
    const threshold = midpoint(4, 16);
    const growth = growthBelow(
      (size) => {
        simpleSyntax.format(`${"<b>".repeat(size)}x`, {}, "en");
        simpleSyntax.format(`${"<b>".repeat(size)}x${"</i>".repeat(size)}`, {}, "en");
      },
      [2500, 10_000],
      threshold,
    );
    expect(growth.ratio).toBeLessThan(threshold);
  });
});
