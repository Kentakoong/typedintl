import { DEFAULT_CACHE_SIZE } from "@typedintl/shared";
import { describe, expect, it, vi } from "vitest";
import {
  createBoundedCache,
  createIntlFormatters,
  getCollator,
  getDateTimeFormat,
  getDisplayNames,
  getListFormat,
  getNumberFormat,
  getRelativeTimeFormat,
  getSegmenter,
} from "../../src/intl/index.js";

describe("createBoundedCache", () => {
  it("refreshes stored undefined values without invoking the factory", () => {
    const cache = createBoundedCache<number | undefined>(2);
    cache.set("a", undefined);
    cache.set("b", 1);
    expect(cache.get("a", () => 42)).toBeUndefined();
    cache.set("c", 2);
    expect(cache.has("a")).toBe(true);
    expect(cache.has("b")).toBe(false);
  });

  it("evicts least-recently-used entries at configured capacity", () => {
    const cache = createBoundedCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.size).toBe(2);

    // Touch "a" so "b" becomes LRU
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);

    expect(cache.size).toBe(2);
    expect(cache.has("a")).toBe(true);
    expect(cache.has("b")).toBe(false);
    expect(cache.has("c")).toBe(true);
  });

  it("supports get with lazy factory and clear", () => {
    const cache = createBoundedCache<object>(3);
    let calls = 0;
    const first = cache.get("k", () => {
      calls++;
      return { ok: true };
    });
    const second = cache.get("k", () => {
      calls++;
      return { ok: false };
    });
    expect(first).toBe(second);
    expect(calls).toBe(1);

    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get("k")).toBeUndefined();
  });

  it("handles non-positive capacity without storing entries", () => {
    const cache = createBoundedCache<number>(0);
    expect(cache.get("x", () => 42)).toBe(42);
    expect(cache.size).toBe(0);
    expect(cache.get("x")).toBeUndefined();
  });
});

/** Hour options whose `timeZone` is an object Intl reads through `toString`. */
function hourIn(zone: string): Intl.DateTimeFormatOptions {
  const options: Intl.DateTimeFormatOptions = { hour: "numeric" };
  Reflect.set(options, "timeZone", { toString: () => zone });
  return options;
}

