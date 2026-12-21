import { describe, expect, it, vi } from "vitest";
import {
  formatDateRange,
  formatDuration,
  formatNumberRange,
  joinRange,
  joinSentences,
  rangeSeparator,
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
    // Node 26 (CLDR 49) adds " น." after each Thai time; Node 24 does not.
    expect(spaced(formatDateRange("th", start, end, options))).toBeOneOf([
      "1 ม.ค. 2568 01:00 - 3 ม.ค. 2568 02:00",
      "1 ม.ค. 2568 01:00 น. - 3 ม.ค. 2568 02:00 น.",
    ]);
    expect(spaced(formatDateRange("th", start, end, { ...options, separator: " – " }))).toBeOneOf([
      "1 ม.ค. 2568 01:00 – 3 ม.ค. 2568 02:00",
      "1 ม.ค. 2568 01:00 น. – 3 ม.ค. 2568 02:00 น.",
    ]);
    expect(spaced(formatDateRange("th", start, end, { ...options, separator: enDash }))).toBeOneOf([
      "1 ม.ค. 2568 01:00 – 3 ม.ค. 2568 02:00",
      "1 ม.ค. 2568 01:00 น. – 3 ม.ค. 2568 02:00 น.",
    ]);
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

const HOUR_SAMPLE = Date.UTC(2001, 0, 1, 1, 0);
const TIME = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;

/** The hour a locale's single-time pattern writes for one o'clock. */
const singleHour = (locale: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" })
    .formatToParts(HOUR_SAMPLE)
    .find((part) => part.type === "hour")?.value ?? "";

describe("formatDateRange hour padding", () => {
  it.each(["th", "es", "ja", "en", "de", "ko", "vi", "fr"])(
    "writes the hours of a time range as its single time does (%s)",
    (locale) => {
      const padded = singleHour(locale, TIME).length === 2;
      const range = formatDateRange(
        locale,
        Date.UTC(2026, 0, 5, 0, 0),
        Date.UTC(2026, 0, 5, 1, 0),
        TIME,
      );
      const hours = [...range.matchAll(/\d+(?=[:時h])/gu)].map((match) => match[0]);
      expect(hours.length).toBeGreaterThan(0);
      expect(padded ? hours.every((hour) => hour.length === 2) : true).toBe(true);
    },
  );

  it("pads Thai, Spanish and Japanese ranges where the single time is padded", () => {
    for (const locale of ["th", "es", "ja"]) {
      expect(singleHour(locale, TIME)).toBe("01");
      const range = formatDateRange(
        locale,
        Date.UTC(2026, 0, 5, 0, 0),
        Date.UTC(2026, 0, 5, 1, 0),
        TIME,
      );
      expect(range).toMatch(/00\D+00/u);
      expect(range).toMatch(/01\D+00/u);
    }
  });

  it("pads the times of a date-time range", () => {
    const options = { ...TIME, month: "short", day: "numeric" } as const;
    const range = formatDateRange(
      "th",
      Date.UTC(2026, 0, 5, 0, 0),
      Date.UTC(2026, 0, 6, 1, 0),
      options,
    );
    expect(range).toMatch(/00:00/u);
    expect(range).toMatch(/01:00/u);
  });

  it("leaves English, whose single time is not padded, as Intl writes it", () => {
    const options = { hour: "numeric", minute: "2-digit" } as const;
    const from = Date.UTC(2026, 0, 5, 1, 0);
    const to = Date.UTC(2026, 0, 5, 3, 0);
    expect(formatDateRange("en", from, to, options)).toBe(
      new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" }).formatRange(from, to),
    );
  });

  it("keeps a separator with the padding", () => {
    const range = formatDateRange("th", Date.UTC(2026, 0, 5, 0, 0), Date.UTC(2026, 0, 5, 1, 0), {
      ...TIME,
      separator: "~",
    });
    expect(range).toMatch(/^00:00 ?~ ?01:00$|^00:00~01:00$/u);
  });
});

const dates = (locale: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
const numbers = (locale: string): Intl.NumberFormat => new Intl.NumberFormat(locale);

describe("rangeSeparator", () => {
  it("reads the mark each locale writes between a range's ends", () => {
    expect(spaced(rangeSeparator(dates("en")))).toMatch(/^ [–-] $/u);
    expect(rangeSeparator(dates("ja"))).toBe("～");
    expect(spaced(rangeSeparator(dates("ko")))).toBe(" ~ ");
    expect(rangeSeparator(numbers("ja"))).toBe("～");
    expect(rangeSeparator(numbers("en"))).toBe("–");
  });

  it("leaves out the words every end opens or closes with", () => {
    expect(rangeSeparator(dates("vi"))).not.toContain("lúc");
    expect(rangeSeparator(dates("th")).trim()).toMatch(/^[-–]$/u);
  });

  it("takes the separator option of joinRange", () => {
    for (const locale of ["en", "ja", "ko", "vi", "th"]) {
      expect(rangeSeparator(dates(locale), "–")).toBe("–");
      expect(rangeSeparator(numbers(locale), " to ")).toBe(" to ");
    }
    expect(rangeSeparator(dates("th"), (mark) => mark.replace("-", "–"))).toBe(
      spaced(rangeSeparator(dates("th"))).replace("-", "–"),
    );
    expect(rangeSeparator(dates("ja"), (mark) => mark.replace("-", "–"))).toBe("～");
  });

  it("agrees with joinRange", () => {
    for (const locale of ["en", "ja", "ko", "es"]) {
      expect(joinRange(locale, "A", "B")).toBe(`A${rangeSeparator(numbers(locale))}B`);
    }
  });
});

describe("formatDateRange across a daylight-saving change", () => {
  const options = {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
    timeZoneName: "short",
  } as const;
  const before = Date.UTC(2026, 2, 8, 6, 0);
  const after = Date.UTC(2026, 2, 8, 8, 0);

  it("labels each end with its own offset", () => {
    const range = spaced(formatDateRange("en", before, after, options));
    expect(range).toBe("1:00 AM EST – 4:00 AM EDT");
  });

  it("joins the ends with the locale's mark or the separator", () => {
    expect(formatDateRange("en", before, after, { ...options, separator: " to " })).toBe(
      "1:00 AM EST to 4:00 AM EDT",
    );
    const format = (value: number): string => new Intl.DateTimeFormat("ja", options).format(value);
    expect(formatDateRange("ja", before, after, options)).toBe(
      `${format(before)}～${format(after)}`,
    );
  });

  it("keeps one label when the offset does not change", () => {
    const text = formatDateRange(
      "en",
      Date.UTC(2026, 0, 8, 6, 0),
      Date.UTC(2026, 0, 8, 8, 0),
      options,
    );
    expect(text.match(/EST/gu)).toHaveLength(1);
  });
});

/** The numbers of a text, in the digits of any numbering system. */
const numbersOf = (text: string): string[] => text.match(/\p{Nd}+/gu) ?? [];

const hourOf = (locale: string, options: Intl.DateTimeFormatOptions, at: number): string =>
  numbersOf(new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(at))[0] ?? "";

describe("formatDateRange hours in each numbering system and hour cycle", () => {
  const start = Date.UTC(2025, 0, 1, 0);
  const end = Date.UTC(2025, 0, 1, 1);
  it.each(["fa", "ar-EG", "th-u-nu-thai", "hi-u-nu-deva", "bn", "my"])(
    "pads with the digit of the locale's own numbering (%s)",
    (locale) => {
      const options = { hour: "2-digit", minute: "2-digit" } as const;
      const [first, , second] = numbersOf(formatDateRange(locale, start, end, options));
      expect(first).toBe(hourOf(locale, options, start));
      expect(second).toBe(hourOf(locale, options, end));
    },
  );

  it.each(["h11", "h12", "h23", "h24"] as const)("follows hourCycle %s", (hourCycle) => {
    // Japanese writes a 12-hour range on another cycle than its single time: not a padding matter.
    const locales =
      hourCycle === "h23" || hourCycle === "h24"
        ? ["en", "th", "es", "ja", "fa"]
        : ["en", "th", "es", "fa"];
    for (const locale of locales) {
      const options = { hour: "2-digit", minute: "2-digit", hourCycle } as const;
      const [first, , second] = numbersOf(formatDateRange(locale, start, end, options));
      expect(first).toBe(hourOf(locale, options, start));
      expect(second).toBe(hourOf(locale, options, end));
    }
  });

  it("pads an English range under an explicit 2-digit hour, as its single time is", () => {
    const options = { hour: "2-digit", minute: "2-digit" } as const;
    expect(formatDateRange("en", start, end, options)).toMatch(/^12:00\D+01:00/u);
  });
});

describe("rangeSeparator guards", () => {
  it("answers an en dash for a format whose sample range collapses", () => {
    const format = new Intl.NumberFormat("en", {
      roundingIncrement: 5,
      roundingMode: "floor",
      maximumFractionDigits: 0,
    });
    expect(rangeSeparator(format)).toBe("–");
  });

  it("throws a TypeError for something that is not an Intl format", () => {
    // @ts-expect-error not a format
    expect(() => rangeSeparator({})).toThrow(TypeError);
    // @ts-expect-error not a format
    expect(() => rangeSeparator("en")).toThrow(TypeError);
  });
});

describe("formatDateRange label on the transition day", () => {
  it("keeps one label when a date-only range reads the same at both ends", () => {
    const options = {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "America/New_York",
      timeZoneName: "short",
    } as const;
    const from = Date.UTC(2025, 2, 9, 6, 0);
    const to = Date.UTC(2025, 2, 9, 12, 0);
    expect(formatDateRange("en", from, to, options)).toBe(
      new Intl.DateTimeFormat("en", options).formatRange(from, to),
    );
  });
});

describe("formatDateRange keeps what Intl writes", () => {
  const zoned = {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone: "America/New_York",
  } as const;

  it("keeps the dates Intl adds to a time-only range across two zone labels", () => {
    for (const [from, to] of [
      [Date.UTC(2025, 0, 5, 6), Date.UTC(2025, 6, 10, 8)],
      [Date.UTC(2025, 2, 8, 23), Date.UTC(2025, 2, 10, 4)],
    ] as const) {
      expect(formatDateRange("en", from, to, zoned)).toBe(
        new Intl.DateTimeFormat("en", zoned).formatRange(from, to),
      );
    }
    expect(
      formatDateRange("en", Date.UTC(2025, 0, 5, 6), Date.UTC(2025, 6, 10, 8), zoned),
    ).toContain("7/10/2025");
  });

  it("writes a collapsed range as Intl does, not as its parts", () => {
    const options = { hour: "numeric", timeZone: "UTC" } as const;
    const at = Date.UTC(2025, 0, 5, 3);
    expect(formatDateRange("en", at, at, options)).toBe(
      new Intl.DateTimeFormat("en", options).formatRange(at, at),
    );
  });
});

/** `text` with the thin and no-break spaces Intl writes (they differ between ICU versions) as plain ones. */
const plain = (text: string): string => text.replaceAll(/[\u00A0\u2009\u202F]/gu, " ");

describe("formatDateRange of one day across a zone-label change", () => {
  // New York leaves daylight saving at 02:00 on 1 November 2026: GMT-4 before, GMT-5 after.
  const start = Date.UTC(2026, 10, 1, 5);
  const end = Date.UTC(2026, 10, 1, 7);
  const options = {
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    timeZone: "America/New_York",
    timeZoneName: "shortOffset",
  } as const;

  it("writes the time and label alone on the second end", () => {
    // Node 26 (CLDR 49) adds " น." after each Thai time; Node 24 does not.
    expect(
      formatDateRange("th", start, end, { ...options, month: "short", separator: "–" }),
    ).toBeOneOf([
      "1 พ.ย. 2569 01:00 GMT-4–02:00 GMT-5",
      "1 พ.ย. 2569 01:00 น. GMT-4–02:00 น. GMT-5",
    ]);
  });

  // The optional fourth column is what Node 26 (CLDR 49) writes where it differs from Node 24.
  const cases: readonly (readonly [string, "short" | "long", string, string?])[] = [
    [
      "th",
      "short",
      "1 พ.ย. 2569 01:00 GMT-4 – 02:00 GMT-5",
      "1 พ.ย. 2569 01:00 น. GMT-4 – 02:00 น. GMT-5",
    ],
    ["en", "short", "Nov 1, 2026, 01:00 GMT-4 – 02:00 GMT-5"],
    ["ar", "short", "1 نوفمبر 2026، 01:00 غرينتش-4 – 02:00 غرينتش-5"],
    ["zh-CN", "short", "2026年11月1日 GMT-4 01:00 – GMT-5 02:00"],
    ["fr", "short", "1 nov. 2026, 01:00 UTC−4 – 02:00 UTC−5"],
    ["de", "short", "1. Nov. 2026, 01:00 GMT-4 – 02:00 GMT-5"],
    ["id", "short", "1 Nov 2026, 01.00 GMT-4 – 02.00 GMT-5", "1 Nov 2026, 01.00 GMT-4–02.00 GMT-5"],
    ["ja", "short", "2026年11月1日 01:00 GMT-4～02:00 GMT-5"],
    ["ko", "short", "2026년 11월 1일 01:00 GMT-4 ~ 02:00 GMT-5"],
    [
      "ru",
      "short",
      "1 нояб. 2026 г., 01:00 GMT-4 – 02:00 GMT-5",
      "1 нояб. 2026 г., 01:00 GMT-4 — 02:00 GMT-5",
    ],
    ["es", "short", "1 nov 2026, 01:00 GMT-4 – 02:00 GMT-5"],
    ["vi", "short", "01:00 GMT-4 1 thg 11, 2026 – 02:00 GMT-5"],
    ["en", "long", "November 1, 2026 at 01:00 GMT-4 – 02:00 GMT-5"],
    [
      "th",
      "long",
      "1 พฤศจิกายน 2569 เวลา 01:00 GMT-4 – 02:00 GMT-5",
      "1 พฤศจิกายน 2569 เวลา 01:00 น. GMT-4 – 02:00 น. GMT-5",
    ],
    ["ar", "long", "1 نوفمبر 2026 في 01:00 غرينتش-4 – 02:00 غرينتش-5"],
    ["zh-CN", "long", "2026年11月1日 GMT-4 01:00 – GMT-5 02:00"],
    ["fr", "long", "1 novembre 2026 à 01:00 UTC−4 – 02:00 UTC−5"],
    ["de", "long", "1. November 2026 um 01:00 GMT-4 – 02:00 GMT-5"],
    [
      "id",
      "long",
      "1 November 2026 pukul 01.00 GMT-4 – 02.00 GMT-5",
      "1 November 2026 pukul 01.00 GMT-4–02.00 GMT-5",
    ],
    ["ja", "long", "2026年11月1日 01:00 GMT-4～02:00 GMT-5"],
    ["ko", "long", "2026년 11월 1일 01:00 GMT-4 ~ 02:00 GMT-5"],
    [
      "ru",
      "long",
      "1 ноября 2026 г. в 01:00 GMT-4 – 02:00 GMT-5",
      "1 ноября 2026 г. в 01:00 GMT-4 — 02:00 GMT-5",
    ],
    ["es", "long", "1 de noviembre de 2026 a las 01:00 GMT-4 – 02:00 GMT-5"],
    [
      "vi",
      "long",
      "lúc 01:00 GMT-4 1 tháng 11, 2026 – 02:00 GMT-5",
      "lúc 01:00 GMT-4 1 tháng 11 2026 – 02:00 GMT-5",
    ],
  ];
  it.each(
    cases.map(
      ([locale, month, node24, node26]) => [locale, month, node24, node26 ?? node24] as const,
    ),
  )("%s, %s month: writes the date once", (locale, month, expected, expectedNode26) => {
    const range = formatDateRange(locale, start, end, {
      ...options,
      month,
      separator: (mark) => mark.replace("-", "–"),
    });
    expect(plain(range)).toBeOneOf([expected, expectedNode26]);
  });

  it("keeps the date on both ends when they fall on different days", () => {
    const range = formatDateRange("en", start, Date.UTC(2026, 10, 2, 7), {
      ...options,
      month: "short",
      separator: " – ",
    });
    expect(plain(range)).toBe("Nov 1, 2026, 01:00 GMT-4 – Nov 2, 2026, 02:00 GMT-5");
  });

  it("leaves a time-only range as it was", () => {
    const { day: _day, year: _year, ...timeOnly } = options;
    expect(plain(formatDateRange("en", start, end, { ...timeOnly, separator: " – " }))).toBe(
      "01:00 GMT-4 – 02:00 GMT-5",
    );
  });
});
