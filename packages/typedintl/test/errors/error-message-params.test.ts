import { describe, expect, it } from "vitest";
import { createIntl } from "../../src/core/index.js";
import {
  createErrorClient,
  defineErrors,
  p,
  type ErrorClientIssue,
  type ErrorParamFormatters,
} from "../../src/errors/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";

const apiErrors = defineErrors({
  name: "school-api",
  version: "1.0.0",
  domains: ["trial", "template", "upload", "lock"],
  enums: { reason: ["expired", "used"], step: ["about", "payment"] },
  codes: {
    "trial.unavailable": { status: 422, params: { reason: p.enum("reason") } },
    "template.in_use": {
      status: 409,
      params: { courses: p.list(p.string()), hidden: p.boolean() },
    },
    "template.steps": { status: 422, params: { steps: p.list(p.enum("step")) } },
    "template.step": { status: 422, params: { step: p.enum("step") } },
    "template.counted": {
      status: 422,
      params: { items: p.list(p.string()), itemsCount: p.integer() },
    },
    "upload.slow": { status: 429, params: { wait: p.durationSeconds(), size: p.bytes() } },
    "lock.until": { status: 423, params: { until: p.datetime(), on: p.date() } },
  },
});

const generic = {
  client: { message: "Check and try again." },
  server: { message: "Server trouble." },
  network: { message: "Offline." },
};

const messages = {
  en: {
    errors: {
      trial: {
        unavailable: {
          message:
            "{reason, select, expired {Your trial has ended.} used {You used your trial.} other {The trial is unavailable.}}",
          title: "No trial",
        },
      },
      template: {
        in_use: {
          message:
            "{courses} {coursesCount, plural, one {uses} other {use}} this{hidden, select, true { and more} other {}}.",
        },
        steps: { message: "Finish {steps} first." },
        step: { message: "Finish the {step} step first.", title: "Steps missing" },
        counted: { message: "{itemsCount} of {items}." },
      },
      upload: { slow: { message: "Wait {wait} before sending {size} again." } },
      lock: { until: { message: "Locked until {until} (from {on})." } },
      enums: { step: { about: "About" } },
      generic,
      support: "Error ID: {id}",
    },
  },
  th: {
    errors: {
      lock: { until: { message: "ล็อกถึง {until} (ตั้งแต่ {on})" } },
      upload: { slow: { message: "รอ {wait} แล้วส่ง {size} ใหม่" } },
      generic,
      support: "รหัส {id}",
    },
  },
  ja: {
    errors: {
      lock: { until: { message: "{until} までロック ({on} から)" } },
      generic,
      support: "ID {id}",
    },
  },
} as const;

function client(
  options: {
    readonly locale?: "en" | "th" | "ja";
    readonly formatters?: ErrorParamFormatters;
    readonly onIssue?: (issue: ErrorClientIssue) => void;
  } = {},
) {
  const intl = createIntl({
    defaultLocale: "en",
    locale: options.locale ?? "en",
    locales: messages,
    syntax: icuSyntax,
  });
  return createErrorClient(apiErrors, {
    intl,
    // A list, so the catalog is not type-checked: it leaves the `payment` label out.
    namespace: ["errors"],
    timeZone: "Asia/Bangkok",
    formatters: options.formatters,
    onIssue: options.onIssue,
  });
}

/** Newer CLDR data (Node 26) writes Thai times as "16:00 น."; the assertions read the older form. */
const thaiTimeMark = (text: string): string => text.replaceAll(/(?<=\d) น\./gu, "");

const show = (errors: ReturnType<typeof client>, code: string, params: object): string =>
  errors.message(errors.from({ code, status: 422, params }));

describe("an enum param a message selects on", () => {
  it("reaches the select as its wire value, with no label", () => {
    const errors = client();
    expect(show(errors, "trial.unavailable", { reason: "expired" })).toBe("Your trial has ended.");
    expect(show(errors, "trial.unavailable", { reason: "used" })).toBe("You used your trial.");
  });

  it("reaches other for a value the registry does not know, instead of dropping the message", () => {
    const issues: ErrorClientIssue[] = [];
    const errors = client({
      onIssue: (issue) => {
        issues.push(issue);
      },
    });
    expect(show(errors, "trial.unavailable", { reason: "new_reason" })).toBe(
      "The trial is unavailable.",
    );
    expect(issues).toContainEqual(
      expect.objectContaining({ kind: "unknown-enum-value", value: "new_reason" }),
    );
  });

  it("is printed as its label when the message prints it, and falls back without one", () => {
    const errors = client();
    expect(show(errors, "template.step", { step: "about" })).toBe("Finish the About step first.");
    // An unknown value without a label or `_other` is never shown as wire text.
    expect(show(errors, "template.step", { step: "refund" })).toBe("Steps missing");
    expect(show(errors, "template.steps", { steps: ["about"] })).toBe("Finish About first.");
    expect(show(errors, "template.steps", { steps: ["about", "refund"] })).toBe(
      "Check and try again.",
    );
  });
});