describe("cached Intl.* getters", () => {
  it("isolates inherited and non-enumerable options from plain objects in both orders", () => {
    class Percent {
      get style(): "percent" {
        return "percent";
      }
    }
    for (const options of [
      new Percent(),
      Object.defineProperty({}, "style", { value: "percent" }),
    ]) {
      for (const pair of [
        [{}, options],
        [options, {}],
      ]) {
        const cache = createBoundedCache<object>(2);
        for (const opts of pair) {
          expect(getNumberFormat("en", opts, cache).format(0.25)).toBe(
            new Intl.NumberFormat("en", opts).format(0.25),
          );
        }
      }
    }
  });

  it("does not share a formatter between options whose object values JSON writes alike", () => {
    const cache = createBoundedCache<object>(8);
    const at = new Date(Date.UTC(2020, 0, 1));
    expect(getDateTimeFormat("en", hourIn("UTC"), cache).format(at)).toBe("12 AM");
    expect(getDateTimeFormat("en", hourIn("Asia/Bangkok"), cache).format(at)).toBe("7 AM");
  });

  it("honours eviction and refreshes recency on identity hits", () => {
    const cache = createBoundedCache<object>(2);
    const percent = { style: "percent" } as const;
    const first = getNumberFormat("en", percent, cache);
    const second = getNumberFormat("de", percent, cache);
    expect(getNumberFormat("en", percent, cache)).toBe(first);
    getNumberFormat("fr", percent, cache);
    expect(getNumberFormat("en", percent, cache)).toBe(first);
    expect(getNumberFormat("de", percent, cache)).not.toBe(second);
  });

  it("reuses instances across equivalent option key orderings", () => {
    const cache = createBoundedCache<object>(16);
    const nf1 = getNumberFormat("en-US", { style: "currency", currency: "USD" }, cache);
    const nf2 = getNumberFormat(
      "en-US",
      { currency: "USD", style: "currency", minimumFractionDigits: undefined },
      cache,
    );
    expect(nf1).toBe(nf2);
    expect(cache.size).toBe(1);

    expect(getDateTimeFormat("en-US", { dateStyle: "short" }, cache)).toBe(
      getDateTimeFormat("en-US", { dateStyle: "short" }, cache),
    );
    expect(getRelativeTimeFormat("en-US", { numeric: "auto" }, cache)).toBe(
      getRelativeTimeFormat("en-US", { numeric: "auto" }, cache),
    );
    expect(getListFormat("en-US", { type: "conjunction" }, cache)).toBe(
      getListFormat("en-US", { type: "conjunction" }, cache),
    );
    expect(getDisplayNames("en-US", { type: "region" }, cache)).toBe(
      getDisplayNames("en-US", { type: "region" }, cache),
    );
    expect(getCollator("en-US", { numeric: true }, cache)).toBe(
      getCollator("en-US", { numeric: true }, cache),
    );
    expect(getSegmenter("th-TH", { granularity: "grapheme" }, cache)).toBe(
      getSegmenter("th-TH", { granularity: "grapheme" }, cache),
    );
  });

  it("bounds the identity tier for long-lived options objects under distinct locales", () => {
    const cache = createBoundedCache<object>(64);
    const hoisted: Intl.NumberFormatOptions = { maximumFractionDigits: 2 };
    const first = getNumberFormat("en-x-p0", hoisted, cache);
    // A few hundred locales past the default cache size exercise eviction
    // without spending seconds constructing Intl.NumberFormat instances.
    for (let i = 0; i < DEFAULT_CACHE_SIZE + 300; i++) {
      const locale = `en-x-p${i.toString(36)}`;
      getNumberFormat(locale, undefined, cache);
      getNumberFormat(locale, hoisted, cache);
      getNumberFormat(locale, hoisted, cache);
    }
    // The options memo retains only the last key. Even the first locale must be recreated.
    expect(getNumberFormat("en-x-p0", hoisted, cache)).not.toBe(first);
    expect(cache.size).toBeLessThanOrEqual(64);
    // Identity hits still return the cached instance after eviction churn.
    const last = getNumberFormat("en-x-ptail", hoisted, cache);
    expect(getNumberFormat("en-x-ptail", hoisted, cache)).toBe(last);
  });

  it("bounds formatter instance cache size per createIntlFormatters", () => {
    const fmt = createIntlFormatters({ locale: "en-US", cacheSize: 2 });
    fmt.number(1, { maximumFractionDigits: 1 });
    fmt.number(2, { maximumFractionDigits: 2 });
    fmt.number(3, { maximumFractionDigits: 3 });
    expect(fmt.cache.size).toBe(2);
  });
});

describe("a locale tag Intl cannot read", () => {
  it("reads as English in every getter, and an options error still throws", () => {
    const cache = createBoundedCache<object>();
    expect(getDisplayNames("en_US", { type: "region" }, cache).of("TH")).toBe("Thailand");
    // A list keeps the tags Intl reads.
    expect(getDisplayNames(["not a tag", "de"], { type: "region" }, cache).of("DE")).toBe(
      "Deutschland",
    );
    expect(getNumberFormat(["fr", "en_US"], undefined, cache).resolvedOptions().locale).toBe("fr");
    expect(getNumberFormat(["en_US", "x y"], undefined, cache).resolvedOptions().locale).toBe("en");
    expect(getDisplayNames(["th", "en"], { type: "region" }, cache).of("TH")).toBe("ไทย");
    expect(getCollator("!!", undefined, cache).compare("a", "b")).toBe(-1);
    expect(getNumberFormat("en_US", undefined, cache).format(1234.5)).toBe("1,234.5");
    expect(getDateTimeFormat("x y", { timeZone: "UTC" }, cache).resolvedOptions().locale).toBe(
      "en",
    );
    expect(getListFormat("@", undefined, cache).format(["a", "b"])).toBe("a and b");
    expect(getRelativeTimeFormat("@", undefined, cache).format(1, "day")).toBe("in 1 day");
    expect(getSegmenter("@", undefined, cache).resolvedOptions().locale).toBe("en");
    // The fallback is cached under the tag it stands for.
    expect(getCollator("!!", undefined, cache)).toBe(getCollator("!!", undefined, cache));
    expect(() => getNumberFormat("en", { style: "currency" }, cache)).toThrow(TypeError);
    const bad: unknown = { type: "nope" };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a bad option on purpose
    expect(() => getDisplayNames("en", bad as Intl.DisplayNamesOptions, cache)).toThrow(RangeError);
  });

  it("warns once per tag outside production, and not in production", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const cache = createBoundedCache<object>();
      getNumberFormat("de_AT", undefined, cache);
      getCollator("de_AT", undefined, cache);
      getListFormat(["de_AT", "fr"], undefined, cache);
      expect(warn.mock.calls).toEqual([
        [
          '[typedintl] "de_AT" is no locale tag Intl reads (write "de-AT"): it is left out, and English stands in when no tag is left.',
        ],
      ]);
      vi.stubEnv("NODE_ENV", "production");
      getNumberFormat("pt_BR", undefined, cache);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
      warn.mockRestore();
    }
  });
});

