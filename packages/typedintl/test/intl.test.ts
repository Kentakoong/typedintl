import { describe, expect, it } from "vitest";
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
} from "../src/intl/index.js";

describe("createBoundedCache", () => {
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

describe("cached Intl.* getters", () => {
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

  it("bounds formatter instance cache size per createIntlFormatters", () => {
    const fmt = createIntlFormatters({ locale: "en-US", cacheSize: 2 });
    fmt.number(1, { maximumFractionDigits: 1 });
    fmt.number(2, { maximumFractionDigits: 2 });
    fmt.number(3, { maximumFractionDigits: 3 });
    expect(fmt.cache.size).toBe(2);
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
  });
});
