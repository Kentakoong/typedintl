import { describe, expect, it } from "vitest";
import {
  countWords,
  formatDateRange,
  formatDuration,
  formatNumberRange,
  type DurationParts,
  type DurationStyle,
} from "../../src/intl/index.js";

/** Locale data separates with thin or no-break spaces; the assertions read plain ones. */
const spaced = (text: string): string => text.replaceAll(/[\u202F\u2009\u00A0]/gu, " ");

describe("formatNumberRange", () => {
  it("writes one phrase with the shared unit once", () => {
    expect(formatNumberRange("en-US", 3, 5)).toBe("3–5");
    expect(spaced(formatNumberRange("en-US", 3, 5, { style: "currency", currency: "USD" }))).toBe(
      "$3.00 – $5.00",
    );
    expect(spaced(formatNumberRange("en-US", 3, 5, { style: "unit", unit: "kilometer" }))).toBe(
      "3–5 km",
    );
  });

  it("follows the locale", () => {
    expect(formatNumberRange("de", 1000, 2500)).toBe("1.000–2.500");
  });

  it("rejects a start above the end, and NaN", () => {
    expect(() => formatNumberRange("en", 5, 3)).toThrow(RangeError);
    expect(() => formatNumberRange("en", Number.NaN, 3)).toThrow(RangeError);
  });
});

describe("formatDateRange", () => {
  it("collapses what both ends share and never shifts plain dates", () => {
    expect(spaced(formatDateRange("en-US", "2025-01-10", "2025-01-15"))).toBe("Jan 10 – 15, 2025");
  });

  it("reads instants in the given zone, and writes time ranges", () => {
    const start = Date.UTC(2025, 0, 10, 9, 0);
    const end = Date.UTC(2025, 0, 10, 11, 30);
    const options = { hour: "numeric", minute: "2-digit", timeZone: "Asia/Bangkok" } as const;
    expect(spaced(formatDateRange("en-US", start, end, options))).toBe("4:00 – 6:30 PM");
    expect(spaced(formatDateRange("en-US", new Date(start), new Date(end), options))).toBe(
      "4:00 – 6:30 PM",
    );
  });

  it("rejects an impossible plain date, mixed kinds and a start after the end", () => {
    expect(() => formatDateRange("en", "2025-02-31", "2025-03-01")).toThrow(RangeError);
    // @ts-expect-error a plain date and an instant do not mix
    expect(() => formatDateRange("en", "2025-01-10", Date.UTC(2025, 0, 15))).toThrow(/both/u);
    expect(() => formatDateRange("en", "2025-01-15", "2025-01-10")).toThrow(/after/u);
    expect(() => formatDateRange("en", 2, 1)).toThrow(RangeError);
  });
});

/** Runs `run` without `Intl.DurationFormat`, as an older runtime has it. */
function withoutDurationFormat<T>(run: () => T): T {
  const original: unknown = Reflect.get(Intl, "DurationFormat");
  Reflect.set(Intl, "DurationFormat", undefined);
  try {
    return run();
  } finally {
    Reflect.set(Intl, "DurationFormat", original);
  }
}

describe("formatDuration", () => {
  it("writes seconds and parts, in each style", () => {
    expect(formatDuration("en-US", 7500)).toBe("2 hr, 5 min");
    expect(formatDuration("en-US", { hours: 2, minutes: 5 }, { style: "long" })).toBe(
      "2 hours, 5 minutes",
    );
    expect(formatDuration("en-US", 45)).toBe("45 sec");
    expect(formatDuration("en-US", 0)).toBe("0 sec");
    expect(formatDuration("en-US", -90)).toBe("-1 min, 30 sec");
  });

  const battery: readonly [number | DurationParts, DurationStyle][] = [
    [7500, "short"],
    [7500, "long"],
    [7500, "narrow"],
    [{ hours: 2, minutes: 5 }, "long"],
    [{ days: 1 }, "long"],
    [{ days: 3, hours: 4, seconds: 9 }, "short"],
    [{ weeks: 2, milliseconds: 250 }, "short"],
    [-90, "short"],
    [-3725, "long"],
    [{ minutes: -2, seconds: -5 }, "narrow"],
    [0, "short"],
    [{}, "long"],
  ];

  it.each(["en-US", "de", "ja"])(
    "writes the same text with and without Intl.DurationFormat in %s",
    (locale) => {
      for (const [value, style] of battery) {
        const native = formatDuration(locale, value, { style });
        const fallback = withoutDurationFormat(() => formatDuration(locale, value, { style }));
        expect(fallback, `${JSON.stringify(value)} ${style}`).toBe(native);
      }
    },
  );

  it("rejects the same inputs on both paths: fractions, NaN, mixed signs", () => {
    const bad: (number | DurationParts)[] = [
      { hours: 1.5 },
      { hours: Number.NaN },
      { hours: 1, minutes: -5 },
      Number.POSITIVE_INFINITY,
    ];
    for (const value of bad) {
      expect(() => formatDuration("en", value)).toThrow(RangeError);
      expect(() => withoutDurationFormat(() => formatDuration("en", value))).toThrow(RangeError);
    }
  });
});

describe("countWords", () => {
  it("counts words, not spaces or punctuation", () => {
    expect(countWords("en", "")).toBe(0);
    expect(countWords("en", "Hello, brave new world!")).toBe(4);
    expect(countWords("en", "  one   two\nthree ")).toBe(3);
  });

  it("counts words of languages written without spaces", () => {
    expect(countWords("th", "สวัสดีครับ")).toBeGreaterThan(1);
  });
});