describe("createIntlFormatters", () => {
  it("prevents th-TH Buddhist Era surprises by defaulting calendar to gregory & numberingSystem to latn", () => {
    const thDefault = createIntlFormatters({ locale: "th-TH" });
    expect(thDefault.plainDate("2025-01-15")).toContain("2025");
    expect(thDefault.plainDate("2025-01-15")).not.toContain("2568");

    // Even when locale string includes -u-ca-buddhist, explicit options object overrides unless opted in
    const thTag = createIntlFormatters({ locale: "th-TH-u-ca-buddhist" });
    expect(thTag.plainDate("2025-01-15")).toContain("2025");

    const thBuddhist = createIntlFormatters({ locale: "th-TH", calendar: "buddhist" });
    expect(thBuddhist.plainDate("2025-01-15")).toContain("2568");

    const thThaiDigits = createIntlFormatters({ locale: "th-TH", numberingSystem: "thai" });
    expect(thThaiDigits.number(1234)).toBe("๑,๒๓๔");
    expect(thDefault.number(1234)).toBe("1,234");
  });

  it("separates strict plainDate (zero TZ shift) from zoned datetime", () => {
    const ny = createIntlFormatters({
      locale: "en-US",
      timeZone: "America/New_York",
      now: () => new Date("2025-01-15T12:00:00Z"),
    });
    const tokyo = createIntlFormatters({
      locale: "en-US",
      timeZone: "Asia/Tokyo",
    });

    // 2025-01-15T01:00:00Z is Jan 14 in NY (UTC-5) and Jan 15 in Tokyo (UTC+9)
    const instant = new Date("2025-01-15T01:00:00Z");
    expect(ny.datetime(instant)).toContain("Jan 14, 2025");
    expect(tokyo.datetime(instant)).toContain("Jan 15, 2025");

    // plainDate never shifts across timezones
    expect(ny.plainDate("2025-01-15")).toBe("Jan 15, 2025");
    expect(tokyo.plainDate("2025-01-15")).toBe("Jan 15, 2025");
    expect(ny.plainDate("2025-01-15", { year: "numeric", month: "2-digit", day: "2-digit" })).toBe(
      "01/15/2025",
    );

    // datetime uses now snapshot when date is omitted and supports hour12
    expect(ny.datetime(undefined, { hour12: false })).toContain("Jan 15, 2025");

    expect(() => ny.plainDate("2025-02-30")).toThrow(RangeError);
    expect(() => ny.plainDate("2025-01-15T00:00:00Z")).toThrow(RangeError);
  });

  it("formats numbers with -0 normalization and minor-unit money for USD, JPY, and KWD", () => {
    const fmt = createIntlFormatters({ locale: "en-US" });
    expect(fmt.number(-0)).toBe("0");
    expect(fmt.number(-0.0001, { maximumFractionDigits: 2 })).toBe("0");
    expect(fmt.number(-42.5)).toBe("-42.5");

    expect(fmt.money(1999, "USD")).toBe("$19.99");
    expect(fmt.money(1500, "JPY")).toBe("¥1,500");
    expect(fmt.money(1500, "KWD")).toContain("1.500");
    expect(fmt.money(-0, "USD")).toBe("$0.00");
    expect(fmt.money(1900, "USD", { maximumFractionDigits: 0 })).toBe("$19");
  });

  it("reuses merged options per options object, so calls with options hit the cache's identity tier", () => {
    const fmt = createIntlFormatters({ locale: "en-US", timeZone: "UTC" });
    const percent: Intl.NumberFormatOptions = { style: "percent" };
    const whole: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };
    const month: Intl.DateTimeFormatOptions = { month: "long" };
    const date = new Date(Date.UTC(2025, 0, 15));
    const run = (): string[] => [
      fmt.number(0.5, percent),
      fmt.money(1999, "USD"),
      fmt.money(1999, "USD", whole),
      fmt.datetime(date, month),
      fmt.plainDate("2025-01-15", month),
    ];
    const first = run();
    expect(first).toEqual(["50%", "$19.99", "$20", "January", "January"]);
    run();
    const stringify = vi.spyOn(JSON, "stringify");
    const resolved = vi.spyOn(Intl.NumberFormat.prototype, "resolvedOptions");
    try {
      expect(run()).toEqual(first);
      // No options serialized for the string tier, and each currency's digits are known.
      expect(stringify).not.toHaveBeenCalled();
      expect(resolved).not.toHaveBeenCalled();
    } finally {
      stringify.mockRestore();
      resolved.mockRestore();
    }
  });

  it("bounds the currency memo for a long-lived options object", () => {
    const fmt = createIntlFormatters({ locale: "en-US", cacheSize: 1 });
    const options: Intl.NumberFormatOptions = { signDisplay: "always" };
    expect(fmt.money(100, "USD", options)).toBe("+$1.00");
    // Intl accepts any three ASCII letters. Exceed the 256-entry memo with distinct codes.
    for (let index = 0; index < 256; index++) {
      const code = String.fromCodePoint(65 + Math.floor(index / 26), 65 + (index % 26), 65);
      fmt.money(100, code, options);
    }
    const resolved = vi.spyOn(Intl.NumberFormat.prototype, "resolvedOptions");
    try {
      expect(fmt.money(100, "USD", options)).toBe("+$1.00");
      expect(resolved).toHaveBeenCalledOnce();
      fmt.money(200, "USD", options);
      expect(resolved).toHaveBeenCalledOnce();
    } finally {
      resolved.mockRestore();
    }
  });

  it("lets money options override the number defaults, per currency", () => {
    const fmt = createIntlFormatters({ locale: "en-US" });
    const always: Intl.NumberFormatOptions = { signDisplay: "always" };
    expect(fmt.money(100, "USD", always)).toBe("+$1.00");
    expect(fmt.money(100, "JPY", always)).toBe("+¥100");
    expect(fmt.money(100, "USD")).toBe("$1.00");
    expect(() => fmt.money(1, "not a currency")).toThrow(RangeError);
  });

  it("formats relativeTime, lists, displayNames, and collator with numeric/base defaults", () => {
    const now = new Date("2025-01-15T12:00:00Z");
    const fmt = createIntlFormatters({ locale: "en-US", now });

    expect(fmt.relativeTime(-2, "day")).toBe("2 days ago");
    expect(fmt.relativeTime(new Date("2025-01-13T12:00:00Z"))).toBe("2 days ago");
    expect(fmt.relativeTime(new Date("2025-01-15T12:05:00Z"), { numeric: "auto" })).toBe(
      "in 5 minutes",
    );
    expect(fmt.relativeTime(-0, "day")).toBe("in 0 days");

    expect(fmt.formatList(["Alice", "Bob", "Charlie"])).toBe("Alice, Bob, and Charlie");
    expect(fmt.formatList(["Alice", "Bob"], { type: "disjunction" })).toBe("Alice or Bob");

    expect(fmt.displayName("TH", { type: "region" })).toBe("Thailand");
    expect(fmt.displayName("JPY", { type: "currency" })).toBe("Japanese Yen");

    const collator = fmt.createCollator();
    expect(["item10", "item2", "Item1"].toSorted(collator.compare)).toEqual([
      "Item1",
      "item2",
      "item10",
    ]);
  });

  it("counts and truncates Thai and emoji graphemes without splitting clusters", () => {
    const fmt = createIntlFormatters({ locale: "th-TH" });

    // Thai combining marks: "สวัสดี" has 6 UTF-16 code units but 4 grapheme clusters
    expect(fmt.graphemeLength("สวัสดี")).toBe(4);
    expect(fmt.truncateGraphemes("สวัสดี", 2)).toBe("สวั");
    expect(fmt.truncateGraphemes("สวัสดี", 3, "…")).toBe("สวั…");
    expect(fmt.truncateGraphemes("สวัสดี", 4, "…")).toBe("สวัสดี");

    // Emoji ZWJ + skin-tone modifier clusters
    const emojis = "👨‍👩‍👧‍👦👍🏽🎉";
    expect(fmt.graphemeLength(emojis)).toBe(3);
    expect(fmt.truncateGraphemes(emojis, 2)).toBe("👨‍👩‍👧‍👦👍🏽");
    expect(fmt.truncateGraphemes(emojis, 2, "…")).toBe("👨‍👩‍👧‍👦…");
    expect(fmt.truncateGraphemes(emojis, 0, "…")).toBe("");

    // Non-integer max is floored; ellipsis wider than the budget is dropped
    expect(fmt.truncateGraphemes("abcdef", 3.7, "…")).toBe("ab…");
    expect(fmt.truncateGraphemes("abcdef", 2, "...")).toBe("ab");
    expect(fmt.truncateGraphemes("abcdef", 0.5, "…")).toBe("");
  });

  it("picks the relative time unit after rounding", () => {
    const now = new Date("2025-01-15T12:00:00Z").getTime();
    const fmt = createIntlFormatters({ locale: "en-US", now });
    expect(fmt.relativeTime(now + 59_600)).toBe("in 1 minute");
    expect(fmt.relativeTime(now + 23.6 * 3_600_000)).toBe("in 1 day");
    expect(fmt.relativeTime(now - 6.6 * 86_400_000)).toBe("1 week ago");
    expect(fmt.relativeTime(now + 44_000)).toBe("in 44 seconds");
    expect(fmt.relativeTime(now + 400)).toBe("in 0 seconds");
  });

  it("reports invalid plain dates and reads Date inputs in the configured time zone", () => {
    const tokyo = createIntlFormatters({ locale: "en-US", timeZone: "Asia/Tokyo" });
    expect(() => tokyo.plainDate("2025-02-30")).toThrow(
      '[typedintl] Invalid plain date "2025-02-30"',
    );
    expect(() => tokyo.plainDate("nope")).toThrow(RangeError);
    const instant = new Date("2025-01-15T20:00:00Z");
    expect(tokyo.plainDate(instant)).toBe("Jan 16, 2025");
    expect(createIntlFormatters({ locale: "en-US" }).plainDate(instant)).toBe("Jan 15, 2025");
  });

  it("reuses formatters by options identity without serializing keys", () => {
    const cache = createBoundedCache<object>(4);
    const opts: Intl.NumberFormatOptions = { style: "percent" };
    const first = getNumberFormat("en-US", opts, cache);
    expect(getNumberFormat("en-US", opts, cache)).toBe(first);
    expect(getNumberFormat("en-US", { style: "percent" }, cache)).toBe(first);
    expect(getNumberFormat("th-TH", opts, cache)).not.toBe(first);
    expect(getDateTimeFormat("en-US", {}, cache)).not.toBe(getNumberFormat("en-US", {}, cache));

    const noop = createBoundedCache<object>(0);
    expect(getNumberFormat("en-US", opts, noop)).not.toBe(getNumberFormat("en-US", opts, noop));
  });

  it("cache.clear() drops the identity tier too", () => {
    const cache = createBoundedCache<object>(8);
    const opts: Intl.NumberFormatOptions = { style: "percent" };
    const first = getNumberFormat("en-US", opts, cache);
    expect(getNumberFormat("en-US", opts, cache)).toBe(first);
    cache.clear();
    expect(getNumberFormat("en-US", opts, cache)).not.toBe(first);
  });

  it("serves a mutated options object a fresh formatter in development, warning once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const cache = createBoundedCache<object>(8);
      const opts: { maximumFractionDigits: number } = { maximumFractionDigits: 0 };
      expect(getNumberFormat("en-US", opts, cache).format(1.25)).toBe("1");
      expect(getNumberFormat("en-US", opts, cache).format(1.25)).toBe("1");
      opts.maximumFractionDigits = 2;
      expect(getNumberFormat("en-US", opts, cache).format(1.25)).toBe("1.25");
      opts.maximumFractionDigits = 1;
      expect(getNumberFormat("en-US", opts, cache).format(1.25)).toBe("1.3");
      expect(getNumberFormat("en-US", opts, cache).format(1.25)).toBe("1.3");
      const mutations = warn.mock.calls.filter(([message]) =>
        String(message).includes("options object was changed"),
      );
      expect(mutations.length).toBeLessThanOrEqual(1);
    } finally {
      warn.mockRestore();
    }
  });
});
