import { describe, expect, it, vi } from "vitest";
import {
  formatDateRange,
  formatDuration,
  formatNumberRange,
  joinRange,
  joinSentences,
  sentenceSeparator,
  type DurationOptions,
  type DurationParts,
  type DurationStyle,
} from "../../src/intl/index.js";

/** Locale data separates with thin or no-break spaces; the assertions read plain ones. */
const spaced = (text: string): string => text.replaceAll(/[\u202F\u2009\u00A0]/gu, " ");

/** A real app's range rule: an en dash for a hyphen, and other marks kept. */
const enDash = (mark: string): string => mark.replace("-", "–");
const unspacedEnDash = (mark: string): string => enDash(mark.trim());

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

  it("writes a given separator in place of the locale's range mark and its spaces", () => {
    // CLDR writes a hyphen in these locales, and spaces the mark when an end carries a sign.
    for (const locale of ["es", "th", "vi", "zh-CN"]) {
      expect(formatNumberRange(locale, 3, 5)).toBe("3-5");
      expect(formatNumberRange(locale, 3, 5, { separator: "–" })).toBe("3–5");
    }
    expect(spaced(formatNumberRange("en", 0.15, 0.2, { style: "percent" }))).toBe("15% – 20%");
    expect(formatNumberRange("en", 0.15, 0.2, { style: "percent", separator: "–" })).toBe(
      "15%–20%",
    );
    expect(formatNumberRange("ja", 20, 80, { separator: "～" })).toBe("20～80");
    expect(formatNumberRange("en", -5, 3, { separator: "–" })).toBe("-5–3");
    expect(formatNumberRange("en", 1, 2, { separator: "$&" })).toBe("1$&2");
    // A real app's rule: the locale's mark unspaced, with an en dash for a hyphen.
    expect(formatNumberRange("es", 20, 80, { separator: unspacedEnDash })).toBe("20–80");
    expect(formatNumberRange("ja", 20, 80, { separator: unspacedEnDash })).toBe("20～80");
    expect(formatNumberRange("ko", 20, 80, { separator: unspacedEnDash })).toBe("20~80");
    expect(
      formatNumberRange("en", 0.15, 0.2, { style: "percent", separator: unspacedEnDash }),
    ).toBe("15%–20%");
    // Both ends round to one text: no range, so no separator.
    expect(formatNumberRange("en", 3, 3.0001, { separator: "–" })).toBe("~3");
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

  it("writes a given separator in place of the locale's range mark and its spaces", () => {
    const start = Date.UTC(2025, 0, 1, 1);
    const end = Date.UTC(2025, 0, 3, 2);
    const options = { dateStyle: "medium", timeStyle: "short" } as const;
    expect(spaced(formatDateRange("th", start, end, options))).toBe(
      "1 ม.ค. 2568 01:00 - 3 ม.ค. 2568 02:00",
    );
    expect(spaced(formatDateRange("th", start, end, { ...options, separator: " – " }))).toBe(
      "1 ม.ค. 2568 01:00 – 3 ม.ค. 2568 02:00",
    );
    expect(spaced(formatDateRange("th", start, end, { ...options, separator: enDash }))).toBe(
      "1 ม.ค. 2568 01:00 – 3 ม.ค. 2568 02:00",
    );
    expect(spaced(formatDateRange("ja", start, end, { ...options, separator: enDash }))).toBe(
      "2025/01/01 1:00～2025/01/03 2:00",
    );
    expect(spaced(formatDateRange("en-US", "2025-01-10", "2025-01-15", { separator: "–" }))).toBe(
      "Jan 10–15, 2025",
    );
    // One day: no range, so no separator.
    expect(spaced(formatDateRange("en-US", "2025-01-10", "2025-01-10", { separator: "–" }))).toBe(
      "Jan 10, 2025",
    );
  });

  it("writes plain spaces for Intl's thin and no-break ones when given a separator", () => {
    const start = Date.UTC(2025, 0, 10, 9, 0);
    const end = Date.UTC(2025, 0, 10, 11, 30);
    const options = { hour: "numeric", minute: "2-digit", timeZone: "Asia/Bangkok" } as const;
    expect(formatDateRange("en-US", start, end, options)).toMatch(/[\u2009\u202F]/u);
    expect(formatDateRange("en-US", start, end, { ...options, separator: "–" })).toBe(
      "4:00–6:30 PM",
    );
    expect(formatNumberRange("fr", 1000, 2000, { separator: enDash })).toBe("1 000–2 000");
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

  it.each(["en-US", "de", "ja", "es", "th"])(
    "writes the same text with and without Intl.DurationFormat in %s",
    (locale) => {
      for (const [value, style] of battery) {
        for (const options of [{ style }, { style, hours: "short", seconds: "long" } as const]) {
          const native = formatDuration(locale, value, options);
          const fallback = withoutDurationFormat(() => formatDuration(locale, value, options));
          expect(fallback, `${JSON.stringify(value)} ${JSON.stringify(options)}`).toBe(native);
        }
      }
    },
  );

  // A real app's duration goldens: narrow units in English, short ones (seconds spelled out) in
  // Thai, no list words between the parts.
  const goldens: readonly [DurationParts, string, string][] = [
    [{ minutes: 0 }, "0m", "0 นาที"],
    [{ minutes: 1 }, "1m", "1 นาที"],
    [{ minutes: 45 }, "45m", "45 นาที"],
    [{ hours: 1 }, "1h", "1 ชม."],
    [{ hours: 1, minutes: 17 }, "1h 17m", "1 ชม. 17 นาที"],
    [{ hours: 25 }, "25h", "25 ชม."],
    [{ hours: 25, minutes: 1 }, "25h 1m", "25 ชม. 1 นาที"],
    [{ seconds: 45 }, "45s", "45 วินาที"],
    [{ days: 1 }, "1d", "1 วัน"],
    [{ days: 1, minutes: 1 }, "1d 1m", "1 วัน 1 นาที"],
    [{ days: 1, hours: 1, minutes: 30 }, "1d 1h 30m", "1 วัน 1 ชม. 30 นาที"],
    [{ days: 0, hours: 0, minutes: 0 }, "0m", "0 นาที"],
  ];
  const english: DurationOptions = { style: "narrow" };
  const thai: DurationOptions = {
    style: "narrow",
    days: "short",
    hours: "short",
    minutes: "short",
    seconds: "long",
  };

  it("writes each unit in its own width, the same with and without Intl.DurationFormat", () => {
    for (const [parts, en, th] of goldens) {
      for (const [locale, options, expected] of [
        ["en", english, en],
        ["th", thai, th],
      ] as const) {
        const native = spaced(formatDuration(locale, parts, options));
        const fallback = spaced(
          withoutDurationFormat(() => formatDuration(locale, parts, options)),
        );
        expect(native, `${locale} ${JSON.stringify(parts)}`).toBe(expected);
        expect(fallback, `${locale} ${JSON.stringify(parts)}`).toBe(expected);
      }
    }
    const short = { style: "narrow", hours: "short", minutes: "short" } as const;
    expect(formatDuration("es", { hours: 1, minutes: 17 })).toBe("1 h y 17 min");
    expect(spaced(formatDuration("es", { hours: 1, minutes: 17 }, short))).toBe("1 h 17 min");
    expect(formatDuration("en", { minutes: 0 })).toBe("0 min");
    expect(formatDuration("en", 0)).toBe("0 sec");
  });

  it("reads a locale tag Intl cannot read as English, on both paths", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(formatDuration("en_US", { minutes: 2 })).toBe("2 min");
      expect(withoutDurationFormat(() => formatDuration("en_US", { minutes: 2 }))).toBe("2 min");
    } finally {
      warn.mockRestore();
    }
  });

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

describe("joinRange", () => {
  it("joins two ends formatted apart with the locale's range mark", () => {
    expect(joinRange("en", "20 kg", "80 kg")).toBe("20 kg–80 kg");
    expect(joinRange("es", "20", "80")).toBe("20-80");
    expect(joinRange("es", "20", "80", { separator: unspacedEnDash })).toBe("20–80");
    expect(joinRange("ja", "20", "80", { separator: unspacedEnDash })).toBe("20～80");
    expect(joinRange("ko", "20", "80", { separator: unspacedEnDash })).toBe("20~80");
    expect(joinRange("en", "-5", "3", { separator: "–" })).toBe("-5–3");
    // The mark of the format the ends were written in: spaced around a percent sign in English.
    expect(joinRange("en", "15%", "20%", { style: "percent" })).toBe("15% – 20%");
    expect(joinRange("en", "15%", "20%", { style: "percent", separator: unspacedEnDash })).toBe(
      "15%–20%",
    );
  });
});

describe("joinSentences", () => {
  it("joins the sentences that are there with the locale's separator", () => {
    expect(joinSentences("en", ["Saved.", null, "", undefined, false, "Closing now."])).toBe(
      "Saved. Closing now.",
    );
    expect(joinSentences("ja-JP", ["保存しました。", "閉じます。"])).toBe(
      "保存しました。閉じます。",
    );
    expect(joinSentences("zh-Hant-TW", ["已儲存。", "即將關閉。"])).toBe("已儲存。即將關閉。");
    expect(joinSentences("th", ["บันทึกแล้ว", "กำลังปิด"])).toBe("บันทึกแล้ว กำลังปิด");
    expect(joinSentences("en", [null])).toBe("");
    // A part is kept as written: its own spaces, and one of spaces only.
    expect(joinSentences("en", ["Saved. ", " ", "Done."])).toBe("Saved.    Done.");
  });

  it("gives a real app's separator for each of its locales", () => {
    const separators = {
      en: " ",
      th: " ",
      ar: " ",
      "zh-CN": "",
      fr: " ",
      de: " ",
      id: " ",
      ja: "",
      ko: " ",
      ru: " ",
      es: " ",
      vi: " ",
    };
    expect(
      Object.fromEntries(Object.keys(separators).map((l) => [l, sentenceSeparator(l)])),
    ).toEqual(separators);
  });
});
