import { describe, expect, it } from "vitest";
import { defineLocalizedRoutes, localizeSiteHref } from "../../src/seo/index.js";
import { resolveLocaleRoute } from "../../src/server/index.js";

const locales = ["en", "th", "pt-BR"] as const;
type Locale = (typeof locales)[number];
const ignoredPaths = ["/api", "/_next"];
const routes = defineLocalizedRoutes({ locales, defaultLocale: "en", prefixMode: "always" });
const slashed = defineLocalizedRoutes({
  locales,
  defaultLocale: "en",
  prefixMode: "always",
  trailingSlash: true,
});

interface Setup {
  readonly basePath?: string;
  readonly ignoredPaths?: readonly string[] | ((path: string) => boolean);
  readonly trailingSlash?: boolean;
}

/** Where the server's locale redirect sends `path` when the page's locale is `locale`. */
function redirectedTo(path: string, locale: Locale, setup: Setup = {}): string {
  const { redirect } = resolveLocaleRoute(new Request(`http://x${path}`), {
    locales,
    defaultLocale: locale,
    redirect: true,
    ignoredPaths,
    ...setup,
  });
  if (redirect === undefined) return path;
  const to = new URL(redirect.headers.get("Location") ?? "", "http://x");
  return `${to.pathname}${to.search}`;
}

/** The helper, set up as the router in `setup` is. */
const helper = (path: string, locale: Locale, setup: Setup = {}): string =>
  localizeSiteHref(setup.trailingSlash === true ? slashed : routes, path, locale, {
    ignoredPaths,
    ...(setup.basePath === undefined ? {} : { basePath: setup.basePath }),
    ...(setup.ignoredPaths === undefined ? {} : { ignoredPaths: setup.ignoredPaths }),
  });

