import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { LOCALE_HEADER, localeStep } from "../../src/providers/tanstack-start/index.js";
import { createLocaleMiddleware, getRequestLocale } from "../../src/server/index.js";

const i18n = defineI18n({
  config: { locales: ["en", "th"] },
  messages: { hello: "Hello" },
  load: { th: () => Promise.resolve({ hello: "สวัสดี" }) },
});

const request = (url: string, headers: Record<string, string> = {}): Request =>
  new Request(url, { headers });

/** A page request whose locale comes from `Accept-Language`. */
const incoming = () => request("http://x/admin/x?q=1", { "accept-language": "th" });

/** What a Start middleware's `next()` resolves to; it reports the locale it ran in. */
const next = () => ({ response: new Response("ok"), locale: getRequestLocale() });

describe("TanStack Start localeStep", () => {
  const step = localeStep(i18n, { basePath: "/admin", redirect: true, ignoredPaths: ["/api"] });

  it("hands the redirect back instead of throwing it, with the path the app's routes see", async () => {
    const route = await step({
      request: request("http://x/admin/courses", { cookie: "locale=th" }),
    });
    expect(route).toMatchObject({
      locale: "th",
      source: "cookie",
      pathname: "/courses",
      ignored: false,
    });
    expectTypeOf(route.locale).toEqualTypeOf<"en" | "th">();
    expect(route.redirect?.status).toBe(307);
    expect(route.redirect?.headers.get("Location")).toBe("/admin/th/courses");
    // The app adds its own cookies to it, or answers with another target.
    route.redirect?.headers.append("Set-Cookie", "session=1");
    expect(route.redirect?.headers.get("Set-Cookie")).toBe("session=1");

    const ignored = await step({ request: request("http://x/admin/api/x") });
    expect(ignored).toMatchObject({ ignored: true, redirect: undefined, pathname: "/api/x" });
  });

  it("takes a preferred locale known only later, per call", async () => {
    const page = request("http://x/admin/en/courses");
    expect((await step({ request: page })).redirect).toBeUndefined();
    const preferred = await step({ request: page, preferred: "th" });
    expect(preferred).toMatchObject({ locale: "th", source: "preferred" });
    expect(preferred.redirect?.headers.get("Location")).toBe("/admin/th/courses");
    expect(preferred.redirect?.headers.get("Cache-Control")).toBe("no-store");

    const asked = vi.fn<(incoming: Request) => string>(() => "th");
    const withOption = localeStep(i18n, {
      redirect: true,
      preferred: asked,
      ignoredPaths: ["/api"],
    });
    expect((await withOption({ request: request("http://x/en/a"), preferred: null })).locale).toBe(
      "en",
    );
    expect(asked).not.toHaveBeenCalled();
    expect((await withOption({ request: request("http://x/en/a") })).locale).toBe("th");
    await withOption({ request: request("http://x/api/a") });
    expect(asked).toHaveBeenCalledOnce();
  });

  it("runs the rest of the request in the locale, with its words and Vary", async () => {
    const preload = vi.spyOn(i18n.intl, "preloadLocale");
    const negotiated = await step({
      request: request("http://x/admin/th/a", { "accept-language": "th" }),
      preferred: null,
    });
    const result = await negotiated.run(next);
    expect(result.locale).toBe("th");
    expect(preload).toHaveBeenCalledWith("th");
    // The path named the locale: the response does not vary on the headers.
    expect(result.response.headers.get("Vary")).toBeNull();

    const detected = await localeStep(i18n)({
      request: request("http://x/a", { "accept-language": "th" }),
    });
    const varied = await detected.run(next);
    expect(varied.locale).toBe("th");
    expect(varied.response.headers.get("Vary")).toBe("Accept-Language, Cookie");
    preload.mockRestore();
  });

  it("reads a server function call's locale from its header and never redirects it", async () => {
    const call = request("http://x/admin/_serverFn/abc", { [LOCALE_HEADER]: "th" });
    const route = await step({ request: call, handlerType: "serverFn", preferred: "en" });
    expect(route).toMatchObject({ locale: "th", redirect: undefined });
    const result = await route.run(next);
    expect(result.response.headers.get("Vary")).toBe(`${LOCALE_HEADER}, Accept-Language, Cookie`);
  });

  it("decides as localeMiddleware and createLocaleMiddleware do", async () => {
    const node = createLocaleMiddleware({
      locales: ["en", "th"],
      defaultLocale: "en",
      basePath: "/admin",
      redirect: true,
    });
    const fromNode = await node(incoming(), () => new Response("ok"));
    const fromStep = await step({ request: incoming() });
    expect(fromStep.redirect?.status).toBe(fromNode.status);
    expect(fromStep.redirect?.headers.get("Location")).toBe(fromNode.headers.get("Location"));
  });
});
