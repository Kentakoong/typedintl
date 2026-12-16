import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mapIssueToCode, toRegistryJson, validateRegistry } from "../../src/errors/index.js";
import { getLocaleInfo } from "../../src/seo/index.js";
import { ICUSyntaxError, icuSyntax, parseICU } from "../../src/syntax/icu/index.js";

function captureSyntaxError(fn: () => unknown): ICUSyntaxError {
  try {
    fn();
  } catch (err) {
    if (!(err instanceof ICUSyntaxError)) {
      throw new TypeError("Expected ICUSyntaxError", { cause: err });
    }
    return err;
  }
  throw new Error("Expected error to be thrown");
}

const br = (): string => "[br]";

const nest = (depth: number): string => `${"<a>".repeat(depth)}x${"</a>".repeat(depth)}`;

const messages = (registry: unknown): string[] =>
  validateRegistry(registry).map((issue) => issue.message);

const registry = (extensions: string): unknown =>
  JSON.parse(
    `{"name":"a","version":"1.0.0","domains":["auth"],"codes":{"auth.x":{"status":400}},"extensions":${extensions}}`,
  );

const paths = (extensions: string): string[] =>
  validateRegistry(registry(extensions)).map((issue) => issue.path);

const valibot = (type: string, requirement: unknown, input: unknown): unknown => ({
  kind: "validation",
  type,
  requirement,
  input,
});

const DEPTH_MESSAGE = "Maximum ICU nesting depth (32) exceeded";

describe("ICU: self-closing tags with whitespace", () => {
  it("calls the handler for `<br />` as for `<br/>`", () => {
    expect(icuSyntax.format("<br />", { br }, "en")).toBe("[br]");
    expect(icuSyntax.format("a <br /> b", { br }, "en")).toBe("a [br] b");
    expect(icuSyntax.format("a <br\n/> b", { br }, "en")).toBe("a [br] b");
    expect(icuSyntax.format("a <br/> b", { br }, "en")).toBe("a [br] b");
  });

  it("lists the tag and marks it self-closing in the IR", () => {
    expect(parseICU("<br />").tags).toEqual(["br"]);
    expect(parseICU("a <br /> b <b>c</b>").tags).toEqual(["br", "b"]);
    expect(parseICU("a <br /> b").ir).toEqual({
      parts: [
        { type: "text", value: "a " },
        { type: "tag", name: "br", selfClosing: true, children: [] },
        { type: "text", value: " b" },
      ],
      meta: { hasMarkup: true },
    });
  });

  it("keeps quoted markup as text", () => {
    expect(parseICU("a '<br />' b").tags).toEqual([]);
    expect(icuSyntax.format("a '<br />' b", { br }, "en")).toBe("a <br /> b");
    expect(icuSyntax.format("a '<br/>' b", { br }, "en")).toBe("a <br/> b");
  });
});

describe("ICU: case names that can never be selected", () => {
  it.each(["__proto__", "constructor", "prototype"])("rejects a select case named %s", (name) => {
    const source = `{g, select, ${name} {x} other {they}}`;
    const error = captureSyntaxError(() => parseICU(source));
    expect(error.message).toContain(`"${name}" cannot be used as a select case`);
    expect(error.offset).toBeGreaterThan(0);
  });

  it("rejects such a plural case, also nested", () => {
    expect(
      captureSyntaxError(() => parseICU("{n, plural, constructor {x} other {#}}")).message,
    ).toContain('"constructor" cannot be used as a plural case');
    expect(() =>
      parseICU("<b>{n, plural, other {{g, select, prototype {x} other {y}}}}</b>"),
    ).toThrow(ICUSyntaxError);
  });

  it("still falls back to `other` for such a value", () => {
    expect(
      icuSyntax.format("{g, select, male {he} other {they}}", { g: "constructor" }, "en"),
    ).toBe("they");
  });
});