const pages = [
  "/",
  "/explore",
  "/explore/",
  "/explore?tab=new&x=1",
  "/?a=1",
  "/xx/explore",
  "/english",
  "/e/n",
  "/th-TH/explore",
  "/apiary",
  "/users/john.doe",
  "/a//b",
  "/a/b/",
];
const named = [
  "/en",
  "/th",
  "/en/",
  "/th/",
  "/en/explore",
  "/th/explore?a=1",
  "/th/x/",
  "/th/x//",
  "/th//evil.com",
  "/en/\\evil.com",
  "/th//",
  "/TH/explore",
  "/Th/explore/",
  "/%65n/explore",
  "/%74h/x/",
  "/pt-BR/x",
  "/pt-br/x",
  "/PT-BR/x/",
  "/pt_BR/x",
];
const ignored = [
  "/api",
  "/api/health?x=1",
  "/th/api/health",
  "/TH/api/health",
  "/API/health",
  "/%61pi/x",
  "/_next/static/a.js",
  "/favicon.ico",
  "/th/favicon.ico",
  "/.well-known/security.txt",
];
const odd = [
  "/%2e%2e/%2Fx",
  "/..//evil.com",
  "/./x",
  "/th/../x",
  "/a/%2e%2e/th/x",
  "/%2Fx",
  "/%5Cx",
];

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

  it("returns a path that names a locale in its plain spelling exactly as given", () => {
    for (const href of [
      "/en/explore",
      "/th/x/",
      "/th/x//",
      "/th//evil.com",
      "/en/\\evil.com",
      "/pt-BR/x?a=1#h",
      "/th",
    ]) {
      expect(localizeSiteHref(routes, href, "en")).toBe(href);
      expect(localizeSiteHref(slashed, href, "en")).toBe(href);
    }
  });

  it("spells a locale written in another case or with escapes as the redirect does", () => {
    expect(localizeSiteHref(routes, "/EN/explore?a=1#h", "th")).toBe("/en/explore?a=1#h");
    expect(localizeSiteHref(routes, "/%65n/explore", "th")).toBe("/en/explore");
    expect(localizeSiteHref(routes, "/pt-br/x", "th")).toBe("/pt-BR/x");
    expect(localizeSiteHref(routes, "/pt_BR/x", "th")).toBe("/th/pt_BR/x");
  });

  it("reads a first segment that only looks like a locale as a page path", () => {
    expect(localizeSiteHref(routes, "/xx/explore", "th")).toBe("/th/xx/explore");
    expect(localizeSiteHref(routes, "/english/guide", "th")).toBe("/th/english/guide");
    expect(localizeSiteHref(routes, "/th-TH/explore", "th")).toBe("/th/th-TH/explore");
    expect(localizeSiteHref(routes, "/e/n", "th")).toBe("/th/e/n");
  });

  it("returns what is not a path of this site exactly as given, and never sanitizes it", () => {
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
      "//x",
      "/\\other.test/explore",
      "/\\x",
      "/\t/other.test",
      "/explore\n",
      " /explore",
      " //evil.com",
      "\t//evil.com",
      "\n/explore",
      "\u0000/explore",
      "\u007F//evil.com",
    ]) {
      expect(localizeSiteHref(routes, href, "th", { ignoredPaths })).toBe(href);
      expect(localizeSiteHref(routes, href, "th", { basePath: "/app" })).toBe(href);
    }
  });

  it("never turns a site path into one that starts with // or /\\", () => {
    const starts = ["/", "/\\", "//", "/\t", "/ ", "/%2e%2e", "/%2f", "/%5c", "/..", "/."];
    const rests = ["", "/", "evil.com", "/evil.com", "\\evil.com", "th/", "en//", "%2e%2e/x"];
    for (const start of starts) {
      for (const rest of rests) {
        for (const setup of [{}, { basePath: "/app" }, { trailingSlash: true }]) {
          const href = `${start}${rest}`;
          const out = helper(href, "th", setup);
          if (out === href || !href.startsWith("/")) continue;
          expect(out.startsWith("/")).toBe(true);
          expect(out.startsWith("//") || out.startsWith("/\\"), `${href} -> ${out}`).toBe(false);
        }
      }
    }
  });

  it("leaves the ignored paths and files alone, with or without a locale in front", () => {
    const options = { ignoredPaths };
    expect(localizeSiteHref(routes, "/api", "th", options)).toBe("/api");
    expect(localizeSiteHref(routes, "/api/health?x=1", "th", options)).toBe("/api/health?x=1");
    expect(localizeSiteHref(routes, "/API/health", "th", options)).toBe("/API/health");
    expect(localizeSiteHref(routes, "/TH/api/health", "en", options)).toBe("/TH/api/health");
    expect(localizeSiteHref(routes, "/favicon.ico", "th", options)).toBe("/favicon.ico");
    expect(localizeSiteHref(routes, "/.well-known/x", "th")).toBe("/.well-known/x");
    // A prefix is a path segment, not a string prefix; a dot in a page name is not a file.
    expect(localizeSiteHref(routes, "/apiary", "th", options)).toBe("/th/apiary");
    expect(localizeSiteHref(routes, "/users/john.doe", "th", options)).toBe("/th/users/john.doe");
    expect(localizeSiteHref(routes, "/api/health", "th")).toBe("/th/api/health");
  });

  it("asks a function for ignoredPaths about the path without its base and locale", () => {
    const seen: string[] = [];
    const options = {
      basePath: "/app",
      ignoredPaths: (path: string) => {
        seen.push(path);
        return path.startsWith("/admin");
      },
    };
    expect(localizeSiteHref(routes, "/app/admin/users", "th", options)).toBe("/app/admin/users");
    expect(localizeSiteHref(routes, "/app/en/admin/users", "th", options)).toBe(
      "/app/en/admin/users",
    );
    expect(localizeSiteHref(routes, "/app/explore", "th", options)).toBe("/app/th/explore");
    expect(seen).toEqual(["/admin/users", "/admin/users", "/explore"]);
  });

  describe("basePath", () => {
    const setup = { basePath: "/app" };

    it("puts the locale after the base path, and leaves a path outside it alone", () => {
      expect(helper("/app/explore", "th", setup)).toBe("/app/th/explore");
      expect(helper("/app", "th", setup)).toBe("/app/th");
      expect(helper("/app/", "th", setup)).toBe("/app/th");
      expect(helper("/app/explore?a=1#h", "th", setup)).toBe("/app/th/explore?a=1#h");
      expect(helper("/app/th/explore", "th", setup)).toBe("/app/th/explore");
      expect(helper("/app/th/explore/", "en", setup)).toBe("/app/th/explore/");
      expect(helper("/app/TH/explore", "en", setup)).toBe("/app/th/explore");
      expect(helper("/explore", "th", setup)).toBe("/explore");
      expect(helper("/apps/explore", "th", setup)).toBe("/apps/explore");
      expect(helper("/th/explore", "th", setup)).toBe("/th/explore");
    });

    it("reads a base path as the router does, with or without slashes", () => {
      expect(localizeSiteHref(routes, "/a/b/x", "th", { basePath: "a/b/" })).toBe("/a/b/th/x");
      expect(localizeSiteHref(routes, "/x", "th", { basePath: "/" })).toBe("/th/x");
    });
  });

  describe("answers as resolveLocaleRoute's redirect does for the same paths", () => {
    const setups: readonly Setup[] = [
      {},
      { trailingSlash: true },
      { basePath: "/app" },
      { basePath: "/app", trailingSlash: true },
      { ignoredPaths: (path: string) => path.startsWith("/api") || path.startsWith("/th-only") },
      { basePath: "/admin/", ignoredPaths: ["/api", "/x"] },
    ];

    it("for pages, named paths, ignored paths and odd inputs, in every locale", () => {
      const bases = [undefined, "/app", "/admin"] as const;
      for (const setup of setups) {
        for (const locale of locales) {
          for (const path of [...pages, ...named, ...ignored, ...odd]) {
            for (const prefix of bases) {
              const input = `${prefix ?? ""}${path === "/" && prefix !== undefined ? "" : path}`;
              expect([setup, locale, input, helper(input, locale, setup)]).toEqual([
                setup,
                locale,
                input,
                redirectedTo(input, locale, setup),
              ]);
            }
          }
        }
      }
    });

    it("also when the router's own paths sit under a base path", () => {
      const setup = { basePath: "/app" };
      for (const locale of locales) {
        for (const path of [...pages, ...named, ...ignored, ...odd]) {
          const input = `/app${path === "/" ? "" : path}`;
          expect([locale, input, helper(input, locale, setup)]).toEqual([
            locale,
            input,
            redirectedTo(input, locale, setup),
          ]);
        }
      }
    });
  });

  it("differs from the router by design only where documented", () => {
    // A hash is never sent to a server: the helper keeps it.
    expect(localizeSiteHref(routes, "/explore#top", "th")).toBe("/th/explore#top");
    // The router has no pathnames table: the helper does not translate either (use withLocale).
    const translated = defineLocalizedRoutes({
      locales: ["en", "de"],
      defaultLocale: "en",
      prefixMode: "always",
      pathnames: { "/about": { en: "/about", de: "/ueber-uns" } },
    });
    expect(localizeSiteHref(translated, "/about", "de")).toBe("/de/about");
    expect(translated.withLocale("/about", "de")).toBe("/de/ueber-uns");
  });

  it("throws for routes whose prefix mode the redirect does not have", () => {
    for (const prefixMode of ["as-needed", "never"] as const) {
      const other = defineLocalizedRoutes({ locales, defaultLocale: "en", prefixMode });
      expect(() => localizeSiteHref(other, "/explore", "th")).toThrow(/prefixMode "always"/u);
    }
  });
});
