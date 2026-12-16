import { describe, expect, it } from "vitest";
import {
  applyVaryHeader,
  canonicalizeLocale,
  createLocaleMiddleware,
  createVaryHeader,
  detectLocale,
  detectLocaleDetails,
  getRequestLocale,
  isValidLocale,
  parseAcceptLanguage,
  runWithLocale,
} from "../../src/server/index.js";

const respond = (): Promise<Response> => Promise.resolve(new Response("ok"));

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const letter = (n: number): string => String.fromCodePoint(97 + (Math.trunc(n) % 26));

function pickAtMod(items: readonly string[], idx: number): string {
  const item = items[idx % items.length];
  if (item === undefined) throw new Error("Expected non-empty locale pool");
  return item;
}

describe("@typedintl/core/server", () => {
  describe("canonicalizeLocale & isValidLocale", () => {
    it("normalizes valid BCP-47 tags to canonical casing", () => {
      expect(canonicalizeLocale("en-us")).toBe("en-US");
      expect(canonicalizeLocale("zh-hant-tw")).toBe("zh-Hant-TW");
      expect(canonicalizeLocale("iw")).toBe("he");
      expect(canonicalizeLocale("FR")).toBe("fr");
    });

    it("rejects tags longer than 64 characters before canonicalizing them", () => {
      // 64 characters: `en-x-` then private-use subtags.
      const atCap = `en-x-${"abcdefg-".repeat(7)}abc`;
      expect(atCap).toHaveLength(64);
      expect(canonicalizeLocale(atCap)).toBe(atCap);
      // Distinct 10 KB private-use tags each used to be canonicalized and cached.
      const hostile = `en-x-${"abcdefgh-".repeat(1100)}z`;
      expect(canonicalizeLocale(hostile)).toBeUndefined();
      expect(canonicalizeLocale(`${atCap}d`)).toBeUndefined();
      expect(isValidLocale(hostile)).toBe(false);
    });

    it("validates BCP-47 tags and optional supportedLocales membership", () => {
      expect(isValidLocale("en-US")).toBe(true);
      expect(isValidLocale("en-us")).toBe(true);
      expect(isValidLocale("zh-Hant-TW")).toBe(true);

      expect(isValidLocale("")).toBe(false);
      expect(isValidLocale("*")).toBe(false);
      expect(isValidLocale("en_US")).toBe(false);
      expect(isValidLocale("123")).toBe(false);
      expect(isValidLocale("invalid!!")).toBe(false);
      expect(isValidLocale(null)).toBe(false);
      expect(isValidLocale(42)).toBe(false);

      const supported = ["en-US", "fr", "ja"] as const;
      expect(isValidLocale("en-US", supported)).toBe(true);
      expect(isValidLocale("fr", supported)).toBe(true);
      // Exact membership: the narrowed `"en-US" | "fr" | "ja"` type must match the runtime value.
      expect(isValidLocale("en-us", supported)).toBe(false);
      expect(isValidLocale("FR", supported)).toBe(false);
      expect(isValidLocale("en", supported)).toBe(false);
      expect(isValidLocale("de", supported)).toBe(false);
    });
  });

  describe("parseAcceptLanguage", () => {
    it("parses, canonicalizes, sorts by quality, and filters invalid entries", () => {
      expect(parseAcceptLanguage(null)).toEqual([]);
      expect(parseAcceptLanguage(undefined)).toEqual([]);
      expect(parseAcceptLanguage("")).toEqual([]);

      expect(parseAcceptLanguage("en-us;q=0.7, FR;Q=0.9, ja, *;q=0.5, de;q=0")).toEqual([
        { locale: "ja", quality: 1 },
        { locale: "fr", quality: 0.9 },
        { locale: "en-US", quality: 0.7 },
      ]);
    });

    it("ignores invalid quality factors and deduplicates canonical locales", () => {
      expect(
        parseAcceptLanguage("en-us;q=0.5, en-US;q=0.9, bad;q=1.5, fr;q=-0.2, de;q=abc, it;q=0.4"),
      ).toEqual([
        { locale: "en-US", quality: 0.9 },
        { locale: "it", quality: 0.4 },
      ]);
    });
  });

  describe("detectLocale", () => {
    const config = {
      locales: ["en-US", "fr", "ja", "es-ES"] as const,
      defaultLocale: "en-US" as const,
    };

    it("follows priority chain: preferred -> path -> cookie -> Accept-Language -> default", () => {
      const fullReq = new Request("https://example.com/fr/pricing", {
        headers: {
          cookie: "locale=ja",
          "accept-language": "es-ES,en-US;q=0.8",
        },
      });

      expect(detectLocaleDetails(fullReq, { ...config, preferred: "es-ES" })).toEqual({
        locale: "es-ES",
        source: "preferred",
      });

      expect(detectLocaleDetails(fullReq, config)).toEqual({
        locale: "fr",
        source: "path",
      });

      const cookieReq = new Request("https://example.com/pricing", {
        headers: {
          cookie: "session=abc; locale=ja",
          "accept-language": "es-ES,en-US;q=0.8",
        },
      });
      expect(detectLocaleDetails(cookieReq, config)).toEqual({
        locale: "ja",
        source: "cookie",
      });

      const acceptReq = new Request("https://example.com/pricing", {
        headers: {
          "accept-language": "de-DE;q=0.9, es;q=0.8",
        },
      });
      expect(detectLocaleDetails(acceptReq, config)).toEqual({
        locale: "es-ES",
        source: "accept-language",
      });

      const plainReq = new Request("https://example.com/pricing");
      expect(detectLocaleDetails(plainReq, config)).toEqual({
        locale: "en-US",
        source: "default",
      });
    });

    it("falls through when preferred or cookie values are invalid or unsupported", () => {
      const req = new Request("https://example.com/about", {
        headers: {
          cookie: "locale=invalid_tag",
          "accept-language": "fr-CA;q=0.9, en-US;q=0.5",
        },
      });

      expect(detectLocale(req, { ...config, preferred: "xx-UNKNOWN" })).toBe("fr");
    });

    it("handles canonical normalization in path, quoted/encoded cookies, and quality negotiation", () => {
      const pathReq = new Request("https://example.com/en-us/docs");
      expect(detectLocale(pathReq, config)).toBe("en-US");

      const quotedCookieReq = new Request("https://example.com/", {
        headers: { cookie: 'typedintl_locale="en%2Dus"' },
      });
      expect(
        detectLocale(quotedCookieReq, {
          ...config,
          cookieName: "typedintl_locale",
        }),
      ).toBe("en-US");

      const multiRegionConfig = {
        locales: ["en-GB", "en-US", "fr-FR"] as const,
        defaultLocale: "en-US" as const,
      };
      const req = new Request("https://example.com/", {
        headers: { "accept-language": "en-AU;q=0.9, en-GB;q=0.8" },
      });
      expect(detectLocale(req, multiRegionConfig)).toBe("en-GB");

      const reqPrimary = new Request("https://example.com/", {
        headers: { "accept-language": "en;q=0.9" },
      });
      expect(detectLocale(reqPrimary, multiRegionConfig)).toBe("en-US");
    });

    it("matches the path segment exactly, never by truncating it", () => {
      const headers = { cookie: "locale=ja" };
      expect(detectLocale(new Request("https://example.com/fr-route", { headers }), config)).toBe(
        "ja",
      );
      expect(detectLocale(new Request("https://example.com/en-route/x"), config)).toBe("en-US");
      expect(
        detectLocaleDetails(new Request("https://example.com/es-es/x", { headers }), config),
      ).toEqual({ locale: "es-ES", source: "path" });
    });

    it("respects ignorePath, ignoreCookie, and ignoreAcceptLanguage flags", () => {
      const req = new Request("https://example.com/fr/docs", {
        headers: {
          cookie: "locale=ja",
          "accept-language": "es-ES",
        },
      });
      expect(detectLocale(req, { ...config, ignorePath: true })).toBe("ja");
      expect(detectLocale(req, { ...config, ignorePath: true, ignoreCookie: true })).toBe("es-ES");
      expect(
        detectLocale(req, {
          ...config,
          ignorePath: true,
          ignoreCookie: true,
          ignoreAcceptLanguage: true,
        }),
      ).toBe("en-US");
    });

    it.each([
      ["zh-TW", ["zh-Hans", "zh-Hant", "en"], "en", "zh-Hant"],
      ["zh-TW", ["zh-Hans", "en"], "en", "en"],
      ["zh-TW", ["en", "zh-Hans"], "en", "en"],
      ["zh", ["zh-Hant", "zh-Hans", "en"], "en", "zh-Hans"],
      ["pt-BR", ["pt-PT", "en"], "en", "pt-PT"],
      ["pt-BR", ["pt-PT", "pt", "en"], "en", "pt"],
      ["en-GB", ["en-US", "fr"], "fr", "en-US"],
      ["sr-Latn", ["sr", "en"], "en", "en"],
      ["en-US-x-custom", ["en-US", "fr"], "fr", "en-US"],
    ] as const)(
      "negotiates %s against %j identically across preferred, cookie, and Accept-Language",
      (requested, locales, defaultLocale, expected) => {
        const matrixConfig = { locales, defaultLocale };
        const plain = new Request("https://example.com/");
        expect(detectLocale(plain, { ...matrixConfig, preferred: requested })).toBe(expected);
        const cookieReq = new Request("https://example.com/", {
          headers: { cookie: `locale=${requested}` },
        });
        expect(detectLocale(cookieReq, matrixConfig)).toBe(expected);
        const acceptReq = new Request("https://example.com/", {
          headers: { "accept-language": requested },
        });
        expect(detectLocale(acceptReq, matrixConfig)).toBe(expected);
      },
    );

    it("prefers an explicitly requested regional variant over a fuzzy same-language match", () => {
      const regional = { locales: ["pt-PT", "en-US", "en-GB"], defaultLocale: "en-US" } as const;
      const req = new Request("https://example.com/", {
        headers: { "accept-language": "pt-BR,pt;q=0.9,en-GB;q=0.8" },
      });
      expect(detectLocale(req, regional)).toBe("pt-PT");
      const enReq = new Request("https://example.com/", {
        headers: { "accept-language": "en-AU,fr;q=0.9,en-GB;q=0.5" },
      });
      expect(detectLocale(enReq, regional)).toBe("en-GB");
    });

    it("memoizes Accept-Language per locales array without leaking across defaultLocale", () => {
      const locales = ["en-US", "en-GB"] as const;
      const req = new Request("https://example.com/", { headers: { "accept-language": "en-AU" } });
      expect(detectLocale(req, { locales, defaultLocale: "en-US" })).toBe("en-US");
      expect(detectLocale(req, { locales, defaultLocale: "en-GB" })).toBe("en-GB");
      expect(detectLocale(req, { locales, defaultLocale: "en-US" })).toBe("en-US");
    });

    it("caps Accept-Language parsing at 4096 chars and 32 entries", () => {
      const tags = Array.from({ length: 700 }, (_, i) => `x${letter(i)}${letter(i / 26)}-ZZ`);
      expect(parseAcceptLanguage(tags.join(","))).toHaveLength(32);
      const late = `${"a".repeat(5000)},fr`;
      expect(parseAcceptLanguage(late)).toEqual([]);
      const req = new Request("https://example.com/", {
        headers: { "accept-language": [...tags, "fr"].join(",") },
      });
      expect(detectLocale(req, { locales: ["en", "fr"], defaultLocale: "en" })).toBe("en");
    });
  });

  describe("createVaryHeader & applyVaryHeader", () => {
    it("creates default and merged CDN-safe Vary header strings", () => {
      expect(createVaryHeader()).toBe("Accept-Language, Cookie");
      expect(createVaryHeader({ cookie: false })).toBe("Accept-Language");
      expect(createVaryHeader({ acceptLanguage: false })).toBe("Cookie");
      expect(
        createVaryHeader({
          existing: "Accept-Encoding, accept-language",
          extra: ["X-Locale", "cookie"],
        }),
      ).toBe("Accept-Encoding, accept-language, Cookie, X-Locale");
      expect(createVaryHeader({ existing: "*" })).toBe("*");
    });

    it("applies merged Vary header onto Headers instances", () => {
      const headers = new Headers({ Vary: "Accept-Encoding" });
      applyVaryHeader(headers);
      expect(headers.get("Vary")).toBe("Accept-Encoding, Accept-Language, Cookie");
    });
  });

  describe("AsyncLocalStorage request context & concurrency", () => {
    it("returns undefined outside runWithLocale and restores nested scopes", async () => {
      expect(getRequestLocale()).toBeUndefined();

      expect(runWithLocale("th", (locale) => locale)).toBe("th");
      const result = await runWithLocale("en-US", async () => {
        expect(getRequestLocale()).toBe("en-US");
        expect(getRequestLocale(["en-US", "fr"])).toBe("en-US");
        expect(getRequestLocale(["fr"])).toBeUndefined();
        await delay(1);
        const inner = await runWithLocale("fr", async () => {
          expect(getRequestLocale()).toBe("fr");
          await delay(1);
          return getRequestLocale();
        });
        expect(inner).toBe("fr");
        expect(getRequestLocale()).toBe("en-US");
        return getRequestLocale();
      });

      expect(result).toBe("en-US");
      expect(getRequestLocale()).toBeUndefined();
    });

    it("maintains zero cross-request leakage across 100 concurrent interleaved async requests", async () => {
      const locales = ["en-US", "fr", "ja", "ar-EG", "de-DE"] as const;

      const results = await Promise.all(
        Array.from({ length: 100 }, (_, i) => {
          const expected = pickAtMod(locales, i);
          const waitA = ((i * 7) % 13) + 1;
          const waitB = ((i * 11) % 9) + 1;

          return runWithLocale(expected, async () => {
            const before = getRequestLocale();
            await delay(waitA);
            const middle = getRequestLocale();
            await Promise.resolve();
            await delay(waitB);
            const after = getRequestLocale();
            return { expected, before, middle, after };
          });
        }),
      );

      expect(results).toHaveLength(100);
      for (const r of results) {
        expect(r.before).toBe(r.expected);
        expect(r.middle).toBe(r.expected);
        expect(r.after).toBe(r.expected);
      }
      expect(getRequestLocale()).toBeUndefined();
    });
  });

  describe("createLocaleMiddleware", () => {
    it("runs handler in request locale context and appends Vary header", async () => {
      const withLocale = createLocaleMiddleware({
        locales: ["en", "fr", "ja"] as const,
        defaultLocale: "en",
        headerName: "Content-Language",
        setCookie: { name: "locale", maxAge: 3600 },
      });

      const req = new Request("https://example.com/fr/pricing");
      const res = await withLocale(req, async (_r, locale) => {
        await delay(2);
        return new Response(`locale:${locale}:${getRequestLocale()}`, {
          headers: { Vary: "Accept-Encoding" },
        });
      });

      expect(await res.text()).toBe("locale:fr:fr");
      // The path named the locale, so the response does not depend on Cookie / Accept-Language.
      expect(res.headers.get("Vary")).toBe("Accept-Encoding");
      expect(res.headers.get("Content-Language")).toBe("fr");
      // Nor is it a preference to store: no cookie, and the response stays cacheable.
      expect(res.headers.get("Set-Cookie")).toBeNull();

      const negotiated = await withLocale(
        new Request("https://example.com/pricing", { headers: { "accept-language": "fr" } }),
        respond,
      );
      expect(negotiated.headers.get("Set-Cookie")).toBe(
        "locale=fr; Max-Age=3600; Path=/; SameSite=Lax",
      );
    });

    it("handles 100 concurrent middleware requests without cross-request leakage", async () => {
      const withLocale = createLocaleMiddleware({
        locales: ["en", "fr", "ja", "es"] as const,
        defaultLocale: "en",
      });
      const pool = ["en", "fr", "ja", "es"] as const;

      const responses = await Promise.all(
        Array.from({ length: 100 }, async (_, i) => {
          const expected = pickAtMod(pool, i);
          const req = new Request(`https://example.com/${expected}/page-${i}`);
          const res = await withLocale(req, async (_r, loc) => {
            await delay((i % 7) + 1);
            return new Response(`${loc}:${getRequestLocale()}`);
          });
          return { expected, body: await res.text(), vary: res.headers.get("Vary") };
        }),
      );

      for (const item of responses) {
        expect(item.body).toBe(`${item.expected}:${item.expected}`);
        expect(item.vary).toBeNull();
      }
    });

    it("varies only on the headers detection read", async () => {
      const config = { locales: ["en", "fr"] as const, defaultLocale: "en" as const };
      const negotiated = new Request("https://example.com/pricing", {
        headers: { cookie: "locale=fr" },
      });
      const all = await createLocaleMiddleware(config)(negotiated, respond);
      expect(all.headers.get("Vary")).toBe("Accept-Language, Cookie");
      const noCookie = await createLocaleMiddleware({ ...config, ignoreCookie: true })(
        negotiated,
        respond,
      );
      expect(noCookie.headers.get("Vary")).toBe("Accept-Language");
      const noHeader = await createLocaleMiddleware({ ...config, ignoreAcceptLanguage: true })(
        negotiated,
        respond,
      );
      expect(noHeader.headers.get("Vary")).toBe("Cookie");
      const neither = await createLocaleMiddleware({
        ...config,
        ignoreCookie: true,
        ignoreAcceptLanguage: true,
      })(negotiated, respond);
      expect(neither.headers.get("Vary")).toBeNull();
      const explicit = await createLocaleMiddleware({ ...config, vary: { cookie: true } })(
        negotiated,
        respond,
      );
      expect(explicit.headers.get("Vary")).toBe("Accept-Language, Cookie");
    });

    it("serializes cookie attributes, including Domain", async () => {
      const withLocale = createLocaleMiddleware({
        locales: ["en", "fr"] as const,
        defaultLocale: "en",
        setCookie: { domain: ".example.com", secure: true, sameSite: "None", maxAge: 60 },
      });
      const res = await withLocale(
        new Request("https://example.com/", { headers: { "accept-language": "fr" } }),
        () => Promise.resolve(new Response("ok")),
      );
      expect(res.headers.get("Set-Cookie")).toBe(
        "locale=fr; Max-Age=60; Domain=.example.com; Path=/; Secure; SameSite=None",
      );
    });

    it("rejects cookie options that would corrupt the Set-Cookie header", async () => {
      const config = { locales: ["en", "fr"] as const, defaultLocale: "en" as const };
      const request = new Request("https://example.com/", { headers: { "accept-language": "fr" } });
      for (const setCookie of [
        { name: "lo cale" },
        { path: "/;evil" },
        { domain: "example.com; Secure" },
        { maxAge: Number.POSITIVE_INFINITY },
      ]) {
        // At setup, before any request.
        expect(() => createLocaleMiddleware({ ...config, setCookie })).toThrow(
          "Invalid locale cookie",
        );
      }
      const res = await createLocaleMiddleware({
        ...config,
        setCookie: { path: "/shop", httpOnly: true, sameSite: "Strict" },
      })(request, respond);
      expect(res.headers.get("Set-Cookie")).toBe(
        "locale=fr; Path=/shop; HttpOnly; SameSite=Strict",
      );
    });
  });
});
