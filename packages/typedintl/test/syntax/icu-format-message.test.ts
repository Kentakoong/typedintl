import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultWords, defineMessages } from "../../src/core/index.js";
import { formatMessage, parseICU } from "../../src/syntax/icu/index.js";
import * as precompiled from "../../src/syntax/icu/precompiled/index.js";
import { ICU_COMPILED_VERSION, registerCompiled } from "../../src/syntax/icu/runtime/index.js";

const bold = (children: unknown): string => `<b>${String(children)}</b>`;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** A message and values known only at run time: typed as plain strings and records. */
const fill = (message: string, values: Readonly<Record<string, unknown>> | undefined): string =>
  formatMessage(message, values, "en");

describe("formatMessage", () => {
  it("formats plurals, selects, numbers and quoting in one locale", () => {
    const cart = "{count, plural, =0 {No items} one {# item} other {# items}} in {name}'s cart";
    expect(formatMessage(cart, { count: 0, name: "Ada" }, "en")).toBe("No items in Ada's cart");
    expect(formatMessage(cart, { count: 1, name: "Ada" }, "en")).toBe("1 item in Ada's cart");
    expect(formatMessage(cart, { count: 1200, name: "Ada" }, "de")).toBe(
      "1.200 items in Ada's cart",
    );
    expect(formatMessage("'{literal}' {n, number, percent}", { n: 0.5 }, "en")).toBe(
      "{literal} 50%",
    );
    expect(
      formatMessage("{role, select, admin {Admin} other {User}}", { role: "admin" }, "en"),
    ).toBe("Admin");
    expect(formatMessage("Plain text", undefined, "th")).toBe("Plain text");
  });

  it("uses the locale's plural rules and the time zone", () => {
    const ordinal = "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
    expect(formatMessage(ordinal, { n: 22 }, "en")).toBe("22nd");
    const day = "{d, date, ::yyyyMMdd}";
    const at = Date.UTC(2026, 0, 1, 23, 30);
    expect(formatMessage(day, { d: at }, "en", { timeZone: "UTC" })).toBe("01/01/2026");
    expect(formatMessage(day, { d: at }, "en", { timeZone: "Asia/Bangkok" })).toBe("01/02/2026");
  });

  it("renders tags through renderers, as text", () => {
    expect(
      formatMessage(
        "Read <b>the terms</b>",
        { b: (children: unknown) => `**${String(children)}**` },
        "en",
      ),
    ).toBe("Read **the terms**");
    expect(formatMessage("Read <b>the terms</b>", { b: () => ({ not: "text" }) }, "en")).toBe(
      "Read ",
    );
  });

  it("escapes values on request, for HTML strings", () => {
    expect(
      formatMessage(
        "Hi {name}, <b>{n, number}</b>",
        { name: `<a href="x">'&`, n: 2, b: bold },
        "en",
        {
          escape: true,
        },
      ),
    ).toBe("Hi &lt;a href=&quot;x&quot;&gt;&#39;&amp;, <b>2</b>");
    expect(formatMessage("Hi {name}", { name: "<i>" }, "en")).toBe("Hi <i>");
  });

  it("never throws: a malformed message comes back as it is", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken: string = "{n, plural, one {";
    expect(formatMessage(broken, { n: 1 }, "en")).toBe(broken);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("warns only outside production", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("NODE_ENV", "production");
    const broken: string = "{n, plural, one {";
    expect(formatMessage(broken, { n: 1 }, "en")).toBe(broken);
    expect(warn).not.toHaveBeenCalled();
    vi.stubEnv("NODE_ENV", "development");
    expect(formatMessage(broken, { n: 1 }, "en")).toBe(broken);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("formats the words of a namespace outside any instance", () => {
    const errors = defineMessages({ fatal: "{count, plural, one {# error} other {# errors}}" });
    const words = defaultWords(errors);
    expect(formatMessage(words.fatal, { count: 3 }, "en")).toBe("3 errors");
  });

  it("formats compiled messages under the precompiled entry", () => {
    const template = "Compiled {count, plural, one {# file} other {# files}}";
    registerCompiled({ [template]: parseICU(template).ir }, ICU_COMPILED_VERSION);
    expect(precompiled.formatMessage(template, { count: 2 }, "en")).toBe("Compiled 2 files");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(precompiled.formatMessage("Not compiled {n, number}", { n: 1 }, "en")).toBe(
      "Not compiled {n, number}",
    );
    expect(String(warn.mock.calls[0]?.[0])).toContain("not a compiled catalog message");
  });

  describe("filling named parts for text outside an instance", () => {
    it("leaves a part with no value as written", () => {
      expect(fill("Hi {name}, see {link}", { name: "Ada" })).toBe("Hi Ada, see {link}");
      expect(fill("Hi {name}", undefined)).toBe("Hi {name}");
      expect(fill("Hi {name}", { name: undefined })).toBe("Hi {name}");
      expect(fill("Hi {name}", { name: null })).toBe("Hi {name}");
    });

    it("prints a value as sent and never reads it as a part", () => {
      expect(fill("Hi {name} ({other})", { name: "{other} {name}", other: "X" })).toBe(
        "Hi {other} {name} (X)",
      );
    });

    it("counts only a value's own names, never an inherited one", () => {
      const inherited: Readonly<Record<string, unknown>> = {
        __proto__: { name: "from the prototype" },
      };
      expect(fill("{constructor} {toString} {__proto__} {hasOwnProperty}", {})).toBe(
        "{constructor} {toString} {__proto__} {hasOwnProperty}",
      );
      expect(fill("Hi {name}", inherited)).toBe("Hi {name}");
      expect(fill("Hi {name}", { name: "Ada" })).toBe("Hi Ada");
    });
  });
});
