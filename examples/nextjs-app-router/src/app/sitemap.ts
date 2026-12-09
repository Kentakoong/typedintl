import { getSitemapEntries } from "@typedintl/core/seo";
import type { MetadataRoute } from "next";
import { SITE_ORIGIN, routes } from "../i18n";

// `/sitemap.xml`: one entry per localized URL, each listing its translations as `hreflang`
// alternates (`<xhtml:link>`). Dynamic routes need their params, as in `generateStaticParams`.
export default function sitemap(): MetadataRoute.Sitemap {
  return getSitemapEntries({
    origin: SITE_ORIGIN,
    routes,
    dynamicParams: { "/products/[id]": [{ id: "42" }, { id: "43" }] },
    changeFrequency: "weekly",
  });
}
