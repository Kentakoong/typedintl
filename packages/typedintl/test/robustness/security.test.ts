import { isObj, mergeObj } from "@typedintl/shared";
import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../../src/core/index.js";
import { simpleSyntax } from "../../src/core/syntax.js";
import { copyParams } from "../../src/errors/utils.js";
import { typedResolver } from "../../src/forms/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { createLocaleMiddleware } from "../../src/server/index.js";
import { i18nextSyntax } from "../../src/syntax/i18next/index.js";
import { ICUSyntaxError, icuSyntax, parseICU } from "../../src/syntax/icu/index.js";

function parseJsonObj(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (!isObj(parsed)) throw new Error("Expected JSON object");
  return parsed;
}

function callTranslation(fn: (key: never) => string, key: string): string {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberate invalid key runtime lookup test
  return fn(key as never);
}

/**
 * CPU time (µs) this process spends formatting `size` repetitions of an unclosed tag with the
 * simple syntax. CPU time, not wall-clock time: other test workers competing for cores do not
 * inflate it.
 */
function cpuTime(size: number): number {
  const payload = "<a".repeat(size) + ">text";
  const start = process.cpuUsage();
  const out = simpleSyntax.format(payload, {}, "en");
  const used = process.cpuUsage(start);
  expect(typeof out).toBe("string");
  return used.user + used.system;
}

describe("security hardening regressions", () => {
  it("blocks prototype pollution across mergeObj, createIntl overrides, and typedResolver", async () => {
    const evilJson = parseJsonObj(
      '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"ok":"safe"}',
    );

    const merged = mergeObj({ nested: { a: 1 } }, evilJson);
    expect(merged["ok"]).toBe("safe");
    expect(Reflect.get({}, "polluted")).toBeUndefined();
    expect(Reflect.get({}, "polluted2")).toBeUndefined();

    const evilLocale: { hello?: string } & Record<string, unknown> = evilJson;
    const intl = createIntl({
      defaultLocale: "en",
      fallbackLocale: "en",
      locales: { en: { hello: "Hello" }, fr: evilLocale },
      load: () => Promise.resolve(evilLocale),
    });
    await intl.setLocale("fr");
    expect(intl.t("hello")).toBe("Hello");
    expect(Reflect.get({}, "polluted")).toBeUndefined();

    const resolver = typedResolver({
      "~standard": {
        version: 1,
        vendor: "test",
        validate: () => ({
          issues: [
            { path: ["__proto__", "polluted"], message: "bad" },
            { path: ["constructor", "prototype", "polluted2"], message: "bad2" },
            { path: ["email"], message: "required" },
          ],
        }),
      },
    });
    const out = await resolver({});
    expect(out.errors["email"]).toBeDefined();
    expect(Reflect.get({}, "polluted")).toBeUndefined();
    expect(Reflect.get({}, "polluted2")).toBeUndefined();
  });

  it("blocks prototype property leakage and gadget invocation in lookups and formatters", () => {
    const onMissing = vi.fn<() => void>();
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { greeting: "Hi {name}" } },
      onMissing,
    });
    // Misses return the key itself (default `missing: "key"`), never a prototype member.
    expect(callTranslation(intl.t, "toString")).toBe("toString");
    expect(callTranslation(intl.t, "constructor.name")).toBe("constructor.name");
    expect(callTranslation(intl.t, "__proto__")).toBe("__proto__");
    expect(intl.has("toString")).toBe(false);
    expect(intl.has("constructor.name")).toBe(false);
    expect(onMissing).toHaveBeenCalledTimes(3);

    const valueOfSpy = vi.spyOn(Object.prototype, "valueOf");
    expect(simpleSyntax.format("{toString} <valueOf>hi</valueOf>", {}, "en")).toBe("{toString} hi");
    expect(icuSyntax.format("{toString} <constructor>hi</constructor>", {}, "en")).toBe(
      "{toString} hi",
    );
    expect(i18nextSyntax().format("{{toString}}", {}, "en")).toBe("{{toString}}");
    expect(valueOfSpy).not.toHaveBeenCalled();
    valueOfSpy.mockRestore();

    const raw: unknown = JSON.parse(
      '{"__proto__":{"x":1},"constructor":"bad","prototype":"bad2","count":"42"}',
    );
    expect(copyParams(raw)).toEqual({ count: "42" });
  });

  it("reads own catalog keys named constructor/prototype without leaking prototype members", () => {
    const intl = createIntl({
      defaultLocale: "en",
      locales: {
        en: { constructor: "Builder", prototype: "Draft", tool: { constructor: "Wrench" } },
      },
    });
    expect(intl.t("constructor")).toBe("Builder");
    expect(intl.t("prototype")).toBe("Draft");
    expect(intl.t("tool.constructor")).toBe("Wrench");
    expect(intl.has("constructor")).toBe(true);
    // Without such keys, the same lookups still miss instead of reaching Object.prototype.
    expect(callTranslation(intl.t, "toString")).toBe("toString");
    expect(callTranslation(intl.t, "constructor.name")).toBe("constructor.name");
    expect(callTranslation(intl.t, "tool.toString")).toBe("tool.toString");
  });

  it("rejects deeply nested ICU templates with ICUSyntaxError instead of overflowing the stack", () => {
    const deep = "{a, select, other {".repeat(60) + "x" + "}}".repeat(60);
    expect(() => parseICU(deep)).toThrow(ICUSyntaxError);
  });

  it("evaluates malformed simpleSyntax markup in linear time (no ReDoS)", () => {
    // Compare growth instead of absolute time so the check holds on loaded CI machines: 4x the
    // input should cost about 4x the time; a quadratic scan would cost ~16x. Small and large runs
    // alternate so both see the same machine load, and the best of five drops outliers.
    cpuTime(25_000); // warm up the JIT
    let small = Number.POSITIVE_INFINITY;
    let large = Number.POSITIVE_INFINITY;
    for (let round = 0; round < 5; round++) {
      small = Math.min(small, cpuTime(50_000));
      large = Math.min(large, cpuTime(200_000));
    }
    expect(large / Math.max(small, 50)).toBeLessThan(9);
  });

  it("strips extra leading slashes and backslashes to prevent open redirects in localized routes", () => {
    const routes = defineLocalizedRoutes({
      locales: ["en", "fr"] as const,
      defaultLocale: "en",
      prefixMode: "as-needed",
      pathnames: { "/": "/" },
    });

    for (const malicious of ["//evil.com", "///evil.com", "/\\evil.com", "  //evil.com/path "]) {
      const fr = routes.withLocale.unsafe(malicious, "fr");
      const en = routes.withLocale.unsafe(malicious, "en");
      const stripped = routes.withoutLocale(malicious);
      expect(fr.startsWith("//")).toBe(false);
      expect(en.startsWith("//")).toBe(false);
      expect(stripped.startsWith("//")).toBe(false);
    }
  });

  it("rejects CRLF and RFC 6265 invalid cookie names/paths via `cookie` in createLocaleMiddleware", () => {
    // Rejected when the middleware is created, before any request.
    expect(() =>
      createLocaleMiddleware({
        locales: ["en", "fr"] as const,
        defaultLocale: "en",
        setCookie: { name: "bad\r\nX-Injected: 1" },
      }),
    ).toThrow(TypeError);
    expect(() =>
      createLocaleMiddleware({
        locales: ["en", "fr"] as const,
        defaultLocale: "en",
        setCookie: { name: "locale", path: "/\r\nX-Injected: 1" },
      }),
    ).toThrow(TypeError);
  });
});

