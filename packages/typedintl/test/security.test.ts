import { mergeObj } from "@typedintl/shared";
import { describe, expect, it, vi } from "vitest";
import { createIntl } from "../src/core/index.js";
import { simpleSyntax } from "../src/core/syntax.js";
import { coerceParams } from "../src/errors/utils.js";
import { typedResolver } from "../src/forms/index.js";
import { defineLocalizedRoutes } from "../src/seo/index.js";
import { createLocaleMiddleware } from "../src/server/index.js";
import { i18nextSyntax } from "../src/syntax/i18next/index.js";
import { ICUSyntaxError, icuSyntax, parseICU } from "../src/syntax/icu/index.js";

describe("security hardening regressions", () => {
  it("blocks prototype pollution across mergeObj, createIntl overrides, and typedResolver", async () => {
    const evilJson = JSON.parse(
      '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"ok":"safe"}',
    ) as Record<string, unknown>;

    const merged = mergeObj({ nested: { a: 1 } }, evilJson);
    expect(merged["ok"]).toBe("safe");
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["polluted2"]).toBeUndefined();

    const intl = createIntl({
      defaultLocale: "en",
      fallbackLocale: "en",
      locales: { en: { hello: "Hello" }, fr: evilJson as { hello?: string } },
      load: async () => evilJson as { hello?: string },
    });
    await intl.setLocale("fr");
    expect(intl.t("hello")).toBe("Hello");
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();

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
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["polluted2"]).toBeUndefined();
  });

  it("blocks prototype property leakage and gadget invocation in lookups and formatters", () => {
    const onMissing = vi.fn();
    const intl = createIntl({
      defaultLocale: "en",
      locales: { en: { greeting: "Hi {name}" } },
      onMissing,
    });
    expect(intl.t("toString" as never)).toBe("");
    expect(intl.t("constructor.name" as never)).toBe("");
    expect(onMissing).toHaveBeenCalledTimes(2);

    const valueOfSpy = vi.spyOn(Object.prototype, "valueOf");
    expect(simpleSyntax.format("{toString} <valueOf>hi</valueOf>", {}, "en")).toBe("{toString} hi");
    expect(icuSyntax.format("{toString} <constructor>hi</constructor>", {}, "en")).toBe(
      "{toString} hi",
    );
    expect(i18nextSyntax().format("{{toString}}", {}, "en")).toBe("{{toString}}");
    expect(valueOfSpy).not.toHaveBeenCalled();
    valueOfSpy.mockRestore();

    const raw = JSON.parse(
      '{"__proto__":{"x":1},"constructor":"bad","prototype":"bad2","count":"42"}',
    );
    expect(coerceParams(raw)).toEqual({ count: 42 });
  });

  it("rejects deeply nested ICU templates with ICUSyntaxError instead of overflowing the stack", () => {
    const deep = "{a, select, other {".repeat(60) + "x" + "}}".repeat(60);
    expect(() => parseICU(deep)).toThrow(ICUSyntaxError);
  });

  it("evaluates malformed simpleSyntax markup in linear time (no ReDoS)", () => {
    const payload = "<a".repeat(25_000) + ">text";
    const start = performance.now();
    const out = simpleSyntax.format(payload, {}, "en");
    const elapsedMs = performance.now() - start;
    expect(typeof out).toBe("string");
    expect(elapsedMs).toBeLessThan(150);
  });

  it("strips extra leading slashes and backslashes to prevent open redirects in localized routes", () => {
    const routes = defineLocalizedRoutes({
      locales: ["en", "fr"] as const,
      defaultLocale: "en",
      prefixMode: "as-needed",
      pathnames: { "/": "/" },
    });

    for (const malicious of ["//evil.com", "///evil.com", "/\\evil.com", "  //evil.com/path "]) {
      const fr = routes.withLocale(malicious, "fr");
      const en = routes.withLocale(malicious, "en");
      const stripped = routes.withoutLocale(malicious);
      expect(fr.startsWith("//")).toBe(false);
      expect(en.startsWith("//")).toBe(false);
      expect(stripped.startsWith("//")).toBe(false);
    }
  });

  it("rejects CRLF and RFC 6265 invalid cookie names/paths via `cookie` in createLocaleMiddleware", async () => {
    const badName = createLocaleMiddleware({
      locales: ["en", "fr"] as const,
      defaultLocale: "en",
      setCookie: { name: "bad\r\nX-Injected: 1" },
    });
    await expect(
      badName(new Request("https://example.com/fr"), () => new Response("ok")),
    ).rejects.toThrow(TypeError);

    const badPath = createLocaleMiddleware({
      locales: ["en", "fr"] as const,
      defaultLocale: "en",
      setCookie: { name: "locale", path: "/\r\nX-Injected: 1" },
    });
    await expect(
      badPath(new Request("https://example.com/fr"), () => new Response("ok")),
    ).rejects.toThrow(TypeError);
  });
});
