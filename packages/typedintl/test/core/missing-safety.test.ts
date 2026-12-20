import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createIntl,
  createMissingReporter,
  defineI18n,
  type DroppedMissingReports,
  type MissingReport,
  type MissingTranslationEvent,
} from "../../src/core/index.js";
import { createICUSyntax } from "../../src/syntax/icu/index.js";

/** `t(key)` (or `t[member](key)`) for a key outside the catalog's type. */
const call = (t: unknown, key: string, member?: string): unknown => {
  const fn: unknown = member === undefined || typeof t !== "function" ? t : Reflect.get(t, member);
  if (typeof fn !== "function") throw new TypeError("not a translator");
  return Reflect.apply(fn, t, [key]);
};

const event = (detail: Partial<MissingTranslationEvent> = {}): MissingTranslationEvent => ({
  locale: "th",
  key: "home.title",
  ...detail,
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a throwing onMissing", () => {
  it("never reaches t(), and is logged once", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const intl = createIntl({
      defaultLocale: "en",
      locale: "th",
      locales: { en: { hello: "Hello", only: "Only en" }, th: { hello: "สวัสดี" } },
      onMissing: () => {
        throw new Error("sink down");
      },
    });
    expect(intl.t("hello")).toBe("สวัสดี");
    expect(intl.t("only")).toBe("Only en");
    expect(call(intl.t, "absent")).toBe("absent");
    expect(call(intl.t, "absent", "list")).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("onMissing threw");
  });

  it("never reaches t() on a format error or a missing argument", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { broken: "{n, plural, one {", count: "{n, number} items" } },
      syntax: createICUSyntax(),
      onMissing: () => {
        throw new TypeError("sink down");
      },
    });
    expect(call(intl.t, "broken")).toBe("broken");
    expect(() => call(intl.t, "count")).not.toThrow();
  });

  it("is contained for defineI18n too", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const i18n = defineI18n({
      locales: ["en"],
      messages: { hello: "Hello" },
      onMissing: () => {
        throw new Error("sink down");
      },
    });
    expect(call(i18n.intl.t, "absent")).toBe("absent");
  });
});

describe("logging a throwing handler", () => {
  it("logs each distinct error once, and at most 10 in all", async () => {
    vi.resetModules();
    const fresh = await import("../../src/core/index.js");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let thrown = "first";
    const intl = fresh.createIntl({
      defaultLocale: "en",
      locales: { en: {} },
      onMissing: () => {
        throw new Error(thrown);
      },
    });
    call(intl.t, "a");
    call(intl.t, "b");
    expect(error).toHaveBeenCalledTimes(1);
    thrown = "second";
    call(intl.t, "c");
    expect(error).toHaveBeenCalledTimes(2);
    for (let index = 0; index < 20; index++) {
      thrown = `error ${index}`;
      call(intl.t, "d");
    }
    expect(error).toHaveBeenCalledTimes(10);
  });
});

describe("a throwing missing function", () => {
  it('answers "" in production, as the default would', () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: {} },
      missing: () => {
        throw new Error("no fallback in production");
      },
    });
    expect(call(intl.t, "a.b")).toBe("");
  });

  it("answers the key outside production, and is logged once", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: {} },
      missing: () => {
        throw new Error("no fallback");
      },
    });
    expect(call(intl.t, "a.b")).toBe("a.b");
    expect(call(intl.t, "c")).toBe("c");
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("missing threw");
  });
});

describe("createMissingReporter", () => {
  it("sends each miss once per window, as a flat report", () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const reports: (MissingReport | DroppedMissingReports)[] = [];
    const report = createMissingReporter({
      sink: (entry) => {
        reports.push(entry);
      },
      dedupeMs: 1000,
    });
    report(event());
    report(event());
    report(event({ fallbackLocale: "en" }));
    report(event({ reason: "missing-params", param: "name" }));
    report(event({ reason: "not-loaded", namespace: "home" }));
    expect(reports).toEqual([
      { reason: "missing", key: "home.title", locale: "th" },
      { reason: "fallback", key: "home.title", locale: "th", fallbackLocale: "en" },
      { reason: "missing-params", key: "home.title", locale: "th", param: "name" },
      { reason: "not-loaded", key: "home.title", locale: "th", namespace: "home" },
    ]);
    vi.advanceTimersByTime(1000);
    report(event());
    expect(reports).toHaveLength(5);
  });

  it("sends at most `max` per window, then one count of what it dropped", () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const sink = vi.fn<(report: MissingReport | DroppedMissingReports) => void>();
    const report = createMissingReporter({ sink, max: 3, dedupeMs: 1000 });
    for (let index = 0; index < 100; index++) report(event({ key: `key.${index}` }));
    report(event({ key: "key.0" }));
    expect(sink).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(1000);
    report(event({ key: "key.99" }));
    expect(sink.mock.calls.slice(3).map(([entry]) => entry)).toEqual([
      { reason: "dropped", count: 97 },
      { reason: "missing", key: "key.99", locale: "th" },
    ]);
    vi.advanceTimersByTime(1000);
    report(event({ key: "key.98" }));
    // Nothing was dropped in the last window: no count.
    expect(sink).toHaveBeenCalledTimes(6);
  });

  it("keeps a window of at least one second, so dedupeMs: 0 keeps the cap", () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const sink = vi.fn<(report: MissingReport | DroppedMissingReports) => void>();
    const report = createMissingReporter({ sink, max: 2, dedupeMs: 0 });
    for (let index = 0; index < 10; index++) report(event({ key: `key.${index}` }));
    expect(sink).toHaveBeenCalledTimes(2);
    const nan = createMissingReporter({ sink, max: 1, dedupeMs: Number.NaN });
    nan(event());
    nan(event({ key: "other" }));
    expect(sink).toHaveBeenCalledTimes(3);
  });

  it("counts windows on the monotonic clock, not the system time", () => {
    vi.useFakeTimers({ toFake: ["performance", "Date"] });
    const sink = vi.fn<(report: MissingReport | DroppedMissingReports) => void>();
    const report = createMissingReporter({ sink, dedupeMs: 1000 });
    report(event());
    vi.setSystemTime(Date.now() + 10 * 3_600_000);
    report(event());
    expect(sink).toHaveBeenCalledTimes(1);
  });

  it("sends an error's name, never its message, and bounds long strings", () => {
    const sink = vi.fn<(report: MissingReport | DroppedMissingReports) => void>();
    const report = createMissingReporter({ sink });
    report(event({ reason: "format-error", error: new TypeError("value secret@example.com") }));
    report(event({ key: "x".repeat(5000) }));
    expect(sink.mock.calls[0]?.[0]).toEqual({
      reason: "format-error",
      key: "home.title",
      locale: "th",
      error: "TypeError",
    });
    expect(sink.mock.calls[1]?.[0]).toHaveProperty("key", "x".repeat(200));
  });

  it("never throws, whatever the sink does", () => {
    const report = createMissingReporter({
      sink: () => {
        throw new Error("down");
      },
    });
    expect(() => {
      report(event());
    }).not.toThrow();
  });

  it("logs with console.warn by default, through onMissing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: {} },
      onMissing: createMissingReporter(),
    });
    call(intl.t, "absent");
    call(intl.t, "absent");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({ reason: "missing", key: "absent", locale: "en" });
  });
});
