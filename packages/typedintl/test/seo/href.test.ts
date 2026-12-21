import { describe, expect, it } from "vitest";
import { defineLocalizedRoutes, localizeSiteHref } from "../../src/seo/index.js";
import { resolveLocaleRoute } from "../../src/server/index.js";

const locales = ["en", "th"] as const;
const ignoredPaths = ["/api", "/_next"];
const routes = defineLocalizedRoutes({ locales, defaultLocale: "en", prefixMode: "always" });

/** Where the server's locale redirect sends `path` when the page's locale is `locale`. */
function redirectedTo(path: string, locale: (typeof locales)[number], trailingSlash = false) {
  const { redirect } = resolveLocaleRoute(new Request(`http://x${path}`), {
    locales,
    defaultLocale: locale,
    redirect: true,
    ignoredPaths,
    trailingSlash,
  });
  if (redirect === undefined) return path;
  const to = new URL(redirect.headers.get("Location") ?? "", "http://x");
  return `${to.pathname}${to.search}`;
}

describe("localizeSiteHref", () => {
  it("puts the page's locale on a path that names none, keeping ?query#hash", () => {
    expect(localizeSiteHref(routes, "/explore", "th")).toBe("/th/explore");
    expect(localizeSiteHref(routes, "/", "th")).toBe("/th");
    expect(localizeSiteHref(routes, "/explore?tab=new&x=1#top", "th")).toBe(
      "/th/explore?tab=new&x=1#top",
    );
    expect(localizeSiteHref(routes, "/?a=1", "en")).toBe("/en?a=1");
    expect(localizeSiteHref(routes, "/explore#top", "en")).toBe("/en/explore#top");
  });

  it("keeps the locale a path already names, in its canonical spelling", () => {
    expect(localizeSiteHref(routes, "/en/explore", "th")).toBe("/en/explore");
    expect(localizeSiteHref(routes, "/EN/explore?a=1#h", "th")).toBe("/en/explore?a=1#h");
    expect(localizeSiteHref(routes, "/th", "en")).toBe("/th");
    expect(localizeSiteHref(routes, "/%65n/explore", "th")).toBe("/en/explore");
  });

  it("reads a first segment that only looks like a locale as a page path", () => {
    expect(localizeSiteHref(routes, "/xx/explore", "th")).toBe("/th/xx/explore");
    expect(localizeSiteHref(routes, "/english/guide", "th")).toBe("/th/english/guide");
    expect(localizeSiteHref(routes, "/th-TH/explore", "th")).toBe("/th/th-TH/explore");
    expect(localizeSiteHref(routes, "/e/n", "th")).toBe("/th/e/n");
  });

  it("leaves what is not a path of this site exactly as given", () => {
    for (const href of [
      "",
      "?tab=1",
      "#top",
      "explore",
      "./explore",
      "https://other.test/explore",
      "http://other.test",
      "HTTPS://other.test/x",
      "mailto:a@b.test",
      "tel:+10000000",
      "javascript:alert(1)",
      "//other.test/explore",
      "/\\other.test/explore",
      "/\t/other.test",
      "/explore\n",
    ]) {
      expect(localizeSiteHref(routes, href, "th", { ignoredPaths })).toBe(href);
    }
  });

  it("leaves the ignored paths and files alone, with or without a locale in front", () => {
    const options = { ignoredPaths };
    expect(localizeSiteHref(routes, "/api", "th", options)).toBe("/api");
    expect(localizeSiteHref(routes, "/api/health?x=1", "th", options)).toBe("/api/health?x=1");
    expect(localizeSiteHref(routes, "/API/health", "th", options)).toBe("/API/health");
    expect(localizeSiteHref(routes, "/_next/static/a", "th", options)).toBe("/_next/static/a");
    expect(localizeSiteHref(routes, "/en/api/health", "th", options)).toBe("/en/api/health");
    expect(localizeSiteHref(routes, "/favicon.ico", "th", options)).toBe("/favicon.ico");
    expect(localizeSiteHref(routes, "/.well-known/x", "th")).toBe("/.well-known/x");
    // A prefix is a path segment, not a string prefix; a dot in a page name is not a file.
    expect(localizeSiteHref(routes, "/apiary", "th", options)).toBe("/th/apiary");
    expect(localizeSiteHref(routes, "/users/john.doe", "th", options)).toBe("/th/users/john.doe");
    expect(localizeSiteHref(routes, "/api/health", "th")).toBe("/th/api/health");
  });

  it("asks a function for ignoredPaths about the path without its locale", () => {
    const seen: string[] = [];
    const options = {
      ignoredPaths: (path: string) => {
        seen.push(path);
        return path.startsWith("/admin");
      },
    };
    expect(localizeSiteHref(routes, "/admin/users", "th", options)).toBe("/admin/users");
    expect(localizeSiteHref(routes, "/en/admin/users", "th", options)).toBe("/en/admin/users");
    expect(localizeSiteHref(routes, "/explore", "th", options)).toBe("/th/explore");
    expect(seen).toEqual(["/admin/users", "/admin/users", "/explore"]);
  });

  it("answers as resolveLocaleRoute's redirect does for the same paths", () => {
    const paths = [
      "/",
      "/explore",
      "/explore/",
      "/explore?tab=new&x=1",
      "/?a=1",
      "/en",
      "/th",
      "/en/explore",
      "/th/explore?a=1",
      "/TH/explore",
      "/%65n/explore",
      "/xx/explore",
      "/english",
      "/api",
      "/api/health?x=1",
      "/th/api/health",
      "/API/health",
      "/_next/static/a.js",
      "/apiary",
      "/favicon.ico",
      "/users/john.doe",
      "/.well-known/security.txt",
      "/a//b",
    ];
    for (const locale of locales) {
      for (const path of paths) {
        expect([locale, path, localizeSiteHref(routes, path, locale, { ignoredPaths })]).toEqual([
          locale,
          path,
          redirectedTo(path, locale),
        ]);
      }
    }
  });

  it("follows the routes' trailing-slash setting, as the redirect does", () => {
    const slashed = defineLocalizedRoutes({
      locales,
      defaultLocale: "en",
      prefixMode: "always",
      trailingSlash: true,
    });
    for (const path of ["/explore", "/", "/api/x"]) {
      expect([path, localizeSiteHref(slashed, path, "en", { ignoredPaths })]).toEqual([
        path,
        redirectedTo(path, "en", true),
      ]);
    }
  });

  it("writes a path that names a locale in the routes' own form", () => {
    const slashed = defineLocalizedRoutes({
      locales,
      defaultLocale: "en",
      prefixMode: "always",
      trailingSlash: true,
    });
    expect(localizeSiteHref(slashed, "/th/explore", "en")).toBe("/th/explore/");
    expect(localizeSiteHref(slashed, "/th/explore/?a=1", "en")).toBe("/th/explore/?a=1");
  });

  it("uses the routes' prefix mode when the default locale has no prefix", () => {
    const asNeeded = defineLocalizedRoutes({
      locales,
      defaultLocale: "en",
      prefixMode: "as-needed",
    });
    expect(localizeSiteHref(asNeeded, "/explore", "en")).toBe("/explore");
    expect(localizeSiteHref(asNeeded, "/explore", "th")).toBe("/th/explore");
    expect(localizeSiteHref(asNeeded, "/th/explore", "en")).toBe("/th/explore");
  });
});
