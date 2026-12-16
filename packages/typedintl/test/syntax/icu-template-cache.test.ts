import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { ICU_COMPILED_VERSION } from "../../src/syntax/icu/compiled.js";
import { ICUSyntaxError } from "../../src/syntax/icu/errors.js";
import { createICUSyntax } from "../../src/syntax/icu/index.js";
import { parseICU } from "../../src/syntax/icu/parser.js";
import { createICURuntimeSyntax } from "../../src/syntax/icu/runtime/index.js";

const parsed = vi.hoisted(() => ({ templates: [] as string[] }));

vi.mock(import("../../src/syntax/icu/parser.js"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    parseICU: (template: string) => {
      parsed.templates.push(template);
      return actual.parseICU(template);
    },
  };
});

const HOT = "Hi {name}";
const malformed: Readonly<Record<string, string>> = { bad: "{oops" };
const parses = (template: string): number =>
  parsed.templates.filter((seen) => seen === template).length;

describe("ICU template cache", () => {
  it("keeps most templates compiled when a cycle of them outgrows the cache", () => {
    parsed.templates.length = 0;
    const syntax = createICUSyntax();
    // 12k templates in a loop, past the 10k bound: clearing everything (or LRU) would re-parse
    // every one of them on every pass.
    const templates = Array.from({ length: 12_000 }, (_, i) => `{n} #${i}`);
    for (let pass = 0; pass < 3; pass++) {
      for (const template of templates) syntax.format(template, { n: 1 }, "en");
    }
    const reparsed = parsed.templates.length - templates.length;
    expect(reparsed).toBeLessThan(templates.length);
  });

  it("rarely evicts a hot template while 20k one-off templates pass through", () => {
    parsed.templates.length = 0;
    const syntax = createICUSyntax();
    for (let i = 0; i < 20_000; i++) {
      expect(syntax.format(HOT, { name: "Ada" }, "en")).toBe("Hi Ada");
      syntax.format(`{n} @${i}`, { n: i }, "en");
    }
    expect(parses(HOT)).toBeLessThan(10);
  });

  it("parses a malformed template once and reports every use", () => {
    parsed.templates.length = 0;
    const events: unknown[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: malformed },
      syntax: createICUSyntax(),
      onMissing: (event) => {
        events.push(event.reason);
      },
    });
    for (let i = 0; i < 3; i++) expect(intl.t("bad")).toBe("bad");
    expect(parses("{oops")).toBe(1);
    expect(events.filter((reason) => reason === "format-error")).toHaveLength(3);
  });

  it("does the same for the runtime adapter's parse fallback", () => {
    const parse = vi.fn<typeof parseICU>((template) => parseICU(template));
    const syntax = createICURuntimeSyntax({
      compiled: { version: ICU_COMPILED_VERSION, messages: {} },
      parse,
    });
    for (let i = 0; i < 5000; i++) {
      syntax.format(HOT, { name: "Ada" }, "en");
      syntax.format(`{n} #${i}`, { n: i }, "en");
    }
    expect(parse.mock.calls.filter(([template]) => template === HOT)).toHaveLength(1);
    parse.mockClear();
    for (let i = 0; i < 3; i++)
      expect(() => syntax.format("{oops", {}, "en")).toThrow(ICUSyntaxError);
    expect(parse).toHaveBeenCalledTimes(1);
  });
});

/**
 * Formatter cache writes while `run` formats: how many, and the largest size of the cache (the
 * `Map` keyed `<Format name><locale>\0<options>`) right after one.
 */
function formatterCacheWrites(run: () => void): {
  readonly writes: number;
  readonly peak: number;
} {
  const original: unknown = Reflect.get(Map.prototype, "set");
  if (typeof original !== "function") throw new TypeError("Map.prototype.set");
  let writes = 0;
  let peak = 0;
  const spy = vi.spyOn(Map.prototype, "set").mockImplementation(function (
    this: Map<unknown, unknown>,
    key: unknown,
    value: unknown,
  ) {
    Reflect.apply(original, this, [key, value]);
    if (typeof key === "string" && /^(?:NumberFormat|PluralRules)[^\0]*\0/u.test(key)) {
      writes++;
      peak = Math.max(peak, this.size);
    }
    return this;
  });
  try {
    run();
  } finally {
    spy.mockRestore();
  }
  return { writes, peak };
}

describe("ICU formatter cache", () => {
  /** 16 messages with distinct number options (`::.0` to `::.0000000000000000`). */
  const catalog = Object.fromEntries(
    Array.from({ length: 16 }, (_, index) => [
      `n${index}`,
      `{n, number, ::.${"0".repeat(index + 1)}}`,
    ]),
  );
  const formatAll = (cacheSize: number | undefined): void => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: catalog },
      syntax: createICUSyntax(cacheSize === undefined ? undefined : { cacheSize }),
    });
    for (let round = 0; round < 2; round++) {
      for (const key of Object.keys(catalog)) {
        expect(intl.t(key, { n: 1 })).toMatch(/^1\.0+$/u);
      }
    }
  };

  const writesWith = (cacheSize: number | undefined): { writes: number; peak: number } =>
    formatterCacheWrites(() => {
      formatAll(cacheSize);
    });

  it("never holds more formatters than cacheSize", () => {
    const { writes, peak } = writesWith(3);
    expect(writes).toBeGreaterThanOrEqual(16);
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(3);
  });

  it("keeps every formatter under the default bound, and none with cacheSize 0", () => {
    expect(writesWith(undefined).peak).toBe(16);
    expect(writesWith(0).writes).toBe(0);
    expect(writesWith(Number.NaN).writes).toBe(0);
  });
});