describe("the count of a list param", () => {
  it("is {<list>Count} in messages", () => {
    const errors = client();
    expect(show(errors, "template.in_use", { courses: ["A", "B"], hidden: false })).toBe(
      "A and B use this.",
    );
    expect(show(errors, "template.in_use", { courses: ["A"], hidden: true })).toBe(
      "A uses this and more.",
    );
  });

  it("gives way to a declared param of that name", () => {
    const errors = client();
    expect(show(errors, "template.counted", { items: ["a", "b"], itemsCount: 7 })).toBe(
      "7 of a and b.",
    );
  });
});

describe("param formatters", () => {
  const lock = { until: "2026-10-18T09:00:00Z", on: "2026-10-18" };

  it("write dates in the locale's own calendar", () => {
    expect(show(client(), "lock.until", lock)).toBe(
      "Locked until Oct 18, 2026, 4:00 PM (from Oct 18, 2026).",
    );
    expect(thaiTimeMark(show(client({ locale: "th" }), "lock.until", lock))).toBe(
      "ล็อกถึง 18 ต.ค. 2569 16:00 (ตั้งแต่ 18 ต.ค. 2569)",
    );
    expect(show(client({ locale: "ja" }), "lock.until", lock)).toBe(
      "2026/10/18 16:00 までロック (2026/10/18 から)",
    );
  });

  it("can be replaced per param type, with the locale and time zone", () => {
    const seen: unknown[] = [];
    const formatters: ErrorParamFormatters = {
      datetime: (value, { locale, timeZone }) => {
        seen.push([value, locale, timeZone]);
        return new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
          timeZone,
        }).format(new Date(value));
      },
      date: (value) => `day ${value}`,
      duration_seconds: (seconds, { locale }) =>
        locale === "th" ? `${Math.round(seconds / 60)} นาที` : `${Math.round(seconds / 60)}m`,
      bytes: (size) => `${size} B`,
    };
    expect(show(client({ formatters }), "lock.until", lock)).toBe(
      "Locked until Oct 18, 2026, 16:00 (from day 2026-10-18).",
    );
    expect(thaiTimeMark(show(client({ formatters, locale: "th" }), "lock.until", lock))).toBe(
      "ล็อกถึง 18 ต.ค. 2569 16:00 (ตั้งแต่ day 2026-10-18)",
    );
    expect(show(client({ formatters, locale: "ja" }), "lock.until", lock)).toBe(
      "2026年10月18日 16:00 までロック (day 2026-10-18 から)",
    );
    expect(seen[0]).toEqual(["2026-10-18T09:00:00Z", "en", "Asia/Bangkok"]);
    expect(show(client({ formatters }), "upload.slow", { wait: 90, size: 10 })).toBe(
      "Wait 2m before sending 10 B again.",
    );
    expect(show(client({ formatters, locale: "th" }), "upload.slow", { wait: 90, size: 10 })).toBe(
      "รอ 2 นาที แล้วส่ง 10 B ใหม่",
    );
  });

  it("fall back to the built-in one when a replacement throws or returns no string", () => {
    const formatters = {
      duration_seconds: () => {
        throw new Error("boom");
      },
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A formatter that breaks its type.
      bytes: (() => undefined) as unknown as (size: number) => string,
    } satisfies ErrorParamFormatters;
    expect(show(client({ formatters }), "upload.slow", { wait: 90, size: 1536 })).toBe(
      "Wait 1 min, 30 sec before sending 1.5 kB again.",
    );
  });

  it("join list items with the list replacement", () => {
    const errors = client({ formatters: { list: (items) => items.join(" / ") } });
    expect(show(errors, "template.in_use", { courses: ["A", "B"], hidden: false })).toBe(
      "A / B use this.",
    );
  });
});
