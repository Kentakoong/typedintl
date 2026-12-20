import { describe, expectTypeOf, it } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { createProxy } from "../../src/providers/next/proxy.js";
import { localeMiddleware } from "../../src/providers/tanstack-start/index.js";
import { defineLocalizedRoutes } from "../../src/seo/index.js";
import { i18nMiddleware, type HonoContextLike } from "../../src/server/hono/index.js";
import {
  createLocaleMiddleware,
  resolveLocaleRoute,
  type LocaleSource,
} from "../../src/server/index.js";

const request = new Request("https://example.com/");

describe("locale routing types", () => {
  it("types the route's locale by the configured union", () => {
    const route = resolveLocaleRoute(request, {
      locales: ["en", "th"],
      defaultLocale: "en",
      basePath: "/admin",
      redirect: true,
      ignoredPaths: (path) => path.startsWith("/api"),
    });
    expectTypeOf(route.locale).toEqualTypeOf<"en" | "th">();
    expectTypeOf(route.source).toEqualTypeOf<LocaleSource>();
    expectTypeOf(route.redirect).toEqualTypeOf<Response | undefined>();
    expectTypeOf(route.pathname).toEqualTypeOf<string>();
  });

  it("takes a sync or async preferred function, and no other value shape", () => {
    createLocaleMiddleware({ locales: ["en"], defaultLocale: "en", preferred: () => null });
    createLocaleMiddleware({
      locales: ["en"],
      defaultLocale: "en",
      preferred: (incoming) => Promise.resolve(incoming.headers.get("x-locale")),
    });
    // @ts-expect-error - a number is no locale
    createLocaleMiddleware({ locales: ["en"], defaultLocale: "en", preferred: 1 });
  });

  it("keeps the presets' return types", () => {
    const i18n = defineI18n({ messages: { hi: "Hi" }, load: { th: { hi: "สวัสดี" } } });
    const hono = i18nMiddleware(i18n, {
      redirect: true,
      preferred: (_, context) => context.req.query("x"),
    });
    expectTypeOf(hono).returns.toEqualTypeOf<Promise<void>>();
    expectTypeOf(hono).parameter(0).toEqualTypeOf<HonoContextLike>();
    // The app's own context types `preferred`'s second argument.
    type AppContext = HonoContextLike & { readonly var: { readonly userLocale: string | null } };
    const typed = i18nMiddleware<AppContext>(i18n, {
      preferred: (_, context) => context.var.userLocale,
    });
    expectTypeOf(typed).parameter(0).toEqualTypeOf<AppContext>();
    const start = localeMiddleware(i18n, { redirect: true, basePath: "/admin" });
    expectTypeOf(start.options.type).toEqualTypeOf<"request">();
  });

  it("returns a promise from the proxy only with preferred", () => {
    const routes = defineLocalizedRoutes({
      locales: ["en", "th"],
      defaultLocale: "en",
      prefixMode: "always",
    });
    const sync = createProxy(routes, { routes, ignoredPaths: ["/api"] });
    expectTypeOf(sync).returns.toEqualTypeOf<Response>();
    const withPreferred = createProxy(routes, { routes, preferred: () => "th" });
    expectTypeOf(withPreferred).returns.toEqualTypeOf<Response | Promise<Response>>();
  });
});
