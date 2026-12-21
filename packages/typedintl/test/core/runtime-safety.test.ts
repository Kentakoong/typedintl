import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createIntl,
  defineI18n,
  type MissingTranslationEvent,
  type ParamKind,
  simpleSyntax,
  type StrictParams,
  type SyntaxAdapter,
} from "../../src/core/index.js";
import { createErrorResolver, structuredCodeAdapter } from "../../src/errors/index.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";
import { icuSyntax } from "../../src/syntax/icu/index.js";
import { createTestIntl } from "../../src/testing/index.js";

/** `t` called with values the types would reject, as data from an API arrives. */
const call = (intl: { readonly t: unknown }, key: string, params?: unknown): unknown =>
  typeof intl.t === "function" ? Reflect.apply(intl.t, undefined, [key, params]) : undefined;

/** An instance over one message `m`, recording its events, with `console.warn` silenced. */
function single(syntax: SyntaxAdapter, template: string, strictParams?: StrictParams) {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const events: MissingTranslationEvent[] = [];
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: { m: template } },
    syntax,
    strictParams,
    onMissing: (event) => {
      events.push(event);
    },
  });
  return { intl, events, warn };
}

/** The check's verdict for one call: `"ok"`, or the reason and the expected kind it reported. */
function verdict(syntax: SyntaxAdapter, template: string, params: Record<string, unknown>) {
  const { intl, events } = single(syntax, template);
  call(intl, "m", params);
  const found = events.find(
    (event) => event.reason === "invalid-param" || event.reason === "missing-params",
  );
  if (found === undefined) return "ok";
  return found.reason === "invalid-param" ? `invalid:${found.expected}` : "missing";
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const fn = (): string => "x";
const kinds: readonly (readonly [string, SyntaxAdapter, string, unknown, string])[] = [
  // ICU plain arguments: a string, number or Date; no object, function or boolean.
  ["ICU plain arg, string", icuSyntax, "{x}", "Ada", "ok"],
  ["ICU plain arg, number", icuSyntax, "{x}", 3, "ok"],
  ["ICU plain arg, Date (rendered as a date)", icuSyntax, "{x}", new Date(0), "ok"],
  ["ICU plain arg, object", icuSyntax, "{x}", { name: "Ada" }, "invalid:value"],
  ["ICU plain arg, array", icuSyntax, "{x}", ["a"], "invalid:value"],
  ["ICU plain arg, function", icuSyntax, "{x}", fn, "invalid:value"],
  ["ICU plain arg, boolean", icuSyntax, "{x}", true, "invalid:value"],
  ["ICU plain arg, NaN", icuSyntax, "{x}", Number.NaN, "invalid:value"],
  ["ICU plain arg, undefined", icuSyntax, "{x}", undefined, "missing"],
  ["ICU plain arg, null", icuSyntax, "{x}", null, "missing"],
  // plural, selectordinal and number: a number, a bigint or a numeric string.
  ["plural, number", icuSyntax, "{x, plural, one {#} other {#}}", 2, "ok"],
  ["plural, numeric string", icuSyntax, "{x, plural, one {#} other {#}}", "2", "ok"],
  ["plural, bigint", icuSyntax, "{x, plural, one {#} other {#}}", 2n, "ok"],
  ["plural, word", icuSyntax, "{x, plural, one {#} other {#}}", "two", "invalid:number"],
  ["plural, NaN", icuSyntax, "{x, plural, one {#} other {#}}", Number.NaN, "invalid:number"],
  ["plural, null", icuSyntax, "{x, plural, one {#} other {#}}", null, "missing"],
  ["selectordinal, number", icuSyntax, "{x, selectordinal, one {#st} other {#th}}", 1, "ok"],
  [
    "selectordinal, numeric string",
    icuSyntax,
    "{x, selectordinal, one {#st} other {#th}}",
    "1",
    "ok",
  ],
  [
    "selectordinal, word",
    icuSyntax,
    "{x, selectordinal, one {#st} other {#th}}",
    "first",
    "invalid:number",
  ],
  ["number, number", icuSyntax, "{x, number}", 1.5, "ok"],
  ["number, object", icuSyntax, "{x, number}", {}, "invalid:number"],
  // date and time: a valid Date, a number or a date string.
  ["date, Date", icuSyntax, "{x, date, short}", new Date(0), "ok"],
  ["date, number", icuSyntax, "{x, date, short}", 0, "ok"],
  ["date, date string", icuSyntax, "{x, date, short}", "2026-01-01", "ok"],
  ["date, other string", icuSyntax, "{x, date, short}", "soon", "invalid:date"],
  ["date, invalid Date", icuSyntax, "{x, date, short}", new Date(Number.NaN), "invalid:date"],
  ["date, NaN", icuSyntax, "{x, date, short}", Number.NaN, "invalid:date"],
  ["time, Date", icuSyntax, "{x, time, short}", new Date(0), "ok"],
  ["time, other string", icuSyntax, "{x, time, short}", "noon", "invalid:date"],
  // select: a string, number or boolean.
  ["select, string", icuSyntax, "{x, select, a {A} other {O}}", "a", "ok"],
  ["select, number", icuSyntax, "{x, select, a {A} other {O}}", 1, "ok"],
  ["select, boolean", icuSyntax, "{x, select, true {A} other {O}}", true, "ok"],
  ["select, bigint", icuSyntax, "{x, select, 1 {A} other {O}}", 1n, "ok"],
  ["select, object", icuSyntax, "{x, select, a {A} other {O}}", { a: 1 }, "invalid:select"],
  ["select, undefined", icuSyntax, "{x, select, a {A} other {O}}", undefined, "missing"],
  // Tags: a renderer.
  ["ICU tag, function", icuSyntax, "<x>hi</x>", fn, "ok"],
  ["ICU tag, string", icuSyntax, "<x>hi</x>", "b", "invalid:tag"],
  // The default syntax: a string or number.
  ["simple syntax, string", simpleSyntax, "Hi {x}", "Ada", "ok"],
  ["simple syntax, object", simpleSyntax, "Hi {x}", {}, "invalid:text"],
  ["simple syntax, Date (not rendered)", simpleSyntax, "Hi {x}", new Date(0), "invalid:text"],
  ["simple syntax, missing", simpleSyntax, "Hi {x}", undefined, "missing"],
  ["simple syntax, {{x}} names no param", simpleSyntax, "Hi {{x}}", undefined, "ok"],
  ["simple syntax tag, string", simpleSyntax, "<x>hi</x>", "b", "invalid:tag"],
  ["simple syntax unclosed tag", simpleSyntax, "a <x> b", undefined, "ok"],
  // i18next.
  ["i18next, string", i18nextSyntax, "Hi {{x}}", "Ada", "ok"],
  ["i18next, object", i18nextSyntax, "Hi {{x}}", {}, "invalid:text"],
  ["i18next datetime, string", i18nextSyntax, "{{x, datetime}}", "2026-01-01", "ok"],
  ["i18next datetime, Date", i18nextSyntax, "{{x, datetime}}", new Date(0), "ok"],
  ["i18next datetime, object", i18nextSyntax, "{{x, datetime}}", {}, "invalid:value"],
];

describe("strictParams: the development param check", () => {
  it.each(kinds)("%s", (_name, syntax, template, value, expected) => {
    expect(verdict(syntax, template, { x: value })).toBe(expected);
  });

  it("reports invalid-param with the param and the kind it needs, and still renders", () => {
    const { intl, events } = single(icuSyntax, "{n, plural, one {# item} other {# items}}");
    expect(call(intl, "m", { n: "three" })).toBe("# items");
    const expected: ParamKind = "number";
    expect(events).toEqual([
      { locale: "en", key: "m", reason: "invalid-param", param: "n", expected },
    ]);
  });

  it("reports an absent param once, though the ICU adapter reports it too", () => {
    const { intl, events } = single(icuSyntax, "Hi {name}");
    expect(call(intl, "m", {})).toBe("Hi {name}");
    expect(events).toEqual([{ locale: "en", key: "m", reason: "missing-params", param: "name" }]);
  });

  it("warns once per message, naming the key and kinds but never the value", () => {
    const { intl, warn } = single(icuSyntax, "{n, number}");
    call(intl, "m", { n: "secret@example.com" });
    call(intl, "m", { n: "secret@example.com" });
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain('t("m") in "en"');
    expect(message).toContain('"n" needs a number (or a numeric string), got a string');
    expect(message).not.toContain("secret");
  });

  it("is silent for valid params", () => {
    const { intl, events, warn } = single(
      icuSyntax,
      "{n, plural, one {#} other {#}} {d, date} {g, select, a {A} other {O}} {s} <b>x</b>",
    );
    call(intl, "m", { n: 1, d: new Date(0), g: "a", s: "x", b: fn });
    expect(events).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("prints a number passed to a plain placeholder, though the types ask for a string", () => {
    const onMissing = vi.fn<() => void>();
    const options = { defaultLocale: "en", strictParams: "throw", onMissing } as const;
    const simple = createIntl({ ...options, locales: { en: { m: "Page {n}" } as const } });
    // @ts-expect-error -- the types take a string; the run-time check and the output take a number
    expect(simple.t("m", { n: 1234 })).toBe("Page 1234");
    const icu = createIntl({
      ...options,
      locales: { en: { m: "Page {n}" } as const },
      syntax: icuSyntax,
    });
    // @ts-expect-error -- the same in ICU, which formats it as {n, number} does
    expect(icu.t("m", { n: 1234 })).toBe("Page 1,234");
    const i18next = createIntl({
      ...options,
      locales: { en: { m: "Page {{n}}" } as const },
      syntax: i18nextSyntax,
    });
    // @ts-expect-error -- and as it is in i18next style
    expect(i18next.t("m", { n: 1234 })).toBe("Page 1234");
    expect(onMissing).not.toHaveBeenCalled();
  });

  it('throws a TypeError under strictParams: "throw", after reporting', () => {
    const { intl, events } = single(icuSyntax, "{n, number}", "throw");
    expect(() => call(intl, "m", { n: {} })).toThrow(TypeError);
    expect(() => call(intl, "m", { n: {} })).toThrow(
      '"n" needs a number (or a numeric string), got an object',
    );
    expect(events[0]).toMatchObject({ reason: "invalid-param", param: "n" });
    expect(call(intl, "m", { n: 1 })).toBe("1");
  });

  it("checks nothing under strictParams: false", () => {
    const { intl, events, warn } = single(icuSyntax, "{n, number}", false);
    call(intl, "m", { n: {} });
    expect(events.filter((event) => event.reason === "invalid-param")).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns with no onMissing at all", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const intl = createIntl({ defaultLocale: "en", locales: { en: { m: "Hi {name}" } } });
    expect(call(intl, "m", { name: { first: "Ada" } })).toBe("Hi {name}");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("checks t.list() items and the fallback locale's template", () => {
    const { intl, events } = single(icuSyntax, "{n, number}");
    const fallback = createIntl({
      defaultLocale: "en",
      locales: { en: { m: "{n, number}", list: ["{n, number}"] }, fr: {} },
      locale: "fr",
      syntax: icuSyntax,
      onMissing: (event) => {
        events.push(event);
      },
    });
    call(intl, "m", { n: 1 });
    call(fallback, "m", { n: "x" });
    const list: unknown = Reflect.get(fallback.t, "list");
    expect(
      typeof list === "function" && Reflect.apply(list, undefined, ["list", { n: "y" }]),
    ).toEqual(["NaN"]);
    expect(events.filter((event) => event.reason === "invalid-param")).toMatchObject([
      { key: "m", param: "n" },
      { key: "list.0", param: "n" },
    ]);
  });

  it("reaches createTestIntl (which throws by default) and defineI18n", () => {
    const test = createTestIntl({ locales: { en: { m: "{n, number}" } }, syntax: icuSyntax });
    expect(() => call(test, "m", { n: "one" })).toThrow(TypeError);
    expect(test.missing).toMatchObject([{ reason: "invalid-param", param: "n" }]);
    const lenient = createTestIntl({
      locales: { en: { m: "{n, number}" } },
      syntax: icuSyntax,
      strictParams: "warn",
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(call(lenient, "m", { n: "one" })).toBe("NaN");

    const i18n = defineI18n({
      messages: { m: "{n, number}" },
      syntax: icuSyntax,
      strictParams: "throw",
    });
    expect(() => call(i18n.intl, "m", { n: "one" })).toThrow(TypeError);
  });

  it("leaves the error resolver's own param handling alone (it reports what an API left out)", () => {
    const intl = createTestIntl({
      locales: {
        en: { errors: { validation: { min: "At least {min} characters" }, unknown: "Oops" } },
      },
      strictParams: "throw",
    });
    const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });
    const [field] = resolver.resolveFields({
      code: "validation.failed",
      fields: [{ path: ["name"], code: "validation.min" }],
    });
    expect(field?.message).toBe("Oops");
    expect(intl.missing).toEqual([
      { locale: "en", key: "errors.validation.min", reason: "missing-params" },
    ]);
  });

  it("takes null params through t(), t.list(), t.map() and t.match()", () => {
    const events: MissingTranslationEvent[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { a: "A {x}", l: ["one {x}"], o: { f: "F" }, c: "C", "c.y": "Y {x}" } },
      onMissing: (event) => {
        events.push(event);
      },
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    /** `t.<name>(...args)`, untyped. */
    const invoke = (name: string, ...args: unknown[]): unknown => {
      const method: unknown = Reflect.get(intl.t, name);
      return typeof method === "function" ? Reflect.apply(method, undefined, args) : undefined;
    };
    expect(call(intl, "a", null)).toBe("A {x}");
    expect(invoke("list", "l", null)).toEqual(["one {x}"]);
    expect(invoke("map", "o", null)).toEqual({ f: "F" });
    expect(invoke("match", "c", "y", null)).toBe("Y {x}");
    expect(events.map((event) => [event.key, event.reason, event.param])).toEqual([
      ["a", "missing-params", "x"],
      ["l.0", "missing-params", "x"],
      ["c.y", "missing-params", "x"],
    ]);
  });

  it("reports under the template's locale, once along the fallback chain", () => {
    const events: MissingTranslationEvent[] = [];
    const intl = createIntl({
      defaultLocale: "en",
      // fr's `m` cannot be read: en's is checked. fr's `d` is read and checked, then fails to
      // format (a date string no date): en's is not checked again.
      locales: {
        en: { m: "{n, number}", only: "{n, number}", d: "{d, date, short}" },
        fr: { m: "{n, number", d: "{d, date, short}" },
      },
      locale: "fr",
      syntax: icuSyntax,
      onMissing: (event) => {
        events.push(event);
      },
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(call(intl, "only", { n: "x" })).toBe("NaN");
    expect(call(intl, "m", { n: "x" })).toBe("NaN");
    expect(call(intl, "d", { d: "soon" })).toBe("d");
    const invalid = events.filter((event) => event.reason === "invalid-param");
    expect(invalid.map((event) => [event.key, event.locale])).toEqual([
      ["only", "en"],
      ["m", "en"],
      ["d", "fr"],
    ]);
  });

  it("t.list() tries the main language for an item that fails, before nothing", () => {
    vi.stubEnv("NODE_ENV", "production");
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { l: ["{n, number} a", "b"] }, fr: { l: ["{n, number", "B"] } },
      locale: "fr",
      syntax: icuSyntax,
    });
    const list: unknown = Reflect.get(intl.t, "list");
    expect(typeof list === "function" && Reflect.apply(list, undefined, ["l", { n: 1 }])).toEqual([
      "1 a",
      "B",
    ]);
  });

  it('is off in production, even under strictParams: "throw"', () => {
    vi.stubEnv("NODE_ENV", "production");
    const { intl, events, warn } = single(icuSyntax, "{n, number}", "throw");
    expect(() => call(intl, "m", { n: {} })).not.toThrow();
    expect(events.filter((event) => event.reason === "invalid-param")).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });
});

/** An instance in "fr" that lacks every message, with the main language "en". */
function app(missing?: "key" | "empty") {
  const events: MissingTranslationEvent[] = [];
  const intl = createIntl({
    defaultLocale: "en",
    locales: { en: { only: "Main", nested: { a: "A" } }, fr: {} },
    locale: "fr",
    missing,
    onMissing: (event) => {
      events.push(event);
    },
  });
  return { intl, events };
}

describe("the default missing: the key in development, never a raw key in production", () => {
  const locales = { en: { only: "Main {name}" }, fr: {} } as const;

  it("shows the key outside production (Vitest runs with NODE_ENV=test)", () => {
    const { intl, events } = app();
    expect(call(intl, "gone.key")).toBe("gone.key");
    expect(events).toEqual([{ locale: "fr", key: "gone.key" }]);
  });

  it('uses the main language\'s text in production, and "" without it, still reporting', () => {
    vi.stubEnv("NODE_ENV", "production");
    const { intl, events } = app();
    expect(call(intl, "only")).toBe("Main");
    expect(call(intl, "gone.key")).toBe("");
    expect(call(intl, "nested")).toBe("");
    expect(events).toEqual([
      { locale: "fr", key: "only", fallbackLocale: "en" },
      { locale: "fr", key: "gone.key" },
      { locale: "fr", key: "nested" },
    ]);
  });

  it("keeps exactly what an app set, in production too", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(call(app("key").intl, "gone.key")).toBe("gone.key");
    const custom = createIntl({
      defaultLocale: "en",
      locales,
      missing: (event) => `[${event.key}]`,
    });
    expect(call(custom, "gone.key")).toBe("[gone.key]");
    vi.stubEnv("NODE_ENV", "development");
    expect(call(app("empty").intl, "gone.key")).toBe("");
  });

  it("applies to t.match() and defineI18n", () => {
    vi.stubEnv("NODE_ENV", "production");
    const i18n = defineI18n({ messages: { a: "A" } });
    expect(call(i18n.intl, "gone")).toBe("");
    const match: unknown = Reflect.get(i18n.intl.t, "match");
    expect(typeof match === "function" && Reflect.apply(match, undefined, ["gone", "x"])).toBe("");
  });
});