describe("ICU: tag nesting counts toward the depth cap", () => {
  it("rejects deep tag nesting in the pre-check, at the offending tag", () => {
    const error = captureSyntaxError(() => parseICU(nest(5000)));
    expect(error.message).toContain(DEPTH_MESSAGE);
    expect(error.offset).toBe(32 * "<a>".length);
    expect(captureSyntaxError(() => parseICU(nest(33))).offset).toBe(32 * "<a>".length);
  });

  it("rejects unclosed deep nesting with the depth error", () => {
    expect(captureSyntaxError(() => parseICU("<a>".repeat(5000))).message).toContain(DEPTH_MESSAGE);
  });

  it("counts tags and braces together", () => {
    const source = `${"<a>".repeat(20)}${"{g, select, other {".repeat(7)}x${"}}".repeat(7)}${"</a>".repeat(20)}`;
    expect(captureSyntaxError(() => parseICU(source)).message).toContain(DEPTH_MESSAGE);
  });

  it("accepts nesting up to the cap, and any number of siblings", () => {
    expect(parseICU(nest(32)).tags).toEqual(["a"]);
    expect(parseICU("<a>x</a>".repeat(200)).tags).toEqual(["a"]);
    expect(parseICU("<br/>".repeat(200)).tags).toEqual(["br"]);
    expect(parseICU("<br />".repeat(200)).tags).toEqual(["br"]);
    expect(parseICU("1 < 2 ".repeat(200)).tags).toEqual([]);
    expect(parseICU("'<a>'".repeat(200)).tags).toEqual([]);
  });

  it("stays linear on many unterminated tag starts", () => {
    const source = "<a ".repeat(200_000);
    const start = performance.now();
    expect(() => parseICU(source)).toThrow(ICUSyntaxError);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("registry: identifier length cap", () => {
  const base = { name: "a", version: "1.0.0", domains: ["auth"] };
  const ok = "a".repeat(64);
  const long = "a".repeat(65);
  it("accepts identifiers of 64 characters", () => {
    expect(
      validateRegistry({
        name: "a",
        version: "1.0.0",
        domains: [ok],
        enums: { [ok]: [ok] },
        codes: {
          [`${ok}.${ok}.${ok}.${ok}`]: {
            status: 400,
            params: {
              [ok]: { type: "list", of: { type: "object", fields: { [ok]: { type: "string" } } } },
            },
          },
        },
      }),
    ).toEqual([]);
  });

  it("rejects longer param names, field names, enum names and values, domains and segments", () => {
    const code = (params: unknown): unknown => ({
      ...base,
      codes: { "auth.x": { status: 400, params } },
    });
    expect(messages(code({ [long]: { type: "string" } }))).toEqual([
      "param names must match ^[A-Za-z_][A-Za-z0-9_]{0,63}$",
    ]);
    expect(
      messages(
        code({
          rows: { type: "list", of: { type: "object", fields: { [long]: { type: "string" } } } },
        }),
      ),
    ).toEqual(["field names must match ^[A-Za-z_][A-Za-z0-9_]{0,63}$"]);
    const codes = { "auth.x": { status: 400 } };
    expect(messages({ ...base, codes, enums: { [long]: ["x"] } })).toEqual([
      "enum name must match ^[a-z][a-z0-9_]{0,63}$",
    ]);
    expect(messages({ ...base, codes, enums: { unit: [long] } })).toEqual([
      `value "${long}" must match ^[A-Za-z0-9][A-Za-z0-9_]{0,63}$`,
    ]);
    expect(messages({ ...base, domains: ["auth", long], codes })).toEqual([
      "domain id must match ^[a-z][a-z0-9_]{0,63}$",
    ]);
    expect(messages({ ...base, codes: { [`auth.${long}`]: { status: 400 } } })).toEqual([
      "code must match ^[a-z][a-z0-9_]{0,63}(\\.[a-z][a-z0-9_]{0,63}){1,3}$ (2 to 4 segments)",
    ]);
    expect(
      messages({ ...base, codes, retired: [{ code: `auth.${long}` }] }).some((message) =>
        message.endsWith("is not a valid code"),
      ),
    ).toBe(true);
  });

  it("the JSON Schema has the same cap", async () => {
    const { readFileSync } = await import("node:fs");
    const json: unknown = JSON.parse(
      readFileSync(new URL("../../schema/errors-registry-1.json", import.meta.url), "utf8"),
    );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the file is a JSON Schema document
    const schema = z.fromJSONSchema(json as Parameters<typeof z.fromJSONSchema>[0]);
    const codes = { "auth.x": { status: 400 } };
    expect(schema.safeParse({ ...base, codes, enums: { [ok]: [ok] } }).success).toBe(true);
    expect(schema.safeParse({ ...base, codes, enums: { [long]: ["x"] } }).success).toBe(false);
    expect(schema.safeParse({ ...base, codes, enums: { unit: [long] } }).success).toBe(false);
    expect(schema.safeParse({ ...base, domains: [long], codes }).success).toBe(false);
    expect(
      schema.safeParse({ ...base, codes: { [`auth.${long}`]: { status: 400 } } }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...base,
        codes: { "auth.x": { status: 400, params: { [long]: { type: "string" } } } },
      }).success,
    ).toBe(false);
  });
});

describe("registry: unsafe keys under extensions", () => {
  it("rejects __proto__, constructor and prototype at any depth", () => {
    expect(paths('{"__proto__":{"polluted":true}}')).toEqual(["extensions.__proto__"]);
    expect(paths('{"x-a":{"constructor":1}}')).toEqual(["extensions.x-a.constructor"]);
    expect(paths('{"x-a":[{"b":{"prototype":{}}}]}')).toEqual(["extensions.x-a.0.b.prototype"]);
    expect(validateRegistry(registry('{"x-a":{"constructor":1}}'))[0]?.message).toBe(
      "__proto__, constructor and prototype cannot be used as names",
    );
  });

  it("accepts other vendor fields, and deep nesting without overflowing", () => {
    expect(paths('{"x-a":{"b":[1,"constructor",null,{"c":true}]}}')).toEqual([]);
    const depth = 50_000;
    let deep: Record<string, unknown> = { constructor: 1 };
    for (let level = 0; level < depth; level++) deep = { a: deep };
    const issues = validateRegistry({
      name: "a",
      version: "1.0.0",
      domains: ["auth"],
      codes: { "auth.x": { status: 400 } },
      extensions: deep,
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path.endsWith(".a.constructor")).toBe(true);
  });

  it("keeps the canonical JSON of a valid registry unchanged", () => {
    const valid = registry('{"x-b":{"z":1,"a":[2]}}');
    expect(validateRegistry(valid)).toEqual([]);
    expect(toRegistryJson(valid)).toMatchObject({ extensions: { "x-b": { a: [2], z: 1 } } });
  });
});

describe("getLocaleInfo: tags Intl.Locale rejects", () => {
  it("reads `_` separators as `-`", () => {
    expect(getLocaleInfo("ar_EG")).toEqual({ lang: "ar-EG", dir: "rtl" });
    expect(getLocaleInfo("ar_1994")).toEqual({ lang: "ar-1994", dir: "rtl" });
    expect(getLocaleInfo("he_IL_1996")).toEqual({ lang: "he-IL-1996", dir: "rtl" });
    expect(getLocaleInfo("en_US")).toEqual({ lang: "en-US", dir: "ltr" });
    expect(getLocaleInfo("az_arab")).toEqual({ lang: "az-Arab", dir: "rtl" });
  });

  it("takes a script only from four letters after the language", () => {
    // Not valid for `Intl.Locale` (a doubled separator), so the lenient fallback answers.
    expect(getLocaleInfo("ar--1994")).toEqual({ lang: "ar--1994", dir: "rtl" });
    expect(getLocaleInfo("he__IL__1996")).toEqual({ lang: "he--IL--1996", dir: "rtl" });
    expect(getLocaleInfo("ar--Latn")).toEqual({ lang: "ar--Latn", dir: "ltr" });
    expect(getLocaleInfo("en--arab")).toEqual({ lang: "en--arab", dir: "rtl" });
    // A four-letter first part is the language, not a script.
    expect(getLocaleInfo("arab--x")).toEqual({ lang: "arab--x", dir: "ltr" });
  });

  it("returns an empty lang for anything that is not a tag", () => {
    expect(getLocaleInfo('x" onload="a')).toEqual({ lang: "", dir: "ltr" });
    expect(getLocaleInfo('ar"><script>')).toEqual({ lang: "", dir: "ltr" });
    expect(getLocaleInfo("")).toEqual({ lang: "", dir: "ltr" });
  });
});

describe("mapIssueToCode: Valibot length units and far dates", () => {
  it("uses items for arrays and characters for strings", () => {
    expect(mapIssueToCode(valibot("min_length", 2, []))).toEqual({
      code: "validation.min_length",
      params: { min: 2, unit: "items" },
    });
    expect(mapIssueToCode(valibot("max_length", 1, ["a", "b"]))).toEqual({
      code: "validation.max_length",
      params: { max: 1, unit: "items" },
    });
    expect(mapIssueToCode(valibot("length", 3, [1]))).toEqual({
      code: "validation.length",
      params: { length: 3, unit: "items" },
    });
    expect(mapIssueToCode(valibot("min_length", 2, "a"))).toEqual({
      code: "validation.min_length",
      params: { min: 2, unit: "characters" },
    });
  });

  it("maps a date bound RFC 3339 cannot write to a range format", () => {
    const range = { code: "validation.format", params: { format: "range" } };
    const far = new Date(8.64e15);
    expect(mapIssueToCode({ code: "too_big", origin: "date", maximum: far.getTime() })).toEqual(
      range,
    );
    expect(mapIssueToCode({ code: "too_small", origin: "date", minimum: -8.64e15 })).toEqual(range);
    expect(
      mapIssueToCode({ code: "too_small", origin: "date", minimum: Date.UTC(10_000, 0, 1) }),
    ).toEqual(range);
    expect(mapIssueToCode(valibot("max_value", far, new Date(0)))).toEqual(range);
    expect(
      mapIssueToCode({ code: "too_big", origin: "date", maximum: Date.UTC(9999, 11, 31) }),
    ).toEqual({ code: "validation.max_date", params: { max: "9999-12-31T00:00:00Z" } });
    expect(
      mapIssueToCode({
        code: "too_small",
        origin: "date",
        minimum: new Date("0000-01-01T00:00:00Z").getTime() - 1,
      }),
    ).toEqual(range);
    expect(
      mapIssueToCode({
        code: "too_small",
        origin: "date",
        minimum: new Date("0000-01-01T00:00:00Z").getTime(),
      }),
    ).toEqual({ code: "validation.min_date", params: { min: "0000-01-01T00:00:00Z" } });
  });
});