describe("seo route hardening", () => {
  const base = "https://app.example";
  for (const prefixMode of ["as-needed", "never"] as const) {
    const routes = defineLocalizedRoutes({
      locales: ["en", "de"],
      defaultLocale: "en",
      prefixMode,
    });
    it(`never produces a cross-origin href (${prefixMode})`, () => {
      for (const input of ["/\t/evil.com", "\n//evil.com", "/\\evil.com", "\t\\\\evil.com"]) {
        const out = routes.withLocale(input, "en");
        expect(out.startsWith("//")).toBe(false);
        expect(out.startsWith("/\\")).toBe(false);
        expect(new URL(out, base).origin).toBe(base);
      }
    });
    it(`encodes route params (${prefixMode})`, () => {
      const out = routes.withLocale("/[page]", "en", { page: "\t/evil.com" });
      expect(new URL(out, base).origin).toBe(base);
      expect(out).toBe("/%09%2Fevil.com");
      expect(routes.withLocale("/[...slug]", "en", { slug: "a b/c?d" })).toBe("/a%20b/c%3Fd");
    });
  }

  it("throws on missing route params", () => {
    const routes = defineLocalizedRoutes({
      locales: ["en"],
      defaultLocale: "en",
      prefixMode: "never",
    });
    expect(() => routes.withLocale("/blog/[id]", "en", {})).toThrow(
      '[typedintl] Missing route param "id" for pattern "/blog/[id]"',
    );
    // Without params a path that is no route is a path (a request path), not a template.
    expect(routes.withLocale("/blog/[id]", "en")).toBe("/blog/[id]");
  });

  it("passes hash-only and query-only hrefs through", () => {
    const routes = defineLocalizedRoutes({
      locales: ["en", "de"],
      defaultLocale: "en",
      prefixMode: "always",
    });
    expect(routes.withLocale("#section", "de")).toBe("#section");
    expect(routes.withLocale("?a=1", "de")).toBe("?a=1");
  });
});
