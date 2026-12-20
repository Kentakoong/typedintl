import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createIntl, defineI18n } from "../../src/core/index.js";
import * as ServerNext from "../../src/providers/next/server.js";
import { IntlProvider, useTranslations } from "../../src/providers/react/index.js";
import { createICUSyntax } from "../../src/syntax/icu/index.js";
import { parseICU } from "../../src/syntax/icu/parser.js";
import { createICUSyntax as createPrecompiledSyntax } from "../../src/syntax/icu/precompiled/index.js";
import { ICU_COMPILED_VERSION, registerCompiled } from "../../src/syntax/icu/runtime/index.js";

/** 2026-01-02 23:30 UTC: already Jan 3 in Tokyo, still Jan 2 in New York. */
const instant = new Date(Date.UTC(2026, 0, 2, 23, 30));

const en = {
  bare: "{d}",
  date: "{d, date}",
  short: "{d, date, short}",
  time: "{d, time, short}",
  skeleton: "{d, date, ::yyyyMMMd}",
  named: "{d, date, utcDay}",
  pinned: "{d, date, tokyoDay}",
} as const;

const styles = {
  date: {
    utcDay: { day: "numeric" },
    tokyoDay: { day: "numeric", timeZone: "Asia/Tokyo" },
  },
} as const;

const keys = ["bare", "date", "short", "time", "skeleton", "named", "pinned"] as const;
const allIn = (intl: { t: (key: (typeof keys)[number], params: { d: Date }) => unknown }) =>
  keys.map((key) => intl.t(key, { d: instant }));

describe("ICU time zones", () => {
  it("applies the adapter's timeZone to defaults, presets, skeletons and named styles", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: createICUSyntax({ styles, timeZone: "Asia/Tokyo" }),
    });
    expect(allIn(intl)).toEqual([
      "1/3/2026",
      "Jan 3, 2026",
      "1/3/26",
      "8:30 AM",
      "Jan 3, 2026",
      "3",
      "3",
    ]);
  });

  it("lets createIntl({ timeZone }) override it per instance, sharing one adapter", () => {
    const syntax = createICUSyntax({ styles, timeZone: "Asia/Tokyo" });
    const ny = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax,
      timeZone: "America/New_York",
    });
    const tokyo = createIntl({ defaultLocale: "en", locales: { en }, syntax });
    // A named style's own timeZone wins.
    expect(allIn(ny)).toEqual([
      "1/2/2026",
      "Jan 2, 2026",
      "1/2/26",
      "6:30 PM",
      "Jan 2, 2026",
      "2",
      "3",
    ]);
    expect(tokyo.t("short", { d: instant })).toBe("1/3/26");
    expect(ny.t("short", { d: instant })).toBe("1/2/26");
  });

  it("applies the instance time zone to precompiled messages", () => {
    const messages = Object.fromEntries(
      Object.values(en).map((template) => [template, parseICU(template).ir]),
    );
    registerCompiled(messages, ICU_COMPILED_VERSION);
    const syntax = createPrecompiledSyntax({ styles });
    const intl = createIntl({ defaultLocale: "en", locales: { en }, syntax, timeZone: "UTC" });
    expect(intl.t("time", { d: instant })).toBe("11:30 PM");
  });

  it("reports an invalid time zone as a format error", () => {
    const events: unknown[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en },
      syntax: createICUSyntax(),
      timeZone: "Not/AZone",
      onMissing: (event) => {
        events.push(event.reason);
      },
    });
    expect(intl.t("date", { d: instant })).toBe("date");
    expect(events).toContain("format-error");
  });

  it("threads timeZone through defineI18n, IntlProvider and createNextIntl", async () => {
    const syntax = createICUSyntax();
    const i18n = defineI18n({
      config: { locales: ["en"], syntax: "icu" },
      messages: en,
      syntax,
      timeZone: "UTC",
    });
    expect(i18n.intl.t("time", { d: instant })).toBe("11:30 PM");

    function Time() {
      const t = useTranslations();
      return createElement("p", null, t("time", { d: instant }));
    }
    const html = (timeZone?: string) =>
      renderToString(
        createElement(IntlProvider, { intl: i18n.intl, timeZone }, createElement(Time)),
      );
    expect(html()).toBe("<p>11:30 PM</p>");
    expect(html("Asia/Tokyo")).toBe("<p>8:30 AM</p>");
    expect(html("")).toBe("<p>11:30 PM</p>");

    const next = ServerNext.createNextIntl(i18n, { timeZone: "Asia/Bangkok" });
    const t = await next.getTranslations({ locale: "en" });
    expect(t("time", { d: instant })).toBe("6:30 AM");
  });
});
