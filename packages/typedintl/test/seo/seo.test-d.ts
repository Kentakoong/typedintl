import type { MetadataRoute } from "next";
import { describe, expectTypeOf, it } from "vitest";
import {
  defineLocalizedRoutes,
  getSitemapEntries,
  type LocalizedRouteHelpers,
  type RouteParams,
} from "../../src/seo/index.js";

const routes = defineLocalizedRoutes({
  locales: ["en", "de"],
  defaultLocale: "en",
  prefixMode: "as-needed",
  pathnames: {
    "/": "/",
    "/about": { de: "/ueber-uns" },
    "/blog/[slug]": { de: "/artikel/[slug]" },
    "/docs/[...path]": "/docs/[...path]",
    "/shop/[[...filters]]": "/shop/[[...filters]]",
    "/users/:id/posts/[postId]": "/users/:id/posts/[postId]",
  },
});

describe("typed localized routes", () => {
  it("infers params from [slug], [...slug], [[...slug]] and :id segments", () => {
    expectTypeOf<RouteParams<"/blog/[slug]">>().toEqualTypeOf<{ readonly slug: string }>();
    expectTypeOf<RouteParams<"/docs/[...path]">>().toEqualTypeOf<{ readonly path: string }>();
    expectTypeOf<RouteParams<"/shop/[[...filters]]">>().toEqualTypeOf<{
      readonly filters?: string;
    }>();
    expectTypeOf<RouteParams<"/users/:id/posts/[postId]">>().toEqualTypeOf<{
      readonly id: string;
      readonly postId: string;
    }>();
    // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Static routes have no params.
    expectTypeOf<keyof RouteParams<"/about">>().toEqualTypeOf<never>();
  });

  it("accepts only known route patterns with exactly their params", () => {
    expectTypeOf(routes.withLocale("/about", "de")).toEqualTypeOf<string>();
    routes.withLocale("/blog/[slug]", "de", { slug: "hello" });
    routes.build("/docs/[...path]", "en", { path: "a/b" });
    routes.withLocale("/shop/[[...filters]]", "de");
    routes.withLocale("/shop/[[...filters]]", "de", { filters: "red" });
    routes.withLocale("/users/:id/posts/[postId]", "en", { id: "1", postId: "2" });

    // @ts-expect-error -- unknown route pattern
    routes.withLocale("/contact", "de");
    // @ts-expect-error -- concrete paths need the unsafe escape hatch
    routes.withLocale("/blog/hello", "de");
    // @ts-expect-error -- missing required params
    routes.withLocale("/blog/[slug]", "de");
    // @ts-expect-error -- missing `slug`
    routes.withLocale("/blog/[slug]", "de", {});
    // @ts-expect-error -- extra param
    routes.withLocale("/blog/[slug]", "de", { slug: "a", page: "2" });
    // @ts-expect-error -- static routes take no params
    routes.withLocale("/about", "de", { slug: "a" });
    // @ts-expect-error -- unknown locale
    routes.withLocale("/about", "fr");
  });

  it("keeps an unchecked escape hatch and untyped usage without a route map", () => {
    expectTypeOf(routes.withLocale.unsafe("/blog/hello?x=1", "de")).toEqualTypeOf<string>();
    routes.build.unsafe("/blog/[slug]", "de", { slug: "a" });

    const untyped = defineLocalizedRoutes({
      locales: ["en", "de"],
      defaultLocale: "en",
      prefixMode: "always",
    });
    untyped.withLocale("/anything/at/all", "de");
    untyped.withLocale("/users/[id]", "de", { id: "1" });

    const helpers: LocalizedRouteHelpers<"en" | "de"> = routes;
    expectTypeOf(helpers.withLocale.unsafe).toBeFunction();
  });
});

describe("getSitemapEntries", () => {
  it("returns entries a Next.js app/sitemap.ts can return as is", () => {
    const entries = getSitemapEntries({ origin: "https://x.test", routes, priority: 1 });
    expectTypeOf(entries).toExtend<MetadataRoute.Sitemap>();
  });
});
